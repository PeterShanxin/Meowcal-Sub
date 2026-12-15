"""Dry-run CLI: stdout JSON; errors return nonzero without proposing writes."""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError

from .github_read import GitHubRead, REPOSITORIES
from .policy import evaluate, timestamp


def scan(client, approvals, now):
    results = []
    for repo in REPOSITORIES:
        exists, numbers = client.inventory(repo)
        reports = []
        for n in numbers:
            approval = approvals.get(f'{repo}#{n}')
            snap = client.snapshot(repo, n, approval)
            result = evaluate(snap, now)
            if not exists and 'status:awaiting-verification' in snap.get('labels', []):
                result = {'action': 'hold', 'reason': 'repository_label_inventory_mismatch'}
            if result['action'].endswith('_candidate'):
                # Re-read the entire evidence set, not just issue.updated_at.
                fresh = client.snapshot(repo, n, approval)
                if snap != fresh or result != evaluate(fresh, now):
                    result = {'action': 'hold', 'reason': 'changed_during_recheck'}
            reports.append({'number': n, **result})
        results.append({'repository': repo, 'opt_in_label_exists': exists, 'issues': reports})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--live', action='store_true', help='GET-only scan of both repositories')
    source.add_argument('--snapshot', type=Path, help='evaluate a recorded read-only inventory')
    parser.add_argument('--approvals', type=Path, help='reviewed JSON approval ledger, live only')
    args = parser.parse_args()
    try:
        if args.live:
            now = datetime.now(timezone.utc)
            approvals = json.loads(args.approvals.read_text(encoding='utf-8')) if args.approvals else {}
            results = scan(GitHubRead(), approvals, now)
            mode = 'live_get_only'
        else:
            if args.approvals:
                parser.error('--approvals is only valid with --live')
            data = json.loads(args.snapshot.read_text(encoding='utf-8'))
            now = timestamp(data['as_of'])
            results = [{'repository': r['repository'],
                        'opt_in_label_exists': r['opt_in_label_exists'],
                        'issues': [{'number': s['number'], **evaluate(s, now)} for s in r['issues']]}
                       for r in data['repositories']]
            mode = 'recorded_read_only_snapshot'
        print(json.dumps({'mode': mode, 'as_of': now.isoformat(), 'writes_enabled': False,
                          'repositories': results}, ensure_ascii=False, indent=2))
    except (URLError, OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        # Do not print HTTP response bodies or credentials; discard partial candidate results.
        print(json.dumps({'writes_enabled': False, 'status': 'hold',
                          'reason': 'scan_failed', 'error_type': type(exc).__name__}), file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())

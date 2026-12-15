"""Delayed-closure CLI: stdout JSON. Dry run unless --write passes every gate."""
import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import URLError

from .github_read import GitHubRead, REPOSITORIES
from .policy import OPT_IN, RECEIPT, evaluate, timestamp
from .writer import GitHubWrite, apply


def scan(client, approvals, now, repositories=REPOSITORIES):
    results = []
    for repo in repositories:
        labels, numbers = client.inventory(repo)
        exists = OPT_IN in labels
        reports = []
        for n in numbers:
            approval = approvals.get(f'{repo}#{n}')
            snap = client.snapshot(repo, n, approval)
            result = evaluate(snap, now)
            if not exists and OPT_IN in snap.get('labels', []):
                result = {'action': 'hold', 'reason': 'repository_label_inventory_mismatch'}
            if result['action'].endswith('_candidate'):
                # Re-read the entire evidence set, not just issue.updated_at.
                fresh = client.snapshot(repo, n, approval)
                if snap != fresh or result != evaluate(fresh, now):
                    result = {'action': 'hold', 'reason': 'changed_during_recheck'}
            reports.append({'number': n, **result})
        results.append({'repository': repo, 'opt_in_label_exists': exists,
                        'receipt_label_exists': RECEIPT in labels, 'issues': reports})
    return results


def write_gate(repository, env):
    """Return why writes are refused, or None when every gate passes."""
    if repository not in REPOSITORIES:
        return 'unknown_repository'
    if env.get('DELAYED_CLOSURE_WRITES') != 'enabled':
        return 'writes_not_enabled'
    # The token is repository-local; never write elsewhere with it.
    if env.get('GITHUB_REPOSITORY') != repository:
        return 'repository_token_mismatch'
    if not env.get('GH_TOKEN'):
        return 'missing_token'
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--live', action='store_true', help='GET-only scan')
    source.add_argument('--snapshot', type=Path, help='evaluate a recorded read-only inventory')
    parser.add_argument('--approvals', type=Path, help='reviewed JSON approval ledger, live only')
    parser.add_argument('--repository', choices=REPOSITORIES, help='limit a live run to one repository')
    parser.add_argument('--write', action='store_true',
                        help='apply decisions to --repository; also needs DELAYED_CLOSURE_WRITES=enabled')
    args = parser.parse_args()
    if not args.live and (args.approvals or args.repository or args.write):
        parser.error('--approvals, --repository and --write need --live')
    if args.write and not args.repository:
        parser.error('--write needs --repository')
    if args.write:
        refused = write_gate(args.repository, os.environ)
        if refused:
            print(json.dumps({'writes_enabled': False, 'status': 'refused', 'reason': refused}),
                  file=sys.stderr)
            return 3
    try:
        writes = None
        if args.live:
            now = datetime.now(timezone.utc)
            approvals = json.loads(args.approvals.read_text(encoding='utf-8')) if args.approvals else {}
            client = GitHubRead()
            repos = (args.repository,) if args.repository else REPOSITORIES
            results = scan(client, approvals, now, repos)
            mode = 'live_get_only'
            if args.write:
                mode = 'live_write'
                report = results[0]
                if not report['opt_in_label_exists'] or not report['receipt_label_exists']:
                    writes = {'status': 'hold', 'reason': 'required_labels_missing'}
                else:
                    writes = apply(client, GitHubWrite(client, args.repository),
                                   args.repository, report['issues'], approvals)
        else:
            data = json.loads(args.snapshot.read_text(encoding='utf-8'))
            now = timestamp(data['as_of'])
            results = [{'repository': r['repository'],
                        'opt_in_label_exists': r['opt_in_label_exists'],
                        'issues': [{'number': s['number'], **evaluate(s, now)} for s in r['issues']]}
                       for r in data['repositories']]
            mode = 'recorded_read_only_snapshot'
        out = {'mode': mode, 'as_of': now.isoformat(), 'writes_enabled': args.write,
               'repositories': results}
        if writes is not None:
            out['writes'] = writes
        print(json.dumps(out, ensure_ascii=False, indent=2))
    except (URLError, OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        # Do not print HTTP response bodies or credentials. A write already made
        # is reconciled by the next run from the issue's own history.
        print(json.dumps({'writes_enabled': args.write, 'status': 'hold',
                          'reason': 'run_failed', 'error_type': type(exc).__name__}), file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())

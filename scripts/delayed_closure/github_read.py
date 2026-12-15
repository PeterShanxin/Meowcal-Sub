"""GET-only GitHub adapter. Writes live in writer.py."""
import json
import os
import re
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .policy import OPT_IN

REPOSITORIES = ('PeterShanxin/Meowcal-Sub', 'PeterShanxin/Meowcal-Sub-2')
PILOTS = {REPOSITORIES[0]: (530, 531), REPOSITORIES[1]: ()}
BASE = 'https://api.github.com'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GitHubRead:
    base = BASE

    def __init__(self, token=None):
        self.token = token or os.environ.get('GH_TOKEN')
        self.opener = build_opener(NoRedirect())

    def headers(self):
        headers = {'Accept': 'application/vnd.github+json',
                   'X-GitHub-Api-Version': '2022-11-28',
                   'User-Agent': 'meowcal-delayed-closure'}
        if self.token:
            headers['Authorization'] = 'Bearer ' + self.token
        return headers

    def get(self, path):
        url = path if path.startswith('https://') else BASE + path
        parsed = urlsplit(url)
        if parsed.scheme != 'https' or parsed.netloc != 'api.github.com':
            raise ValueError('untrusted API URL')
        with self.opener.open(Request(url, headers=self.headers(), method='GET'), timeout=25) as r:
            return json.load(r), r.headers.get('Link', '')

    def one(self, path):
        obj, _ = self.get(path)
        if not isinstance(obj, dict):
            raise ValueError('expected object')
        return obj

    def pages(self, path):
        separator = '&' if '?' in path else '?'
        next_url = path + separator + 'per_page=100'
        result, seen = [], set()
        while next_url:
            if next_url in seen or len(seen) >= 100:
                raise ValueError('pagination loop or safety limit')
            seen.add(next_url)
            page, links = self.get(next_url)
            if not isinstance(page, list):
                raise ValueError('expected list')
            result.extend(page)
            matches = re.findall(r'<([^>]+)>;\s*rel="next"', links)
            if len(matches) > 1 or ('rel="next"' in links and not matches):
                raise ValueError('ambiguous pagination')
            next_url = matches[0] if matches else None
        return result

    def approval(self, repository, number, approval):
        if approval is None:
            return None
        a = dict(approval)
        a['maintainer_verified'] = False
        a['release_verified'] = False
        if a.get('repository') != repository or a.get('issue') != number:
            return a
        if not a.get('maintainer') or not a.get('release_tag') or not a.get('fix_prs'):
            return a
        prefix = '/repos/' + repository
        # A checked-in approval binds historical authorization to the exact event;
        # a current write/admin/maintain permission is an additional check.
        actor = quote(a['maintainer'], safe='')
        permission = self.one(f'{prefix}/collaborators/{actor}/permission')
        a['maintainer_verified'] = permission.get('permission') in ('admin', 'maintain', 'write')
        tag = quote(a['release_tag'], safe='')
        release = self.one(f'{prefix}/releases/tags/{tag}')
        a['release_published_at'] = release.get('published_at')
        if (release.get('draft') is not False or release.get('prerelease') is not False or
                not release.get('published_at') or not release.get('assets')):
            return a
        for pr_number in a['fix_prs']:
            if type(pr_number) is not int or pr_number <= 0:
                return a
            pr = self.one(f'{prefix}/pulls/{pr_number}')
            if not pr.get('merged_at') or not pr.get('merge_commit_sha'):
                return a
            compare = self.one(f"{prefix}/compare/{pr['merge_commit_sha']}...{tag}")
            if compare.get('status') not in ('ahead', 'identical') or compare.get('behind_by') != 0:
                return a
        a['release_verified'] = True
        return a

    def snapshot(self, repository, number, approval=None):
        prefix = f'/repos/{repository}/issues/{number}'
        issue = self.one(prefix)
        labels = [l['name'] for l in issue['labels']]
        s = {'repository': repository, 'number': number, 'api_ok': True,
             'state': issue['state'], 'is_pr': 'pull_request' in issue,
             'locked': issue['locked'], 'labels': labels, 'updated_at': issue['updated_at']}
        if s['is_pr'] or s['state'] != 'open' or OPT_IN not in labels:
            return s
        timeline = self.pages(prefix + '/timeline')
        comments = self.pages(prefix + '/comments')
        events = []
        timeline_comments = set()
        for e in timeline:
            kind = e['event']
            if kind == 'commented':
                timeline_comments.add(e['id'])
                continue
            # Some documented events (cross-referenced) carry no id; the policy
            # decides what that means instead of the whole run failing here.
            events.append({'kind': kind, 'id': e.get('id'), 'at': e.get('created_at'),
                           'actor': (e.get('actor') or {}).get('login'),
                           'label': (e.get('label') or {}).get('name')})
        s['events'] = events
        s['comments'] = [{'id': c['id'], 'created_at': c['created_at'],
                          'updated_at': c['updated_at'], 'author': c['user']['login'],
                          'author_type': c['user']['type'], 'body': c['body']} for c in comments]
        s['approval'] = self.approval(repository, number, approval)
        after = self.one(prefix)
        s['history_complete'] = (issue == after and len(comments) == issue['comments'] and
                                 len(timeline_comments) == len(comments) and
                                 timeline_comments == {c['id'] for c in comments})
        return s

    def inventory(self, repository):
        """Return the repository's label names and the issue numbers to evaluate."""
        prefix = f'/repos/{repository}'
        labels = {l['name'] for l in self.pages(prefix + '/labels')}
        # Query the issue collection (not eventually indexed search), including all pages.
        params = urlencode({'state': 'open', 'labels': OPT_IN})
        issues = self.pages(prefix + '/issues?' + params)
        return labels, sorted({i['number'] for i in issues} | set(PILOTS[repository]))

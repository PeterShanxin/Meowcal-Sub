"""Repository-local writer. Every mutation follows a fresh read and re-evaluation.

GitHub REST cannot combine the recheck and the mutation atomically. Activity in
the gap between them is caught on the next run and cancels the cycle; it is not
prevented.
"""
import json
import re
from datetime import datetime, timezone
from urllib.parse import quote
from urllib.request import Request

from .policy import MUTATING, OPT_IN, RECEIPT, evaluate

# One planned action may need a follow-up step in the same run
# (reminder -> receipt, close notice -> close). Each step gets its own fresh reads.
FOLLOW_UP = {'remind_candidate': 'record_receipt_candidate'}
MAX_STEPS = 2
_ISSUE_PATH = re.compile(r'^/repos/PeterShanxin/Meowcal-Sub(?:-2)?/issues/[1-9][0-9]*'
                         r'(?:/comments|/labels|/labels/[^/]+)?$')


class GitHubWrite:
    """Issue comment, label and state writes only. Nothing else is reachable."""

    def __init__(self, reader, repository):
        self.reader = reader
        self.repository = repository

    def _send(self, method, path, payload=None):
        if not _ISSUE_PATH.match(path) or not path.startswith(f'/repos/{self.repository}/'):
            raise ValueError('write outside this repository issue scope')
        data = None if payload is None else json.dumps(payload).encode('utf-8')
        headers = self.reader.headers()
        if data is not None:
            headers['Content-Type'] = 'application/json'
        request = Request(self.reader.base + path, data=data, headers=headers, method=method)
        with self.reader.opener.open(request, timeout=25) as r:
            if r.status not in (200, 201, 204):
                raise ValueError('unexpected write status')

    def comment(self, number, body):
        self._send('POST', f'/repos/{self.repository}/issues/{number}/comments', {'body': body})

    def add_label(self, number, label):
        self._send('POST', f'/repos/{self.repository}/issues/{number}/labels', {'labels': [label]})

    def remove_label(self, number, label):
        self._send('DELETE', f'/repos/{self.repository}/issues/{number}/labels/'
                   + quote(label, safe=''))

    def close(self, number):
        self._send('PATCH', f'/repos/{self.repository}/issues/{number}',
                   {'state': 'closed', 'state_reason': 'completed'})


def _perform(writer, number, labels, result):
    action = result['action']
    if action == 'remind_candidate':
        # Comment first: a lost receipt is recorded next run, but a receipt
        # without a comment cannot tell a crash from a deleted reminder.
        writer.comment(number, result['message'])
    elif action == 'record_receipt_candidate':
        writer.add_label(number, RECEIPT)
    elif action == 'close_candidate':
        # Notice and close are separate steps, so feedback that arrives while
        # the notice is posted is read before the issue is closed.
        if result['notice_posted']:
            writer.close(number)
        else:
            writer.comment(number, result['message'])
    elif action == 'cancel_candidate':
        writer.remove_label(number, OPT_IN)
        if RECEIPT in labels:
            writer.remove_label(number, RECEIPT)
    else:
        raise ValueError('not a mutating action')


def apply(client, writer, repository, planned, approvals, clock=None):
    """Carry out planned mutating decisions for one repository.

    `planned` is the dry-run report for that repository. An issue is touched only
    when a fresh read still yields the same action; any difference stops it.
    """
    clock = clock or (lambda: datetime.now(timezone.utc))
    done = []
    for item in planned:
        if item['action'] not in MUTATING:
            continue
        number = item['number']
        approval = approvals.get(f'{repository}#{number}')
        expected = item['action']
        steps = []
        for _ in range(MAX_STEPS):
            snap = client.snapshot(repository, number, approval)
            result = evaluate(snap, clock())
            if result['action'] != expected:
                if not steps:
                    steps.append({'action': 'hold', 'reason': 'changed_before_write',
                                  'now': result['action']})
                break
            fresh = client.snapshot(repository, number, approval)
            if fresh != snap:
                steps.append({'action': 'hold', 'reason': 'changed_during_recheck'})
                break
            _perform(writer, number, snap['labels'], result)
            steps.append({'action': expected, 'reason': result['reason']})
            if expected == 'close_candidate' and not result['notice_posted']:
                continue
            expected = FOLLOW_UP.get(expected)
            if expected is None:
                break
        done.append({'number': number, 'steps': steps})
    return done

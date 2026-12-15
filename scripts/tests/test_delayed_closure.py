import copy
import unittest
from datetime import datetime, timedelta, timezone
from urllib.error import URLError

from delayed_closure.__main__ import scan
from delayed_closure.github_read import GitHubRead, REPOSITORIES
from delayed_closure.policy import BOT, OPT_IN, evaluate, reminder_text

START = datetime(2026, 1, 1, tzinfo=timezone.utc)
REPO = REPOSITORIES[0]


def at(days=0, seconds=0):
    return (START + timedelta(days=days, seconds=seconds)).isoformat()


def event(kind, day, ident, label=None):
    return {'kind': kind, 'id': ident, 'at': at(day), 'actor': 'maintainer', 'label': label}


def fixture():
    return {'repository': REPO, 'number': 123, 'api_ok': True, 'is_pr': False,
            'state': 'open', 'locked': False, 'labels': [OPT_IN], 'history_complete': True,
            'updated_at': at(), 'events': [event('labeled', 0, 10, OPT_IN)], 'comments': [],
            'approval': {'repository': REPO, 'issue': 123, 'opt_in_event_id': 10,
                         'maintainer': 'maintainer', 'maintainer_verified': True,
                         'issue_kind': 'released_bug_fix', 'all_non_reporter_gates_passed': True,
                         'release_verified': True, 'release_tag': 'v1.0.0',
                         'release_published_at': at(-1), 'accepted_at': at(-1),
                         'fix_prs': [20], 'evidence_urls': ['https://example.invalid/evidence']}}


def comment(s, day, author=BOT, body=None, ident=100, edited=None):
    c = {'id': ident, 'created_at': at(day), 'updated_at': at(day if edited is None else edited),
         'author': author, 'author_type': 'Bot' if author == BOT else 'User',
         'body': reminder_text(10) if body is None else body}
    s['comments'].append(c)
    s['updated_at'] = c['updated_at']
    return c


def result(s, day, seconds=0):
    return evaluate(s, START + timedelta(days=day, seconds=seconds))


class PolicyTests(unittest.TestCase):
    def test_29_day_boundary(self):
        self.assertEqual(result(fixture(), 29)['action'], 'wait')
        self.assertEqual(result(fixture(), 30, -1)['action'], 'wait')

    def test_30_day_boundary(self):
        self.assertEqual(result(fixture(), 30)['action'], 'remind_candidate')

    def test_59_60_boundaries(self):
        s = fixture()
        comment(s, 30)
        self.assertEqual(result(s, 59)['action'], 'wait')
        self.assertEqual(result(s, 60, -1)['action'], 'wait')
        r = result(s, 60)
        self.assertEqual(r['action'], 'close_candidate')
        self.assertEqual(r['state_reason'], 'completed')
        self.assertFalse(r['lock'])
        self.assertIn('reopening', r['message'])
        self.assertIn('没有', result(fixture(), 30)['message'])

    def test_overdue_missing_reminder_never_closes(self):
        self.assertEqual(result(fixture(), 90)['action'], 'remind_candidate')

    def test_late_reminder_extends_close_deadline(self):
        s = fixture()
        comment(s, 45)
        self.assertEqual(result(s, 60)['action'], 'wait')
        self.assertEqual(result(s, 75, -1)['action'], 'wait')
        self.assertEqual(result(s, 75)['action'], 'close_candidate')

    def test_repeat_same_input_is_deterministic(self):
        s = fixture()
        self.assertEqual(result(s, 30), result(s, 30))
        comment(s, 30)
        self.assertEqual(result(s, 31)['action'], 'wait')
        self.assertEqual(result(s, 31), result(s, 31))

    def test_new_human_feedback_before_reminder(self):
        s = fixture()
        comment(s, 29, 'reporter', 'Still fails')
        self.assertEqual(result(s, 30)['action'], 'cancel_candidate')

    def test_new_human_feedback_after_reminder(self):
        s = fixture()
        comment(s, 30)
        comment(s, 59, 'reporter', 'Still fails', ident=101)
        self.assertEqual(result(s, 60)['action'], 'cancel_candidate')

    def test_reminder_spoof_is_feedback(self):
        s = fixture()
        comment(s, 30, 'reporter')
        self.assertEqual(result(s, 60)['action'], 'cancel_candidate')

    def test_other_bot_comment_is_not_reminder(self):
        s = fixture()
        comment(s, 30, BOT, 'unrelated message')
        self.assertEqual(result(s, 60)['action'], 'cancel_candidate')

    def test_edited_reminder_cancels(self):
        s = fixture()
        comment(s, 30, edited=31)
        self.assertEqual(result(s, 60)['action'], 'cancel_candidate')

    def test_edited_old_feedback_cancels(self):
        s = fixture()
        comment(s, -1, 'reporter', 'new text', edited=2)
        self.assertEqual(result(s, 30)['action'], 'cancel_candidate')

    def test_old_comment_does_not_reset_clock(self):
        s = fixture()
        comment(s, -2, 'reporter', 'old text')
        s['updated_at'] = at()
        self.assertEqual(result(s, 30)['action'], 'remind_candidate')

    def test_label_removed(self):
        s = fixture()
        s['labels'] = []
        self.assertEqual(result(s, 80)['action'], 'exclude')

    def test_reapplied_label_requires_new_approval_and_clock(self):
        s = fixture()
        comment(s, 30)
        s['events'] += [event('unlabeled', 35, 11, OPT_IN), event('labeled', 40, 12, OPT_IN)]
        s['updated_at'] = at(40)
        self.assertEqual(result(s, 70)['reason'], 'acceptance_or_release_not_verified')
        s['approval']['opt_in_event_id'] = 12
        self.assertEqual(result(s, 69)['action'], 'wait')
        self.assertEqual(result(s, 70)['action'], 'remind_candidate')
        self.assertIn(':12 -->', result(s, 70)['message'])

    def test_removed_label_inconsistent_with_current_snapshot(self):
        s = fixture()
        s['events'].append(event('unlabeled', 30, 11, OPT_IN))
        self.assertEqual(result(s, 60)['reason'], 'opt_in_history_mismatch')

    def test_excluded_gates(self):
        for label in ('gate:manual-validation', 'gate:future-gate', 'needs-hardware',
                      'security', 'type:feature', 'enhancement', 'status:unresolved'):
            with self.subTest(label=label):
                s = fixture()
                s['labels'].append(label)
                self.assertEqual(result(s, 60)['action'], 'cancel_candidate')

    def test_acceptance_and_release_gates(self):
        for key in ('all_non_reporter_gates_passed', 'release_verified', 'maintainer_verified'):
            with self.subTest(key=key):
                s = fixture()
                s['approval'][key] = False
                self.assertEqual(result(s, 60)['action'], 'hold')
        s = fixture()
        s['approval'] = None
        self.assertEqual(result(s, 60)['reason'], 'missing_maintainer_acceptance')

    def test_wrong_approval_scope_and_actor(self):
        for key, val in (('repository', REPOSITORIES[1]), ('issue', 999), ('maintainer', 'stranger'),
                         ('issue_kind', 'feature_request'), ('fix_prs', []), ('evidence_urls', [])):
            with self.subTest(key=key):
                s = fixture()
                s['approval'][key] = val
                self.assertEqual(result(s, 60)['action'], 'hold')

    def test_opt_in_before_release_or_acceptance(self):
        for key in ('release_published_at', 'accepted_at'):
            s = fixture()
            s['approval'][key] = at(1)
            self.assertEqual(result(s, 60)['action'], 'hold')

    def test_closed_and_pr_exclusion(self):
        for key, value in (('is_pr', True), ('state', 'closed')):
            s = fixture()
            s[key] = value
            self.assertEqual(result(s, 90)['action'], 'exclude')

    def test_reopened_requires_reassessment(self):
        s = fixture()
        s['events'] += [event('closed', 30, 11), event('reopened', 31, 12)]
        self.assertEqual(result(s, 90)['action'], 'cancel_candidate')

    def test_api_failure_and_incomplete_history(self):
        for key in ('api_ok', 'history_complete'):
            s = fixture()
            s[key] = False
            self.assertEqual(result(s, 60)['action'], 'hold')

    def test_missing_labels_or_event_id(self):
        s = fixture()
        del s['labels']
        self.assertEqual(result(s, 60)['action'], 'hold')
        s = fixture()
        del s['events'][0]['id']
        self.assertEqual(result(s, 60)['action'], 'hold')

    def test_same_timestamp_ambiguity(self):
        s = fixture()
        s['events'].append(event('unlabeled', 0, 11, OPT_IN))
        self.assertEqual(result(s, 60)['action'], 'hold')

    def test_unexplained_update(self):
        s = fixture()
        s['updated_at'] = at(31)
        self.assertEqual(result(s, 60)['reason'], 'unexplained_issue_update')

    def test_unknown_event(self):
        s = fixture()
        s['events'].append(event('new_github_event', 1, 11))
        self.assertEqual(result(s, 60)['action'], 'hold')

    def test_duplicate_or_premature_reminder(self):
        s = fixture()
        comment(s, 30)
        comment(s, 31, ident=101)
        self.assertEqual(result(s, 60)['reason'], 'duplicate_reminders')
        s = fixture()
        comment(s, 29)
        self.assertEqual(result(s, 60)['reason'], 'premature_reminder')

    def test_locked(self):
        s = fixture()
        s['locked'] = True
        self.assertEqual(result(s, 60)['action'], 'hold')

    def test_future_event(self):
        s = fixture()
        s['events'].append(event('renamed', 61, 11))
        self.assertEqual(result(s, 60)['action'], 'hold')


class ScanTests(unittest.TestCase):
    class Fake:
        def __init__(self, changed=False, fail=False):
            self.calls = 0
            self.changed = changed
            self.fail = fail

        def inventory(self, repo):
            return True, [123] if repo == REPO else []

        def snapshot(self, repo, number, approval):
            self.calls += 1
            if self.fail:
                raise URLError('synthetic failure')
            s = fixture()
            if self.changed and self.calls > 1:
                comment(s, 30, 'reporter', 'new feedback')
            return s

    def test_candidate_is_rechecked(self):
        client = self.Fake()
        report = scan(client, {}, START + timedelta(days=30))
        self.assertEqual(client.calls, 2)
        self.assertEqual(report[0]['issues'][0]['action'], 'remind_candidate')
        self.assertEqual(report[1]['issues'], [])

    def test_recheck_changed_fails_closed(self):
        report = scan(self.Fake(changed=True), {}, START + timedelta(days=30))
        self.assertEqual(report[0]['issues'][0]['reason'], 'changed_during_recheck')

    def test_api_failure_does_not_return_partial_report(self):
        with self.assertRaises(URLError):
            scan(self.Fake(fail=True), {}, START + timedelta(days=30))

    def test_pagination_and_host_restriction(self):
        class FakePages(GitHubRead):
            def __init__(self):
                self.count = 0

            def get(self, path):
                self.count += 1
                if self.count == 1:
                    return [1], '<https://api.github.com/x?page=2>; rel="next"'
                return [2], ''

        self.assertEqual(FakePages().pages('/x'), [1, 2])
        with self.assertRaises(ValueError):
            GitHubRead(token='fake').get('https://example.invalid/evil')

    def test_pagination_cycle_rejected(self):
        class Loop(GitHubRead):
            def get(self, path):
                return [], '<https://api.github.com/x>; rel="next"'

        with self.assertRaises(ValueError):
            Loop().pages('/x')

    def test_policy_does_not_mutate_input(self):
        s = fixture()
        before = copy.deepcopy(s)
        result(s, 30)
        self.assertEqual(s, before)


if __name__ == '__main__':
    unittest.main()

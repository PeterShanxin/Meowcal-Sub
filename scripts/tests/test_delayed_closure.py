import copy
import unittest
from datetime import datetime, timedelta, timezone
from urllib.error import URLError

from delayed_closure.__main__ import scan, write_gate
from delayed_closure.github_read import GitHubRead, REPOSITORIES
from delayed_closure.policy import BOT, OPT_IN, RECEIPT, close_text, evaluate, reminder_text
from delayed_closure.writer import GitHubWrite, apply

START = datetime(2026, 1, 1, tzinfo=timezone.utc)
REPO = REPOSITORIES[0]


def at(days=0, seconds=0):
    return (START + timedelta(days=days, seconds=seconds)).isoformat()


def event(kind, day, ident, label=None, actor='maintainer'):
    return {'kind': kind, 'id': ident, 'at': at(day), 'actor': actor, 'label': label}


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


def receipt(s, day, ident=50, actor=BOT, kind='labeled'):
    s['events'].append(event(kind, day, ident, RECEIPT, actor))
    if kind == 'labeled':
        s['labels'].append(RECEIPT)
    elif RECEIPT in s['labels']:
        s['labels'].remove(RECEIPT)
    s['updated_at'] = max(s['updated_at'], at(day))


def reminded(day=30):
    s = fixture()
    comment(s, day)
    receipt(s, day)
    return s


def result(s, day, seconds=0):
    return evaluate(s, START + timedelta(days=day, seconds=seconds))


class PolicyTests(unittest.TestCase):
    def test_29_day_boundary(self):
        self.assertEqual(result(fixture(), 29)['action'], 'wait')
        self.assertEqual(result(fixture(), 30, -1)['action'], 'wait')

    def test_30_day_boundary(self):
        self.assertEqual(result(fixture(), 30)['action'], 'remind_candidate')

    def test_59_60_boundaries(self):
        s = reminded()
        self.assertEqual(result(s, 59)['action'], 'wait')
        self.assertEqual(result(s, 60, -1)['action'], 'wait')
        r = result(s, 60)
        self.assertEqual(r['action'], 'close_candidate')
        self.assertEqual(r['state_reason'], 'completed')
        self.assertFalse(r['notice_posted'])
        self.assertFalse(r['lock'])
        self.assertIn('reopening', r['message'])
        self.assertIn('没有', result(fixture(), 30)['message'])

    def test_overdue_missing_reminder_never_closes(self):
        self.assertEqual(result(fixture(), 90)['action'], 'remind_candidate')

    def test_late_reminder_extends_close_deadline(self):
        s = reminded(45)
        self.assertEqual(result(s, 60)['action'], 'wait')
        self.assertEqual(result(s, 75, -1)['action'], 'wait')
        self.assertEqual(result(s, 75)['action'], 'close_candidate')

    def test_repeat_same_input_is_deterministic(self):
        s = fixture()
        self.assertEqual(result(s, 30), result(s, 30))
        s = reminded()
        self.assertEqual(result(s, 31)['action'], 'wait')
        self.assertEqual(result(s, 31), result(s, 31))

    def test_new_human_feedback_before_reminder(self):
        s = fixture()
        comment(s, 29, 'reporter', 'Still fails')
        self.assertEqual(result(s, 30)['action'], 'cancel_candidate')

    def test_new_human_feedback_after_reminder(self):
        s = reminded()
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
        s = reminded()
        s['events'] += [event('unlabeled', 35, 11, OPT_IN), event('unlabeled', 35, 13, RECEIPT, BOT),
                        event('labeled', 40, 12, OPT_IN)]
        s['labels'].remove(RECEIPT)
        s['updated_at'] = at(40)
        self.assertEqual(result(s, 70)['reason'], 'acceptance_or_release_not_verified')
        s['approval']['opt_in_event_id'] = 12
        self.assertEqual(result(s, 69)['action'], 'wait')
        self.assertEqual(result(s, 70)['action'], 'remind_candidate')
        self.assertIn(':12 -->', result(s, 70)['message'])

    def test_stale_receipt_label_holds_new_cycle(self):
        s = fixture()
        s['labels'].append(RECEIPT)
        self.assertEqual(result(s, 30)['reason'], 'receipt_label_mismatch')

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
        s = reminded()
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

    def test_cross_reference_without_id(self):
        s = fixture()
        s['events'].insert(0, event('cross-referenced', -5, None))
        self.assertEqual(result(s, 30)['action'], 'remind_candidate')
        s['events'].append(event('cross-referenced', 10, None))
        s['updated_at'] = at(10)
        self.assertEqual(result(s, 30)['reason'], 'new_activity:cross-referenced')

    def test_other_event_without_id_holds_only_that_issue(self):
        s = fixture()
        s['events'].append(event('renamed', 1, None))
        self.assertEqual(result(s, 30)['reason'], 'invalid_event_history')


class ReceiptTests(unittest.TestCase):
    def test_reminder_without_receipt_records_receipt_only(self):
        s = fixture()
        comment(s, 30)
        r = result(s, 90)
        self.assertEqual(r['action'], 'record_receipt_candidate')
        self.assertNotIn('message', r)

    def test_receipt_without_reminder_holds(self):
        s = fixture()
        receipt(s, 30)
        self.assertEqual(result(s, 90)['reason'], 'reminder_receipt_without_comment')

    def test_receipt_by_other_actor_or_removed_holds(self):
        s = fixture()
        comment(s, 30)
        receipt(s, 30, actor='maintainer')
        self.assertEqual(result(s, 60)['reason'], 'receipt_label_changed_by_other_actor')
        s = reminded()
        receipt(s, 31, ident=51, actor='maintainer', kind='unlabeled')
        self.assertEqual(result(s, 60)['reason'], 'receipt_label_changed_by_other_actor')

    def test_duplicate_receipts_hold(self):
        s = reminded()
        s['events'].append(event('labeled', 31, 51, RECEIPT, BOT))
        self.assertEqual(result(s, 60)['reason'], 'duplicate_receipts')

    def test_receipt_before_reminder_holds(self):
        s = fixture()
        receipt(s, 30)
        comment(s, 31)
        self.assertEqual(result(s, 90)['reason'], 'receipt_precedes_reminder')

    def test_close_notice_without_close_closes_only(self):
        s = reminded()
        comment(s, 60, body=close_text(10), ident=101)
        r = result(s, 61)
        self.assertEqual(r['action'], 'close_candidate')
        self.assertTrue(r['notice_posted'])

    def test_feedback_after_close_notice_cancels(self):
        s = reminded()
        comment(s, 60, body=close_text(10), ident=101)
        comment(s, 60.5, 'reporter', 'Still fails', ident=102)
        self.assertEqual(result(s, 61)['action'], 'cancel_candidate')

    def test_premature_or_orphan_close_notice_holds(self):
        s = reminded()
        comment(s, 50, body=close_text(10), ident=101)
        self.assertEqual(result(s, 61)['reason'], 'premature_close_notice')
        s = fixture()
        comment(s, 60, body=close_text(10), ident=101)
        self.assertEqual(result(s, 61)['reason'], 'close_notice_without_reminder')


class ScanTests(unittest.TestCase):
    class Fake:
        def __init__(self, changed=False, fail=False):
            self.calls = 0
            self.changed = changed
            self.fail = fail

        def inventory(self, repo):
            return {OPT_IN, RECEIPT}, [123] if repo == REPO else []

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

    def test_reader_keeps_cross_reference_without_id(self):
        issue = {'labels': [{'name': OPT_IN}], 'state': 'open', 'locked': False,
                 'updated_at': at(), 'comments': 0}
        timeline = [{'event': 'cross-referenced', 'created_at': at(-5),
                     'actor': {'login': 'someone'}, 'source': {}},
                    {'event': 'labeled', 'id': 10, 'created_at': at(),
                     'actor': {'login': 'maintainer'}, 'label': {'name': OPT_IN}}]

        class Reader(GitHubRead):
            def one(self, path):
                return copy.deepcopy(issue)

            def pages(self, path):
                return copy.deepcopy(timeline) if path.endswith('/timeline') else []

        s = Reader(token='fake').snapshot(REPO, 123)
        self.assertTrue(s['history_complete'])
        self.assertIsNone(s['events'][0]['id'])
        s['approval'] = fixture()['approval']
        self.assertEqual(result(s, 30)['action'], 'remind_candidate')

    def test_policy_does_not_mutate_input(self):
        s = fixture()
        before = copy.deepcopy(s)
        result(s, 30)
        self.assertEqual(s, before)


class FakeIssue:
    """In-memory issue that the fake writer mutates, so reruns see real effects."""

    def __init__(self, state):
        self.s = state
        self.day = 30
        self.writes = []
        self.next_id = 500
        self.fail_on = None
        self.interject = None

    # reader side
    def snapshot(self, repo, number, approval):
        if self.interject:
            self.interject(self)
            self.interject = None
        return copy.deepcopy(self.s)

    # writer side
    def _tick(self, kind):
        if self.fail_on == kind:
            self.fail_on = None
            raise URLError('synthetic write failure')
        self.writes.append(kind)
        self.next_id += 1
        return self.next_id, at(self.day, len(self.writes))

    def comment(self, number, body):
        ident, when = self._tick('comment')
        self.s['comments'].append({'id': ident, 'created_at': when, 'updated_at': when,
                                   'author': BOT, 'author_type': 'Bot', 'body': body})
        self.s['updated_at'] = when

    def add_label(self, number, label):
        ident, when = self._tick('add_label')
        self.s['events'].append({'kind': 'labeled', 'id': ident, 'at': when, 'actor': BOT,
                                 'label': label})
        self.s['labels'].append(label)
        self.s['updated_at'] = when

    def remove_label(self, number, label):
        ident, when = self._tick('remove_label:' + label)
        self.s['events'].append({'kind': 'unlabeled', 'id': ident, 'at': when, 'actor': BOT,
                                 'label': label})
        self.s['labels'].remove(label)
        self.s['updated_at'] = when

    def close(self, number):
        self._tick('close')
        self.s['state'] = 'closed'


def run(issue, day):
    issue.day = day
    clock = lambda: START + timedelta(days=day, hours=1)
    plan = scan_one(issue, clock())
    return apply(issue, issue, REPO, plan, {}, clock)


def scan_one(issue, now):
    return [{'number': 123, **evaluate(issue.snapshot(REPO, 123, None), now)}]


class WriterTests(unittest.TestCase):
    def test_full_cycle_writes_each_step_once(self):
        issue = FakeIssue(fixture())
        run(issue, 30)
        self.assertEqual(issue.writes, ['comment', 'add_label'])
        run(issue, 31)
        self.assertEqual(issue.writes, ['comment', 'add_label'])
        run(issue, 61)
        self.assertEqual(issue.writes, ['comment', 'add_label', 'comment', 'close'])
        self.assertEqual(issue.s['state'], 'closed')
        run(issue, 62)
        self.assertEqual(len(issue.writes), 4)

    def test_crash_after_reminder_records_receipt_without_second_comment(self):
        issue = FakeIssue(fixture())
        issue.fail_on = 'add_label'
        with self.assertRaises(URLError):
            run(issue, 30)
        self.assertEqual(issue.writes, ['comment'])
        run(issue, 31)
        self.assertEqual(issue.writes, ['comment', 'add_label'])
        self.assertEqual(sum(c['body'] == reminder_text(10) for c in issue.s['comments']), 1)

    def test_crash_after_close_notice_closes_without_second_notice(self):
        issue = FakeIssue(reminded())
        issue.fail_on = 'close'
        with self.assertRaises(URLError):
            run(issue, 61)
        self.assertEqual(issue.writes, ['comment'])
        run(issue, 62)
        self.assertEqual(issue.writes, ['comment', 'close'])
        self.assertEqual(sum(c['body'] == close_text(10) for c in issue.s['comments']), 1)

    def test_feedback_during_close_notice_prevents_close(self):
        class Replied(FakeIssue):
            def comment(self, number, body):
                super().comment(number, body)
                if body == close_text(10):
                    comment(self.s, 61.01, 'reporter', 'Still fails', ident=900)

        issue = Replied(reminded())
        done = run(issue, 61)
        self.assertEqual(issue.writes, ['comment'])
        self.assertEqual(issue.s['state'], 'open')
        self.assertEqual([x['action'] for x in done[0]['steps']], ['close_candidate'])
        run(issue, 62)
        self.assertEqual(issue.writes, ['comment', 'remove_label:' + OPT_IN,
                                        'remove_label:' + RECEIPT])

    def test_deleted_reminder_is_not_reposted(self):
        issue = FakeIssue(reminded())
        issue.s['comments'] = []
        run(issue, 61)
        self.assertEqual(issue.writes, [])

    def test_feedback_cancels_and_removes_both_labels(self):
        issue = FakeIssue(reminded())
        comment(issue.s, 40, 'reporter', 'Still fails', ident=101)
        run(issue, 41)
        self.assertEqual(issue.writes, ['remove_label:' + OPT_IN, 'remove_label:' + RECEIPT])
        run(issue, 90)
        self.assertEqual(len(issue.writes), 2)

    def test_activity_before_write_stops_mutation(self):
        issue = FakeIssue(fixture())
        issue.day = 30
        clock = lambda: START + timedelta(days=30, hours=1)
        plan = scan_one(issue, clock())
        issue.interject = lambda i: comment(i.s, 30.01, 'reporter', 'Still fails', ident=101)
        done = apply(issue, issue, REPO, plan, {}, clock)
        self.assertEqual(issue.writes, [])
        self.assertEqual(done[0]['steps'][0]['reason'], 'changed_before_write')

    def test_change_between_reads_stops_mutation(self):
        class Racing(FakeIssue):
            def snapshot(self, repo, number, approval):
                snap = super().snapshot(repo, number, approval)
                self.reads = getattr(self, 'reads', 0) + 1
                if self.reads == 3:
                    snap['updated_at'] = at(30, 5)
                return snap

        issue = Racing(fixture())
        done = run(issue, 30)
        self.assertEqual(issue.writes, [])
        self.assertEqual(done[0]['steps'][0]['reason'], 'changed_during_recheck')

    def test_non_mutating_plans_are_ignored(self):
        issue = FakeIssue(fixture())
        self.assertEqual(apply(issue, issue, REPO, [{'number': 123, 'action': 'wait'}], {}), [])
        self.assertEqual(issue.writes, [])


class WriteGateTests(unittest.TestCase):
    ENV = {'DELAYED_CLOSURE_WRITES': 'enabled', 'GITHUB_REPOSITORY': REPO, 'GH_TOKEN': 'x'}

    def test_all_gates_pass(self):
        self.assertIsNone(write_gate(REPO, self.ENV))

    def test_each_gate_refuses(self):
        for key, value, reason in (('DELAYED_CLOSURE_WRITES', 'yes', 'writes_not_enabled'),
                                   ('GITHUB_REPOSITORY', REPOSITORIES[1], 'repository_token_mismatch'),
                                   ('GH_TOKEN', '', 'missing_token')):
            with self.subTest(key=key):
                env = dict(self.ENV, **{key: value})
                self.assertEqual(write_gate(REPO, env), reason)
        self.assertEqual(write_gate('someone/else', self.ENV), 'unknown_repository')

    def test_writer_refuses_other_repository_and_endpoints(self):
        writer = GitHubWrite(GitHubRead(token='fake'), REPO)
        for path in (f'/repos/{REPOSITORIES[1]}/issues/1/comments',
                     f'/repos/{REPO}/pulls/1', f'/repos/{REPO}/issues/1/lock',
                     f'/repos/{REPO}/labels', f'/repos/{REPO}/issues/0'):
            with self.subTest(path=path):
                with self.assertRaises(ValueError):
                    writer._send('POST', path, {})


if __name__ == '__main__':
    unittest.main()

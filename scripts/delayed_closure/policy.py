"""Shared, pure delayed-closure policy. Decisions are proposals; the writer acts on them."""
from datetime import datetime, timedelta, timezone
from typing import Any

OPT_IN = 'status:awaiting-verification'
# Applied by the writer after it posts the reminder. A label event cannot be
# deleted, so it outlives a removed reminder comment.
RECEIPT = 'delayed-closure:reminder-sent'
BLOCKED = {'needs-hardware', 'type:feature', 'enhancement', 'security',
           'type:security', 'wontfix', 'duplicate', 'invalid', 'epic'}
BOT = 'github-actions[bot]'
MUTATING = {'remind_candidate', 'record_receipt_candidate', 'close_candidate', 'cancel_candidate'}
# Timeline events that GitHub documents without an `id`.
ID_OPTIONAL = {'cross-referenced'}


def timestamp(value: str) -> datetime:
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('timestamp must include timezone')
    return dt.astimezone(timezone.utc)


def reminder_text(event_id: int) -> str:
    return (f'<!-- meowcal-delayed-closure:v1:{event_id} -->\n\n'
            'The fix is available in a stable release and has passed the required '
            'maintainer validation. Can you confirm whether it resolves your issue? '
            'If there is no further activity for at least 30 days, and at least '
            '60 days have passed since opt-in, we may close this issue. '
            'Silence does not establish that the fix works for you.\n\n'
            '修复已进入稳定版本，并通过维护者要求的验收。请问问题是否仍然存在？'
            '若此后至少 30 天没有新活动，且距加入延迟关闭流程已满 60 天，'
            '我们可能关闭此 issue。没有回复不代表你的问题已确认修复。')


def close_text(event_id: int) -> str:
    return (f'<!-- meowcal-delayed-closure:close:v1:{event_id} -->\n\n'
            'Closing as completed because the released fix passed the required '
            'maintainer validation and the verification period has elapsed. '
            'We have not inferred reporter confirmation from silence. '
            'If the issue persists, comment here to request reopening, or open '
            'a new issue linking this one.\n\n'
            '已发布的修复通过了维护者要求的验收，且等待验证期限已满，因此按已完成关闭。'
            '这不代表原反馈者已确认修复。如问题仍存在，请在此留言申请重新打开，'
            '或新建 issue 并附上此链接。')


def decision(action: str, reason: str, **extra: Any) -> dict:
    return {'action': action, 'reason': reason, **extra}


def blocked_label(label: str) -> bool:
    return (label in BLOCKED or label.startswith('gate:') or
            'security' in label.lower() or label.startswith('status:unresolved'))


def evaluate(snapshot: dict, now: datetime) -> dict:
    """Return a conservative decision. Invalid/partial evidence never authorizes action."""
    try:
        if now.tzinfo is None:
            raise ValueError('now must include timezone')
        return _evaluate(snapshot, now)
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
        return decision('hold', 'invalid_or_incomplete_snapshot')


def _bot_comment(c: dict, body: str, start: datetime) -> bool:
    return (timestamp(c['created_at']) > start and c['created_at'] == c['updated_at'] and
            c['author'] == BOT and c['author_type'] == 'Bot' and c['body'] == body)


def _evaluate(s: dict, now: datetime) -> dict:
    if s.get('api_ok') is not True:
        return decision('hold', 'api_failure_or_incomplete_read')
    if s['is_pr'] is not False:
        return decision('exclude', 'pull_request')
    if s['state'] != 'open':
        return decision('exclude', 'not_open')
    if s['locked'] is not False:
        return decision('hold', 'locked_or_unknown_lock_state')
    labels = s['labels']
    if not isinstance(labels, list) or not all(isinstance(x, str) for x in labels):
        raise ValueError('invalid labels')
    if OPT_IN not in labels:
        return decision('exclude', 'not_opted_in')
    if s.get('history_complete') is not True:
        return decision('hold', 'history_incomplete')
    events = s['events']
    comments = s['comments']
    if not isinstance(events, list) or not isinstance(comments, list):
        raise ValueError('invalid history')
    # The latest label application starts a new cycle; never reuse an earlier reminder.
    transitions = [e for e in events if e['kind'] in ('labeled', 'unlabeled')
                   and e.get('label') == OPT_IN]
    transitions.sort(key=lambda e: timestamp(e['at']))
    if not transitions or transitions[-1]['kind'] != 'labeled':
        return decision('hold', 'opt_in_history_mismatch')
    opt = transitions[-1]
    start = timestamp(opt['at'])
    if len(transitions) > 1 and timestamp(transitions[-2]['at']) == start:
        return decision('hold', 'ambiguous_opt_in_order')
    if type(opt['id']) is not int or start > now or not opt.get('actor'):
        return decision('hold', 'invalid_opt_in')
    common = {'opt_in_at': opt['at'], 'opt_in_event_id': opt['id']}
    # Fail closed on a new gate, even when an older approval is on file.
    gates = sorted(x for x in labels if blocked_label(x))
    if gates:
        return decision('cancel_candidate', 'excluded_or_unmet_gate', gates=gates, **common)
    known_ids = set()
    observed_times = [start]
    receipts = []
    for e in events:
        at = timestamp(e['at'])
        if at > now:
            return decision('hold', 'invalid_event_history', **common)
        if e['id'] is None and e['kind'] in ID_OPTIONAL:
            pass
        elif type(e['id']) is not int or e['id'] in known_ids:
            return decision('hold', 'invalid_event_history', **common)
        else:
            known_ids.add(e['id'])
        if at < start or e is opt:
            continue
        # Every non-reminder event is conservatively considered substantive.
        # Comments are reconciled with the separate comments endpoint by the adapter.
        if e['kind'] == 'commented':
            continue
        if at == start:
            return decision('hold', 'activity_at_opt_in_timestamp', **common)
        if e['kind'] in ('labeled', 'unlabeled') and e.get('label') == RECEIPT:
            if e['kind'] != 'labeled' or e.get('actor') != BOT:
                return decision('hold', 'receipt_label_changed_by_other_actor', **common)
            receipts.append(at)
            observed_times.append(at)
            continue
        if e['kind'] in ('reopened', 'closed', 'labeled', 'unlabeled', 'renamed',
                         'edited', 'assigned', 'unassigned', 'milestoned',
                         'demilestoned', 'cross-referenced', 'referenced',
                         'connected', 'disconnected', 'locked', 'unlocked',
                         'transferred', 'marked_as_duplicate', 'unmarked_as_duplicate',
                         'pinned', 'unpinned', 'subscribed', 'unsubscribed'):
            return decision('cancel_candidate', 'new_activity:' + e['kind'], **common)
        return decision('hold', 'unknown_timeline_event:' + e['kind'], **common)
    if len(receipts) > 1:
        return decision('hold', 'duplicate_receipts', **common)
    if (RECEIPT in labels) != bool(receipts):
        # A receipt label left from an earlier cycle, or one removed by hand.
        return decision('hold', 'receipt_label_mismatch', **common)
    reminders = []
    close_notices = []
    seen_comments = set()
    for c in comments:
        created, updated = timestamp(c['created_at']), timestamp(c['updated_at'])
        if (updated < created or updated > now or type(c['id']) is not int or
                c['id'] in seen_comments):
            return decision('hold', 'invalid_comment_history', **common)
        seen_comments.add(c['id'])
        if updated < start:
            continue
        if created == start or updated == start:
            return decision('hold', 'comment_at_opt_in_timestamp', **common)
        if _bot_comment(c, reminder_text(opt['id']), start):
            reminders.append(created)
            observed_times.append(updated)
            continue
        if _bot_comment(c, close_text(opt['id']), start):
            close_notices.append(created)
            observed_times.append(updated)
            continue
        return decision('cancel_candidate', 'new_or_edited_comment', **common)
    if len(reminders) > 1:
        return decision('hold', 'duplicate_reminders', **common)
    if len(close_notices) > 1:
        return decision('hold', 'duplicate_close_notices', **common)
    if receipts and not reminders:
        return decision('hold', 'reminder_receipt_without_comment', **common)
    # Issue edits/deletions may not have a reliable timeline entry. Unexplained
    # updated_at is a stop, not evidence of inactivity.
    updated = timestamp(s['updated_at'])
    if updated < start or updated > max(observed_times) or updated > now:
        return decision('hold', 'unexplained_issue_update', **common)
    approval = s.get('approval')
    if not isinstance(approval, dict):
        return decision('hold', 'missing_maintainer_acceptance', **common)
    if (approval.get('repository') != s['repository'] or
            approval.get('issue') != s['number'] or
            approval.get('opt_in_event_id') != opt['id'] or
            approval.get('maintainer') != opt['actor'] or
            approval.get('maintainer_verified') is not True or
            approval.get('issue_kind') != 'released_bug_fix' or
            approval.get('all_non_reporter_gates_passed') is not True or
            approval.get('release_verified') is not True or
            not approval.get('release_tag') or
            not isinstance(approval.get('fix_prs'), list) or not approval['fix_prs'] or
            not all(type(n) is int and n > 0 for n in approval['fix_prs']) or
            not isinstance(approval.get('evidence_urls'), list) or not approval['evidence_urls'] or
            not all(isinstance(u, str) and u.startswith('https://') for u in approval['evidence_urls'])):
        return decision('hold', 'acceptance_or_release_not_verified', **common)
    if timestamp(approval['release_published_at']) > start:
        return decision('hold', 'opt_in_precedes_release', **common)
    if timestamp(approval['accepted_at']) > start:
        return decision('hold', 'opt_in_precedes_acceptance', **common)
    reminder_due = start + timedelta(days=30)
    if not reminders:
        if close_notices:
            return decision('hold', 'close_notice_without_reminder', **common)
        if now >= reminder_due:
            return decision('remind_candidate', '30_days_without_activity',
                            message=reminder_text(opt['id']), **common)
        return decision('wait', 'before_reminder_due', due_at=reminder_due.isoformat(), **common)
    reminder = reminders[0]
    if reminder < reminder_due:
        return decision('hold', 'premature_reminder', **common)
    if not receipts:
        # The reminder was posted but the run stopped before recording it.
        return decision('record_receipt_candidate', 'reminder_without_receipt',
                        label=RECEIPT, **common)
    if receipts[0] < reminder:
        return decision('hold', 'receipt_precedes_reminder', **common)
    close_due = max(start + timedelta(days=60), reminder + timedelta(days=30))
    if close_notices:
        if close_notices[0] < close_due:
            return decision('hold', 'premature_close_notice', **common)
        # The notice was posted but the run stopped before closing the issue.
        return decision('close_candidate', 'close_notice_without_close',
                        due_at=close_due.isoformat(), state_reason='completed',
                        message=close_text(opt['id']), notice_posted=True, lock=False, **common)
    if now >= close_due:
        return decision('close_candidate', '60_days_and_30_days_after_reminder',
                        due_at=close_due.isoformat(), state_reason='completed',
                        message=close_text(opt['id']), notice_posted=False, lock=False, **common)
    return decision('wait', 'before_close_due', due_at=close_due.isoformat(), **common)

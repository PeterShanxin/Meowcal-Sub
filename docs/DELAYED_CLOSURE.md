# Delayed closure (review candidate; not active)

Shared policy: [Sub 1 #577](https://github.com/PeterShanxin/Meowcal-Sub/issues/577) and [Sub 2 #240](https://github.com/PeterShanxin/Meowcal-Sub-2/issues/240). This change only proposes decisions; there is no writer or active workflow.

## Maintainer procedure

1. Confirm a merged fix in a stable public app release and independently complete every required non-reporter acceptance gate. Record the exact release/channel, fix PRs and evidence. Feature requests, security reports, unresolved defects, `needs-hardware`, `gate:manual-validation` and other unmet gates are excluded. Reporter silence is not proof of a fix.
2. Only a maintainer may apply `status:awaiting-verification` after acceptance. Bind a reviewed approval record to the actual label event ID, actor and time. Never backdate the clock to issue creation, merge or release.
3. At 30 elapsed UTC days after opt-in, propose one bilingual reminder. Close as completed only after 60 days from opt-in AND 30 days from the actual reminder. A late first run proposes a reminder, not closure. Do not lock.
4. New human feedback, substantive activity, reopened state or a new blocking gate cancels the cycle. A future approved writer removes the opt-in label. Removing it cancels; reapplying requires a fresh acceptance and event ID. Explicit reporter confirmation permits earlier manual closure only when all gates pass. Users can comment to request reopening or link a new issue.
5. Unknown events, ambiguous timestamps, inconsistent history, missing permissions, API failures and unexplained updates hold action. Re-read evidence immediately before proposing any action.

## Run the review candidate

Python 3.11+; standard library only. From repository root (PowerShell: `$env:PYTHONPATH = 'scripts'`):

```bash
PYTHONPATH=scripts python -m unittest discover -s scripts/tests -p test_delayed_closure.py -v
PYTHONPATH=scripts python -m delayed_closure --live --approvals docs/delayed-closure-approvals.json
```

The CLI is GET-only and scans both repositories, including Sub 1 #530/#531. No mutation endpoint exists. Optional `GH_TOKEN` must be read-only and able to read required evidence; permission failures stop the run. Nonzero exit means no partial decisions may be used. The ledger is empty until a maintainer has approved actual opt-in events. Example record (synthetic only):

```json
{
  "PeterShanxin/Meowcal-Sub#123": {
    "repository": "PeterShanxin/Meowcal-Sub",
    "issue": 123,
    "opt_in_event_id": 123456,
    "maintainer": "maintainer-login",
    "issue_kind": "released_bug_fix",
    "release_tag": "v1.0.0",
    "fix_prs": [
      20
    ],
    "accepted_at": "2026-01-01T00:00:00Z",
    "all_non_reporter_gates_passed": true,
    "evidence_urls": [
      "https://example.invalid/independent-acceptance"
    ]
  }
}
```

The reviewer confirms evidence, release channel and historical actor authority. The adapter independently checks current collaborator permissions, stable release assets and release ancestry. It does not infer approval from a label alone.

## Read-only pilot inventory (2026-12-15)

Neither repository has the opt-in label or opted-in open issues. No clock has started. [Sub 1 #530](https://github.com/PeterShanxin/Meowcal-Sub/issues/530) is a technical candidate: [PR #544](https://github.com/PeterShanxin/Meowcal-Sub/pull/544) is included in v0.16.0 and its [x64 and ARM64 cross-volume tests](https://github.com/PeterShanxin/Meowcal-Sub/actions/runs/48945439536) passed. [Fresh x64 setup](https://github.com/PeterShanxin/Meowcal-Sub/actions/runs/49001075787) passed with redirected settings and ModelScope fallback. Formal maintainer acceptance is still needed.

[Sub 1 #531](https://github.com/PeterShanxin/Meowcal-Sub/issues/531) remains open and ineligible: [#545](https://github.com/PeterShanxin/Meowcal-Sub/pull/545) improves diagnostics; [#558](https://github.com/PeterShanxin/Meowcal-Sub/pull/558) verifies x64 OCR pack fallback. ARM64 full fallback coverage is not established, and optional Snapdragon NPU remains GitHub-only in [v0.16.1](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.16.1). Website/updater downloads are distinct from first-run setup.

## Remaining activation gates

Review both repositories' live GET-only scans and required CI. Keep the single implementation in Sub 1; Sub 2 links to it. Before enabling a writer, use repo-local permissions with `issues: write`, no pull-request writes, a concurrency guard and trusted workflow identity; add a durable per-cycle reminder receipt, crash/retry reconciliation and handling of deleted/edited reminders. Recheck immediately before each mutation and test feedback racing a close. GitHub REST cannot atomically combine the recheck with a mutation; do not claim a race-free guarantee without evidence. A comment marker alone is insufficient if the comment is removed. Review the residual race and stop on uncertainty. No actual writes or scheduled activation until the implementation and dry-run have been reviewed.

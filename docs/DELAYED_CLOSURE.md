# Delayed closure

Shared policy for [Sub 1 #577](https://github.com/PeterShanxin/Meowcal-Sub/issues/577) and [Sub 2 #240](https://github.com/PeterShanxin/Meowcal-Sub-2/issues/240). The implementation lives here; Sub 2 links to this document.

## Maintainer procedure

1. Confirm a merged fix in a stable public app release and independently complete every required non-reporter acceptance gate. Record the exact release/channel, fix PRs and evidence. Feature requests, security reports, unresolved defects, `needs-hardware`, `gate:manual-validation` and other unmet gates are excluded. Reporter silence is not proof of a fix.
2. Only a maintainer may apply `status:awaiting-verification` after acceptance. Bind a reviewed approval record to the actual label event ID, actor and time. Never backdate the clock to issue creation, merge or release.
3. At 30 elapsed UTC days after opt-in, the writer posts one bilingual reminder. It closes as completed only after 60 days from opt-in AND 30 days from the actual reminder. A late first run reminds; it does not close. Issues are never locked.
4. New human feedback, substantive activity, reopened state or a new blocking gate cancels the cycle: the writer removes the opt-in label. Removing it by hand also cancels; reapplying requires a fresh acceptance and event ID. Explicit reporter confirmation permits earlier manual closure only when all gates pass. Users can comment to request reopening or link a new issue.
5. Unknown events, ambiguous timestamps, inconsistent history, missing permissions, API failures and unexplained updates hold action for a maintainer.

## Writes and recovery

Each write, including the second write of a step, follows a fresh read of the issue, its timeline, comments and approval evidence, a second identical read, and the same decision as the plan. Otherwise the issue is left alone for that run.

| Step | Writes, in order | If the run stops between writes |
| --- | --- | --- |
| Remind | reminder comment, then the `delayed-closure:reminder-sent` label | the next run adds only the label |
| Close | closing comment, then (after new reads) close as completed | the next run only closes |
| Cancel | remove `status:awaiting-verification`, then the receipt label | the issue is already out of the process |

The receipt label is the durable record that a reminder went out: a label event survives a deleted comment. Timeline events that GitHub documents without an ID (cross-references) are accepted; any other event without one holds that issue. A receipt without its reminder (deleted reminder), a receipt changed by anyone except `github-actions[bot]`, a duplicate reminder or receipt, or a receipt label left from an earlier cycle holds the issue for a maintainer. A failed request is not retried in the same run; the next run reconciles from the issue's own history.

GitHub REST cannot combine the final read with a write. Activity that lands in that gap is seen by the next run and cancels the cycle, so at most one reminder or one closure can follow it. A maintainer reopens a closed issue in that case.

## Run it

Python 3.11+, standard library only. From the repository root (PowerShell: `$env:PYTHONPATH = 'scripts'`):

```bash
PYTHONPATH=scripts python -m unittest discover -s scripts/tests -p test_delayed_closure.py -v
PYTHONPATH=scripts python -m delayed_closure --live --approvals docs/delayed-closure-approvals.json
```

`--live` alone only reads. `--repository` limits a run to one repository. `--write` also needs `--repository`, `DELAYED_CLOSURE_WRITES=enabled`, `GITHUB_REPOSITORY` equal to that repository and `GH_TOKEN`; it refuses otherwise and writes only to issues in that repository. Nonzero exit means no partial decisions may be used.

The **Delayed closure** workflow runs the tests on pull requests. A manual run with `mode=dry-run` reports decisions with read-only permissions. Writes run daily at 02:17 UTC on a schedule, or manually with `mode=write`. The write job has `issues: write`, no pull-request writes and one concurrency group shared with manual runs. It runs only on `main` and only when the repository variable `DELAYED_CLOSURE_WRITES` is `enabled`; deleting the variable stops all writes. Both opt-in and receipt labels must exist in the repository.

## Approval ledger

`docs/delayed-closure-approvals.json` lists reviewed approvals. It stays empty until a maintainer approves an actual opt-in event. Example record (synthetic only):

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

The reviewer confirms evidence, release channel and historical actor authority. The reader independently checks current collaborator permissions, stable release assets and release ancestry. It does not infer approval from a label alone.

## Pilot inventory (2026-12-15)

[Sub 1 #530](https://github.com/PeterShanxin/Meowcal-Sub/issues/530) is opted in: [PR #544](https://github.com/PeterShanxin/Meowcal-Sub/pull/544) is included in v0.16.0 and v0.16.1, and its [x64 and ARM64 cross-volume tests](https://github.com/PeterShanxin/Meowcal-Sub/actions/runs/48945439536) passed. [Fresh x64 setup](https://github.com/PeterShanxin/Meowcal-Sub/actions/runs/49001075787) passed with redirected settings and ModelScope fallback. The maintainer accepted it and applied the opt-in label on 2026-12-15, so the reminder is due from 2027-01-14 and closure can come no earlier than 2027-02-13. No other issue in either repository is opted in.

[Sub 1 #531](https://github.com/PeterShanxin/Meowcal-Sub/issues/531) remains open and ineligible: [#545](https://github.com/PeterShanxin/Meowcal-Sub/pull/545) improves diagnostics; [#558](https://github.com/PeterShanxin/Meowcal-Sub/pull/558) verifies x64 OCR pack fallback. ARM64 full fallback coverage is not established, and optional Snapdragon NPU remains GitHub-only in [v0.16.1](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.16.1). Website/updater downloads are distinct from first-run setup.

## Activation

Sub 1 is active: both labels exist, `DELAYED_CLOSURE_WRITES` is `enabled` and the workflow runs daily. Nothing is reminded or closed until a maintainer records an approval in the ledger and applies the opt-in label to an issue; #530 is the first opted-in issue.

Sub 2 needs its own workflow that runs this code at a pinned Sub 1 commit with Sub 2's own token.

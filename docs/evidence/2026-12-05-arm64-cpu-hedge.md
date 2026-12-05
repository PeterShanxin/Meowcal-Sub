# Racing a second CPU translation after 2.3 seconds

This Windows ARM64 experiment compares the adaptive CPU policy at `6856b22` (A) with same-cue redundant inference (B). The production branch continues to use A. The experiment used an isolated optimized Core with the release app's Rust output validation compiled into the harness. It exercises real llama.cpp inference without OCR, a visible overlay, or the app's suggestion and retry UI.

Keep A as the default on this hardware. A translated 66 of 120 cue occurrences correctly before replacement and B translated 54. The two paired gains came from the primary in one three-core replay. The single-thread auxiliary submitted 18 duplicate requests and won none. Both strategies used a shared 4.6-second inference allowance per cue and the same five-second display cutoff.

## What counted as a translated subtitle

The fixture is a 31.4-second authored Chinese station scene. Each of its ten cues has a fixed onset, replacement time and English reference. A cue scores one if a complete accepted English result arrives before the replacement and preserves its reference meaning. Once the cue changes, its result is discarded. An accepted but late translation remains visible in the evidence table for review. All distinct English outputs were reviewed against their source and reference. The review checks actors, destinations, numbers, times, negation and requested actions. An application pass alone earns no semantic credit.

Each A/B pair used the same schedule, fixture and settings. The driver kept one active Core request and submitted the newest still-visible cue when the slot became free. It did not shift the timeline to accommodate slow completions. Queueing consumes the cue's 4.6-second inference allowance. The five-second outer limit also starts at the fixed onset. A numeric reply time on a rejected or expired request records its terminal response. Only rows containing translation text have a usable-output arrival time.

## Experiment

The laptop was a 12-core Snapdragon X Elite X1E80100 running Windows ARM64 build 26300.10075, the b10155 CPU runtime and HY-MT1.5-1.8B-Q4_K_M. All rounds used the same installed assets copied to an isolated development partition. The prompt was the app's Chinese-to-English plain translation prompt, with empty context, temperature 0, seed 42, top-k 20, top-p 0.6, repeat penalty 1.05, a 120-token cap and subtitle-shaped output validation. The gate runs the app's raw-output checks, sanitization and final subtitle checks.

- **A** runs the branch's existing completion handler. When a regular request is slow, it can prepare a one-thread worker. It sends the following cue there after a timeout.
- **B** keeps the same recovery behavior. When a regular request is still pending at 2.3 seconds, it requests the same text from the auxiliary worker as soon as that worker is ready. Both requests share the original deadline. After the threshold, a rejected or failed candidate leaves the other one eligible. The first candidate that passes the app's checks wins and Core drops the losing HTTP future. When the auxiliary is still loading, it has no HTTP request to cancel.
- Every run started a fresh Core, completed the same readiness sample and translated the same greeting. Cold blocks started the scene with only the primary. Ready blocks also loaded the auxiliary and verified health before the first cue, without giving it a translation prompt. The standby can subsequently be retired or reloaded by either policy. The evidence distinguishes the actual auxiliary state at the threshold from the condition at the beginning of the block.
- For each scheduling condition, the four paired blocks were cold A/B, ready B/A, cold B/A, ready A/B. The three conditions were ordinary scheduling, three-core affinity, and a 20% Windows job CPU cap on the experiment driver and its process tree. The quota experiment retained full affinity and the observed eight-thread primary and one-thread auxiliary. It did not load other processes on the host.

| Scheduling | A on time | B on time | B rescued / lost | Both on time | Slower B among both | B slowdown median / max (ms), slower cases only |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default, 8 primary workers | 24/40 | 24/40 | 0 / 0 | 24 | 11 | 605 / 1,055 |
| Three cores, 2 primary workers | 22/40 | 22/40 | 2 / 2 | 20 | 13 | 141 / 1,589 |
| 20% job cap, 8 primary workers | 20/40 | 8/40 | 0 / 12 | 8 | 6 | 160 / 353 |
| All | 66/120 | 54/120 | 2 / 14 | 52 | 30 | 189 / 1,589 |

The [paired cue table](2026-12-05-arm64-cpu-hedge-paired.csv) contains the text, reference, both returned translations, semantic reviews, dispatch lag, actual reply time, winner, helper state and B-minus-A arrival difference for every pair. A positive difference means B arrived later. An empty difference means that at least one arm returned no usable translation.

### On-time gains and losses

| Scheduling | Block | Cue | Change | A reply (ms) | B reply (ms) | B outcome |
| --- | --- | --- | --- | ---: | ---: | --- |
| three-core | cold1 | 04 | lost | 1,997 | 2,991 | correct, late (primary) |
| three-core | cold1 | 08 | rescued | 4,610 | 1,868 | correct, on time (primary) |
| three-core | cold1 | 10 | rescued | 2,311 | 338 | correct, on time (primary) |
| three-core | ready2 | 04 | lost | 1,262 | 3,424 | correct, late (primary) |
| 20%-job-cap | cold1 | 04 | lost | 2,103 | 3,260 | correct, late (primary) |
| 20%-job-cap | cold1 | 08 | lost | 2,328 | 3,496 | correct, late (primary) |
| 20%-job-cap | cold1 | 10 | lost | 650 | 3,173 | correct, late (recovery) |
| 20%-job-cap | ready1 | 01 | lost | 3,105 | 4,613 | TRANSPORT_ERROR (already-loaded) |
| 20%-job-cap | ready1 | 04 | lost | 1,744 | 3,074 | correct, late (primary) |
| 20%-job-cap | cold2 | 05 | lost | 2,716 | 4,607 | TRANSPORT_ERROR (recovery-only) |
| 20%-job-cap | cold2 | 06 | lost | 1,225 | 3,924 | correct, late (recovery) |
| 20%-job-cap | cold2 | 08 | lost | 2,691 | 4,602 | TRANSPORT_ERROR (recovery-only) |
| 20%-job-cap | cold2 | 10 | lost | 739 | 2,274 | correct, late (recovery) |
| 20%-job-cap | ready2 | 04 | lost | 2,169 | 4,154 | correct, late (primary) |
| 20%-job-cap | ready2 | 05 | lost | 2,301 | 4,602 | TRANSPORT_ERROR (already-loaded) |
| 20%-job-cap | ready2 | 06 | lost | 1,342 | 4,527 | correct, late (recovery) |

### What the auxiliary actually did

| Worker state when B crossed 2.3 s | Triggers | Auxiliary requests sent | Auxiliary first valid wins | Primary first valid wins | Neither won |
| --- | ---: | ---: | ---: | ---: | ---: |
| New process | 15 | 2 | 0 | 13 | 2 |
| Existing process, model still loading | 1 | 1 | 0 | 0 | 1 |
| Model already loaded | 16 | 15 | 0 | 7 | 9 |

68 B cues took the ordinary path without reaching the hedge. Another 20 were already routed to the recovery worker after the previous cue expired. The worker state at the threshold comes from native model-loaded events in the merged log. An auxiliary request counts as sent only after its health check. On a winner, 6 losing HTTP requests were canceled in flight. In 14 cases the losing path was canceled before it sent a request.

Cue 03 reversed who should wait for whom. Cue 07 changed an instruction to collect the younger sister into a first-person plan. Cue 09 turned what was said yesterday into a claim that yesterday was Wednesday. The reference review catches these errors even when the output gate accepts the English.


The cost can carry over to later cues. In the first quota-limited cold pair, A rejected cue 02 at 4,266 ms. B waited for the other candidate and returned at 4,859 ms from cue onset. By cue 04, B submitted the bus-home sentence 1,566 ms into its 2,950 ms display window. Both arms translated it correctly. A arrived at 2,103 ms and B at 3,260 ms, after replacement.

## Immediately after a dual timeout

Eight immediate long/short pairs ran under each of default scheduling and three-core affinity. A real dual timeout required both HTTP submissions, two native slot starts, neither candidate returning or being rejected before the shared deadline, and a timeout response. The short request was issued immediately after that response, before logging the pair. [Every attempt and exclusion](2026-12-05-arm64-cpu-hedge-timeout.csv)

| Scheduling | Real dual timeouts / attempted | First short correct | First short median / max (ms) |
| --- | ---: | ---: | ---: |
| Default | 6/8 | 6/6 | 2,154 / 2,694 |
| Three cores | 8/8 | 8/8 | 1,557 / 2,141 |

Across genuine dual timeouts the short cue took 1,941 ms at the median, 2,694 ms at p95 and 2,694 ms at maximum. The measured gap before submitting it was 0.187–0.308 ms. There was no restart or intentional sleep between the two requests.

The native logs also showed a matching cancellation for both started task IDs before the next long request in 13 of those 14 trials. The immediately following short cue was correct in 13/13 of this stricter subset.

## Boundaries

These are paired observations on one laptop and one short segment. They distinguish text quality, arrival time and display eligibility. Changes in arrival time between replays can also reflect normal scheduling variance. The hard-cap results describe the deliberately constrained job. The experiment keeps context off and does not measure OCR, language retries, source tracking, or display rendering. All rounds used the normal Core shutdown request followed by a path-scoped process sweep.

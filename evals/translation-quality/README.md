# Subtitle translation into Simplified Chinese

Compare two prompts or model versions on the same 180 original cues. Use the
automatic checks to find lines to review. **Character overlap measures wording,
not translation quality.** Use a bilingual judge for meaning and naturalness.

## Set and runs

[dialogue.tsv](dialogue.tsv) has 60 cues per language. Japanese and Korean each
have five per category. English has six each for everyday talk, idioms and slang,
numbers/time/money, negation (including double negatives) and split fragments.
It has five each for names and address, politeness, questions and particles,
interjections, OCR noise and signs. Dropped subjects have five each in Japanese
and Korean only.

Each ID identifies one source cue. Context gives the preceding cue where useful.
The reference and optional alternate are examples. In `require`, match at least
one substring per comma-separated group. A pipe separates alternatives.
`forbid` lists excluded substrings separated by pipes. `max` counts characters
including punctuation after Unicode NFKC normalization and removal of whitespace
and thousands separators.

From this directory with Node 24, use fresh paths outside Git.

```sh
node score.mjs validate
node score.mjs template base.jsonl
node score.mjs template next.jsonl
node score.mjs score base.jsonl > base.json
node score.mjs compare base.jsonl next.jsonl > comparison.json
node judge.mjs blind base.jsonl next.jsonl 42 sheet.jsonl private-key.jsonl
node judge.mjs tally sheet.jsonl private-key.jsonl > ratings.json
```

Fill the templates before scoring. Each UTF-8 JSONL line is one object such as
`{"id":"en01","output":"往旁边挪一点好吗？","latencyMs":120,"metadata":{"run":"base"}}`.
Only ID and output are required for single-run scoring. Keep the generated
`setHash` on every record for comparison and judging. It hashes all parsed
rows in order with SHA-256. Unknown or repeated IDs and mismatched hashes
stop scoring. Missing IDs and blank answers count separately and score zero.

## Collecting later with Core

Use an already prepared, authorized development store. Follow the
[Core API](../../core/README.md) over standard input and output. Send one
request at a time with a fresh numeric ID. Start with API 1 `hello` using
`client: "sub1"`, `profile: "development"`, the exact `expectedVersion` and
an absolute scratch `storageRoot`. Check `status`, then `ready`. Stop if
anything is missing. Warm up separately and exclude that request.

For each source, send a frame like this with the actual model ID and prompt.
Use the current cue alone for the [app policy](../../docs/adr/0014-session-name-table.md).
For a context experiment, give both runs the same preceding cues.

```json
{
  "id": 4,
  "api": 1,
  "method": "complete",
  "params": {
    "timeoutMs": 30000,
    "request": {
      "model": "MODEL_ID",
      "messages": [
        {
          "role": "user",
          "content": "Translate the following segment into Chinese, without additional explanation.\n\nCan you scoot over a bit?"
        }
      ],
      "temperature": 0.7,
      "top_k": 20,
      "top_p": 0.6,
      "repeat_penalty": 1.05,
      "max_tokens": 120
    }
  }
}
```

Match the final reply by numeric ID. Copy `result.choices[0].message.content`
unchanged into the cue's output. Leave errors blank and record the error code
in metadata. Time send to final reply. Send `shutdown` when done. Keep hardware,
settings, order and time limits fixed. Record versions, prompt and sampling
settings. Change one factor and alternate run order across repeats.

## Reading results

Reports group by language, category and both. Check `flagged` for distinct
lines and `counts` for individual issues. Script checks, common Traditional
characters and explanation patterns can miss errors or flag valid names.
Japanese kanji can look identical to Chinese. Review the actual answers.

`chrf` averages the best reference match per line on a 0–100 scale. It uses
character sequences of length 1–6 up to the shorter text, with recall weighted
four times as much as precision. The comparison lists changed IDs and reports
next minus base. Its 95% paired bootstrap interval resamples line pairs within
each group 10,000 times with seed 48102. If it includes zero, treat the
difference as inconclusive. Small groups and related fragments limit inference.
The interval covers cue variation alone.

## Blind review

Share only the sheet. The seed sets A/B order independently per cue. Replace
the four nulls per row with integers, keeping the order and answers intact.
Use context for meaning. Score each dimension separately. For “Don't let the
soup boil over” the examples below illustrate each scale.

| Score | Adequacy                              | Fluency                                    |
| ----- | ------------------------------------- | ------------------------------------------ |
| 3     | Full meaning and tone, 别让汤溢出来。 | Natural speech, 别让汤溢出来。             |
| 2     | Small detail lost, 看着点汤。         | Slightly formal, 请勿让汤汁溢出。          |
| 1     | Only a fragment of meaning, 汤开了。  | Awkward but readable, 不要允许汤煮到外面。 |
| 0     | Reversed or unrelated, 让汤溢出来吧。 | Unreadable, 汤让不外煮。                   |

Give blanks zero on both scales. Tally returns counts in 0–3 order and means
for each run. Keep the key private until grading ends.

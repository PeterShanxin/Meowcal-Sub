# Usage summary schema, version 1

The receiver owns this schema. A new field needs a named product decision and a new `schema`
number; new values of an open field (reader, fallback reason, language tag) do not.
[`usage-schema.mjs`](usage-schema.mjs) is the validator and the source of the limits below.

## Request

`POST /v1/usage` with `Content-Type: application/json` and an exact `Content-Length` (at most
65,536 bytes). The body is a UTF-8 JSON object with exactly these fields; any other field is rejected.

| Field      | Value                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | The integer `1`.                                                                                                                                              |
| `summary`  | A random v4 UUID for this summary. A client reuses it when retrying the same summary and generates a new one for the next. It is not tied to an installation. |
| `sessions` | 1 to 256 rows.                                                                                                                                                |

Each row holds exactly these fields. A row counts sessions that share every dimension.

| Field              | Value                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `version`          | App version `major.minor.patch`, each part 0-9999 without leading zeros.                           |
| `arch`             | `x64` or `arm64`.                                                                                  |
| `source`, `target` | Registry language tag: 2-3 letters followed by up to three subtags of 2-8 letters or digits.       |
| `profile`          | `automatic`, `compatibility` or `custom`.                                                          |
| `reader`           | Actual OCR reader id: a letter, then letters, digits, `.`, `_` or `-`, at most 40 characters.      |
| `routing`          | Origin of the Profile choice: `user`, `default` or `unknown`.                                      |
| `backend`          | `cpu`, `gpu`, `npu` or `unknown`.                                                                  |
| `fallback`         | `none`, or a fallback reason code in the same format as `reader`.                                  |
| `latency`          | Seven integers, 0-10,000 each, with at least one above zero. Session counts by end-to-end latency. |

Latency buckets, in order: under 500 ms, under 1 s, under 2 s, under 4 s, under 8 s, 8 s or more, and
sessions that recorded no latency. A row's session count is the sum of its `latency` entries. One
summary holds at most 100,000 sessions. Rows may repeat a dimension combination, and summaries may
differ in size; the receiver adds everything.

## Responses

| Status                          | Meaning                                                                  |
| ------------------------------- | ------------------------------------------------------------------------ |
| 200 `{"accepted":true}`         | Counted, or already counted (same `summary`, retried within eight days). |
| 400 `{"error":"USAGE_INVALID"}` | Invalid payload. Do not retry unchanged.                                 |
| 413 / 415                       | Bad `Content-Length` or `Content-Type`.                                  |
| 429                             | Rate limit or a daily bound. Retry later with the same `summary`.        |
| 503                             | Receiver error. Retry later with the same `summary`.                     |

## Export

`GET /v1/usage/export/{YYYY-MM}` with the export bearer credential returns:

```json
{
  "schema": 1,
  "days": [
    {
      "day": "2026-12-12",
      "summaries": 2,
      "sessions": [
        { "version": "0.16.0", "arch": "arm64", "...": "...", "latency": [1, 2, 0, 0, 0, 0, 0] }
      ]
    }
  ]
}
```

`day` is the UTC day of acceptance. `summaries` counts accepted summaries, and `sessions` rows
carry the summed counts. Neither measures active users.

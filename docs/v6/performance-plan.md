# V6 Performance Plan: Inbox and File Open

## Scope

Measure two user critical paths before changing either implementation:

1. Inbox load: authenticated `GET /api/documents` as `document_officer` and `faculty_staff`.
2. File open: authenticated `GET /api/documents/:id/preview-file` for previewable files and `GET /api/documents/:id/download-file` for downloads. Use synthetic files of 100 KB, 1 MB, and 5 MB.

The inbox dataset must be isolated and contain exactly 1,000 or 5,000 synthetic documents for the corresponding run. The staff token must belong to the seeded faculty test user, and the file document IDs must be readable by both test roles. Do not run against production or include real document data.

## Measures

For every path, role, concurrency level, and repetition, record:

- p50 and p95 request latency from k6.
- Error rate (non-2xx responses and transport errors).
- Response size in bytes. For file paths, confirm it matches the seeded object size.
- Lambda `Duration` p50/p95 and `Init Duration` from CloudWatch for the exact run window.
- Per-request server timing for Cognito token validation, database operations (including role lookup), S3 operations, and total handler time. Emit only numeric durations, a normalized route name, and HTTP status; do not log tokens, user identifiers, document IDs, filenames, query strings, or response bodies.

The Inbox target is p95 below 1 second at 5,000 documents. File-open results are comparative baselines; report p50/p95 by size and path before setting a numeric target.

## Fixed test matrix

| Path | Role | Dataset / object | Concurrent users | Repetitions |
|---|---|---|---:|---:|
| `GET /api/documents` | `document_officer` | 1,000 and 5,000 documents | 1, 10, 50 | 3 each |
| `GET /api/documents` | `faculty_staff` | 1,000 and 5,000 documents assigned to the test user | 1, 10, 50 | 3 each |
| `preview-file` | both roles | 100 KB, 1 MB, 5 MB | 1, 10, 50 | 3 each |
| `download-file` | both roles | 100 KB, 1 MB, 5 MB | 1, 10, 50 | 3 each |

## Run procedure

1. Deploy one fixed V6-before build to an isolated dev/staging environment. Record commit SHA, AWS region, Lambda runtime, memory, timeout, VPC/subnets, and test-window UTC timestamps. Keep these settings fixed for all Before runs.
2. Create the isolated seed dataset and upload only generated files. Record the dataset tag, counts, and test document IDs; never use live files or accounts.
3. Confirm both test identities can access the intended records and that an unrelated test identity is denied before load testing.
4. Warm each endpoint with a small number of requests, then run the full matrix at 1, 10, and 50 VUs. Run every cell three times with the same duration and think time. Save each raw k6 JSON output separately.
5. Query CloudWatch Lambda metrics and duration logs for each exact run window. Remove tokens and all identifiers from published summaries.
6. Store the environment manifest, raw results, summaries, and bottleneck ranking in `docs/v6/results/before/`. Repeat this procedure after each performance change and store results under `after/`.

## Comparability and privacy

Use the same test build, environment, data, role tokens, region, Lambda settings, VUs, duration, think time, and warm-up for each Before/After comparison. Report all three repetitions and their median; do not select only the fastest run. Keep credentials in local environment variables or an approved secret store. Do not commit tokens, generated file contents, AWS credentials, personal data, raw access logs, or database exports.

## Current status

The measurement plan, k6 runner, and opt-in timing instrumentation are prepared. Enable `PERF_TIMING_LOGS=true` only on the isolated dev/staging benchmark function; it defaults to off. No Before numbers are claimed: the `k6` executable is not installed, and this workspace has no documented isolated benchmark URL, test identities/tokens, synthetic seed dataset, or saved measurements. AWS CLI is installed, but caller identity was not checked. The seed-and-upload utility, isolated environment, execution, CloudWatch evidence, and second-person repeatability check remain required before this baseline can be accepted.

# V6 performance runner

`v6.js` measures one authenticated API path per invocation. Run only against an isolated `dev` or `staging` deployment with synthetic data. The script refuses a `production` target and never prints the bearer token.

## Prerequisites

- k6 installed locally.
- A dev/staging Lambda Function URL or API base URL, without a trailing slash.
- Set the Lambda environment parameter `PerformanceTimingLogs=true` for the benchmark, then turn it off after measurement. This emits sanitized JSON timings and adds a small amount of log ingestion.
- A test-only Cognito access token for the role under test.
- Synthetic document IDs for the 100 KB, 1 MB, and 5 MB files. Use IDs owned/assigned to the test faculty user so both role paths are valid.
- Seeded 1,000- and 5,000-document datasets for inbox runs.

## Inputs

| Variable | Required | Description |
|---|---:|---|
| `PERF_ENVIRONMENT` | Yes | `dev` or `staging`; production is rejected. |
| `BASE_URL` | Yes | API root, for example `https://<function-id>.lambda-url.<region>.on.aws/api`. |
| `PERF_SCENARIO` | Yes | `inbox`, `preview-file`, or `download-file`. |
| `PERF_ROLE` | Yes | `document_officer` or `faculty_staff`. |
| `DOCUMENT_OFFICER_TOKEN` / `FACULTY_STAFF_TOKEN` | Yes | Short-lived test-only Cognito access token for the selected role. |
| `PERF_DOCUMENTS` | Inbox only | `1000` or `5000`; recorded as a result tag. |
| `PERF_FILE_SIZE` | File path only | `100kb`, `1mb`, or `5mb`. |
| `PERF_DOC_ID_100KB`, `PERF_DOC_ID_1MB`, `PERF_DOC_ID_5MB` | File path only | Synthetic document IDs returned by the seed utility. |
| `PERF_VUS` | Yes | 1, 10, or 50 concurrent virtual users. |
| `PERF_DURATION` | Yes | Duration for one repetition, such as `3m`. |
| `PERF_THINK_TIME_SECONDS` | No | Pause between requests per VU; defaults to 1 second. |

## Example (PowerShell)

Set these variables in a test shell or secret manager. Do not place access tokens in this file or shell history.

```powershell
$env:PERF_ENVIRONMENT = "staging"
$env:BASE_URL = "https://<function-id>.lambda-url.<region>.on.aws/api"
$env:PERF_SCENARIO = "preview-file"
$env:PERF_ROLE = "faculty_staff"
$env:PERF_VUS = "10"
$env:PERF_DURATION = "3m"
$env:PERF_FILE_SIZE = "1mb"
$env:PERF_DOC_ID_1MB = "<synthetic-document-id>"
$env:FACULTY_STAFF_TOKEN = "<short-lived-test-token>"
k6 run --summary-export docs/v6/results/before/preview-faculty-1mb-10vus-run1-summary.json --out json=docs/v6/results/before/preview-faculty-1mb-10vus-run1.json perf/v6.js
```

Repeat each matrix cell three times, changing the output name to `run2` and `run3`. Set role, scenario, VUs, dataset/file size, token, and ID per matrix row. Keep the raw JSON and summarize p50/p95, error rate, and bytes in the results report. CloudWatch Lambda metrics and sanitized server timing summaries must be collected for the same UTC window.

The API response body is consumed during file tests because the existing stream endpoints return file bytes through Lambda. Do not run 50 VUs against a shared or production account.

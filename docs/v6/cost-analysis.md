# V6 Cost Analysis and Reduction Options

- Status: illustrative estimate; verify in AWS Pricing Calculator and against the target account bill before submission.
- Date: 2026-11-30
- Region assumption: `us-east-1` for public example rates only. Academy discounts, free-tier eligibility, taxes, data transfer, and account-specific contracts are excluded.

## Scope and assumptions

The repository provisions Lambda and optionally an S3 document bucket. Amplify, Cognito, the VPC/network, and RDS MySQL are external or configured separately. No account bill or deployed configuration was available, so the dollar amounts below are a transparent example model, **not actual DocuFlow billing**.

### Workload and price inputs

| Input | 1× normal branch month | 10× month |
|---|---:|---:|
| RDS model | One Single-AZ `db.t3.micro`, 730 hours, 20 GiB gp2 | Same provisioned instance/storage (capacity may need scaling) |
| Lambda | 100,000 calls × 250 ms × 512 MB | 1,000,000 calls at same duration/memory |
| S3 | 20 GB Standard, 10,000 PUT, 100,000 GET | 200 GB Standard, 100,000 PUT, 1,000,000 GET |
| NAT | One gateway × 730 hours; 5 GB processed | Same gateway-hours; 50 GB processed |
| Secrets Manager (future state) | One secret, 10,000 reads | One secret, 100,000 reads |
| Cognito | 50 monthly active users | 500 monthly active users |
| Amplify | 30 build minutes, 10 GB served | 300 build minutes, 100 GB served |
| CloudWatch Logs | 1 GB ingested | 10 GB ingested |

Public rate inputs used for arithmetic: NAT `$0.045/hour` and `$0.045/GB`; Lambda `$0.20/million requests` plus `$0.0000166667/GB-second`; S3 Standard `$0.023/GB-month`, PUT `$0.005/1,000`, GET `$0.0004/1,000`; Secrets Manager `$0.40/secret-month` + `$0.05/10,000 API calls`; Amplify `$0.01/build-minute` and `$0.15/GB served` after included free use; CloudWatch application logs `$0.50/GB`; Cognito Essentials assumes up to 10,000 MAU free. These are example US rates and are subject to region, account age, product tier and free-tier terms. For RDS, `$0.017/hour` is a planning input for `db.t3.micro`, not a confirmed current quote; gp2 storage uses `$0.115/GiB-month`. Replace both using the region/account selection in [AWS Pricing Calculator](https://calculator.aws/).

## Monthly cost drivers

| Service | 1× estimate / month | 10× estimate / month | Calculation / status |
|---|---:|---:|---|
| Amazon RDS for MySQL | $14.71 | $14.71 | `730 × $0.017 + 20 GiB × $0.115`; external existing DB. 10× assumes same capacity and is not a sizing recommendation. |
| NAT Gateway | $33.08 | $35.10 | `730 × $0.045 + 5/50 GB × $0.045`; assumes one NAT and the example rate. |
| AWS Lambda | $0.23 | $2.28 | `0.5 GB × 0.25s × calls × $0.0000166667 + request fee`; gross list price, before free tier. |
| Amazon S3 | $0.55 | $5.50 | Standard storage + modeled PUT/GETs; internet data transfer and retrieval fees excluded. |
| AWS Secrets Manager | $0.45 | $0.90 | One secret + 10k/100k calls; **not currently provisioned/wired by CloudFormation**, shown as target-state cost. |
| Amazon Cognito | $0.00 | $0.00 | Assumes Essentials tier and ≤10,000 MAUs free; no SMS/MFA/advanced-security charges. |
| AWS Amplify | $0.00 | $12.75 | Assumes 1,000 build-minute and 15 GB served allowances; 10×: `(100−15) GB × $0.15`. |
| CloudWatch Logs | $0.50 | $5.00 | Gross app-log ingestion price at 1/10 GB × $0.50; excludes retention/query charges and free allowances. |
| **Illustrative total** | **$49.52** | **$76.24** | Includes future Secrets Manager. Current-model total excluding that unconfigured service: **$49.07** at 1×, **$75.34** at 10×. |

All totals exclude taxes, backups above allowance, RDS CPU credits, IPv4 charges, S3 internet egress (potentially material for file-heavy usage), transfer across AZs/regions, CloudWatch storage/queries, Cognito add-ons, and account-specific credits. The template does not state the actual RDS size or network resources, so the ranking below is only for this example.

**Top three drivers in this model:** at 1×, NAT ($33.08), RDS ($14.71), then S3 ($0.55; CloudWatch is $0.50). At 10×, NAT ($35.10), RDS ($14.71), then Amplify delivery ($12.75). A larger RDS class, Multi-AZ, or S3 internet egress could change the ranking substantially.

## Scenarios

The model uses the workload table above. Its 10× case scales API calls, stored files, object operations, processed NAT bytes, MAUs, served frontend bytes and log ingestion by 10; it holds RDS provisioned capacity and build minutes fixed to make the cost response visible. Recalculate a higher RDS class and capacity after performance testing. This is a scenario comparison, not a measured forecast.

## Selected cost action: issue #91 direct S3 pre-signed file URLs

The existing #91 implementation authorizes in the API and then lets the browser transfer file bytes directly to S3 using short-lived pre-signed URLs (300 seconds for authenticated requests; share-link URLs are 120 seconds). This reduces Lambda time spent streaming file bodies and avoids the Lambda response-size ceiling. It can reduce Lambda GB-seconds and NAT processed data where the previous Lambda-to-S3-to-browser path sent file bytes through the function. It does not remove S3 storage/request charges or internet data transfer charges, and savings depend on which path was used and the VPC route.

Formula for the Lambda component of savings:

`monthly file opens × (old billed GB-seconds per open − new billed GB-seconds per open) × regional Lambda GB-second rate`

Illustrative NAT processing comparison (not an observed account saving): assume one NAT Gateway, 100,000 file opens/month at an average 1 MB each, and another 5 GB/month of unrelated egress. If the old Lambda stream path routed the object reads through NAT, file traffic adds 100 GB processed; the new browser-to-S3 path bypasses that NAT traffic. At the example `$0.045/GB` rate:

| Traffic case | Before: Lambda stream via NAT | After: pre-signed browser → S3 | Modeled NAT processing reduction |
|---|---:|---:|---:|
| 1× | 105 GB; `$32.85 + (105 × $0.045) = $37.58` | 5 GB; `$32.85 + (5 × $0.045) = $33.08` | 100 GB × $0.045 = **$4.50/month** |
| 10× | 1,050 GB; `$32.85 + (1,050 × $0.045) = $80.10` | 50 GB; `$32.85 + (50 × $0.045) = $35.10` | 1,000 GB × $0.045 = **$45.00/month** |

This assumes the old S3 GET path actually used NAT and the new direct browser path does not. The template does not define routes, so this estimate is conditional; S3 internet data transfer still applies and is excluded. Lambda duration savings are not priced because no #89 Before/After timings exist.

**Measured savings: not available yet.** The `docs/v6/performance-plan.md` records the Before/After matrix; raw Before results, performance timings, CloudWatch windows, and the post-change run are not present. Do not claim a dollar reduction until both runs use the same environment and file sizes. The S3 Gateway VPC Endpoint is a follow-up candidate if Lambda uses NAT to reach same-region S3: the gateway endpoint has no hourly or data-processing fee, but route tables and bucket region must be verified before enabling it. It saves only applicable NAT traffic and does not remove transfer/storage charges.

## Trade-offs

| Option | Cost effect | Security | Availability | Performance |
|---|---|---|---|---|
| Pre-signed S3 URL for file bytes (implemented in #91 working changes) | Reduces Lambda duration; may reduce NAT processing when prior data path used NAT | Authorization stays in API; URL is a bearer credential during its short TTL | S3 transfer no longer depends on Lambda response streaming; still depends on S3 and correct CORS | Large files avoid Lambda buffering/streaming bottleneck and response limit |
| S3 Gateway VPC Endpoint | No endpoint hourly fee; can avoid NAT processing for same-region S3 routes | Keeps S3 traffic on AWS network; bucket policy can restrict via endpoint | Adds route dependency; endpoint is regional and must cover required route tables | Can reduce extra NAT hop |
| Reduce NAT or replace with endpoints | Removes/lowers fixed NAT charge but needs all egress dependencies mapped | Can reduce public egress exposure; endpoints need least-privilege policies | Removing NAT breaks external Cognito/TU calls unless private connectivity or another egress path exists | May reduce latency to AWS services, not necessarily external services |
| S3 lifecycle for old documents | Lower storage class cost over time | Retention and legal hold rules must be preserved | Archive restore takes longer and may incur retrieval cost | Slower retrieval for archived objects |
| Reduce log retention / performance log volume | Lower log ingestion/storage cost | Keep required audit events and retention intact | Less diagnostic history | No request path impact; fewer timing details available later |

## Next evidence to complete

1. Export a Pricing Calculator estimate for current resources and 10× workload with saved assumptions.
2. Capture sanitized Cost Explorer or billing line items for RDS, NAT, S3, Lambda, CloudWatch, Cognito and Amplify where available.
3. Run the #89 baseline and post-#91 matrix; calculate per-file-open Lambda GB-seconds and network bytes.
4. Confirm route tables and S3 bucket region before measuring an optional S3 Gateway Endpoint.
5. Review lifecycle/retention and any endpoint changes with the team before applying to a shared environment.

## Sources

- [AWS VPC pricing](https://aws.amazon.com/vpc/pricing/) and [NAT Gateway pricing details](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html)
- [S3 Gateway Endpoint pricing and route behavior](https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html)
- [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/)
- [Amazon S3 pricing](https://aws.amazon.com/s3/pricing/)
- [Amazon RDS for MySQL pricing](https://aws.amazon.com/rds/mysql/pricing/)
- [AWS Secrets Manager pricing](https://aws.amazon.com/secrets-manager/pricing/), [Amazon Cognito pricing](https://aws.amazon.com/cognito/pricing/), [AWS Amplify pricing](https://aws.amazon.com/amplify/pricing/), [Amazon CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)
- [AWS Pricing Calculator](https://calculator.aws/)

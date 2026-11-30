# Final Report Contribution — Pathanan Bantad

Draft material for the shared V7 final report (#86), based on the current repository state as of 2026-12-01. This is a contribution section, not a claim that deployment or performance acceptance has passed.

## Architecture and delivery

The project serves the static frontend through AWS Amplify. The frontend authenticates with Amazon Cognito and sends an access token to a Lambda Function URL. The Node.js Lambda runs in supplied VPC subnets, validates identity and role/document permissions, then reads or updates workflow metadata in an externally managed RDS MySQL database. Document objects live in a private S3 bucket. Authorized users receive short-lived pre-signed URLs so file bytes can move directly between the browser and S3. Share links are read-only, scoped to one document, revocable, expiring bearer tokens; their raw value must not be persisted.

Infrastructure automation is represented by CloudFormation templates and `scripts/deploy-aws.js`; the GitHub Actions workflow separates CI from deployment. Deployments require explicit account/region checks and externally configured networking, database, Cognito and bucket values. The current template does not create RDS, Cognito or Amplify. It also does not provision Secrets Manager or NAT/VPC endpoints; credentials are currently passed to Lambda as runtime parameters. See [V7 architecture](architecture-v7.md) and [ADR-072](adr/ADR-072-share-link-token.md).

## Performance and cost

The V6 benchmark plan defines the Inbox and file-open critical paths, synthetic 1,000/5,000 document datasets, 100 KB/1 MB/5 MB files, roles, 1/10/50 virtual users and three repetitions. Opt-in server timing records only route/status and numeric auth, DB, S3 and total durations. The k6 runner and timing instrumentation exist in the working tree. No baseline or after numbers are available yet because an isolated deployment, synthetic seeded data, short-lived test tokens, k6 execution and CloudWatch windows have not been recorded. See [performance plan](../v6/performance-plan.md).

The main modeled cost action is direct S3 file delivery using pre-signed URLs (#91), which is expected to reduce Lambda compute time for large files and can avoid NAT processing where the old path routed those bytes through NAT. Dollar savings are not yet measured. The RDS size, NAT topology, S3 volume and billing data are external inputs, so the accompanying cost model is conditional and must be recalculated in AWS Pricing Calculator. See [cost analysis](../v6/cost-analysis.md).

## Automatic document type suggestions: Rule-based vs. AWS Comprehend

The registration form currently suggests a document type from Thai subject keywords using the browser-side [registration rules](../../frontend/js/document-type-suggestion-config.js). This is deterministic, can be updated without model training, and adds no AWS inference charge. Its accuracy has not yet been measured; report it as the number of correct predictions divided by the number of labeled test titles after the planned evaluation.

Amazon Comprehend Custom Classification is not a directly comparable option for this Thai-language workflow: AWS lists German, English, Spanish, French, Italian, and Portuguese for plain-text custom classification, but not Thai. Therefore, a Thai accuracy result for Comprehend is not available and should not be inferred from its supported-language models.

| Approach | Accuracy for Thai registration titles | Cost |
| --- | --- | --- |
| Rule-based keyword suggestions | To be measured against the labeled Thai test set. Rules are transparent and predictable, but do not understand context beyond configured keywords. | No additional AWS training or per-request inference charge; classification runs in the browser. |
| Amazon Comprehend Custom Classification | Not applicable to Thai titles based on AWS's currently listed custom-classification languages. A valid comparison would require Thai support or a separately validated translation/classification pipeline. | For supported languages, AWS lists asynchronous inference at $0.0005 per 100-character unit (minimum 300 characters per request), model training at $3/hour, and model management at $0.50/month. Custom Classification is not included in the listed free tier. Rates vary by region; verify with AWS Pricing Calculator before estimating a deployment. |

Sources checked 2026-12-01: [AWS Comprehend supported languages](https://docs.aws.amazon.com/comprehend/latest/dg/supported-languages.html) and [AWS Comprehend pricing](https://aws.amazon.com/comprehend/pricing/). These are a capability and cost comparison, not measured accuracy or savings; add the Rule-based test result after the planned evaluation.

## Decisions and scope

- Official correspondence goes through branch-head direction; ordinary documents remain on the existing clerk assignment flow. The workflow uses a separate review state and preserves the four primary document states. See [ADR-071](adr/ADR-071-branch-head-review.md).
- Guest listing is superseded by per-document share links with hashed random tokens, expiration, revocation, read-only access and audit. See [ADR-072](adr/ADR-072-share-link-token.md).
- The editable architecture source distinguishes deployed infrastructure from planned Secrets Manager integration. Before final submission, the team should verify deployed resources and review the two ADRs with the named stakeholders.

## Scope exclusions

- **Outbound document forms:** excluded to keep delivery focused on receiving, tracking, assigning and completing incoming documents, the workflow supported by the current data model and agreed core scope. Adding outbound templates and approvals would require a separate form schema and approval lifecycle that the project did not validate with users in this iteration.
- **Separate notification feature:** excluded to avoid adding a second delivery channel and its infrastructure, credentials, delivery/privacy behavior and failure handling. Users can monitor assigned and review work in the authenticated inbox; the current scope does not claim email, SMS or push notification delivery. Confirm this rationale with the team before presenting it as a jointly approved decision.

## Evidence checklist for report owner

- Attach a CloudFormation stack screenshot and a successful deployment run only after a verified deployment in the intended account.
- Add the sanitized #89 Before/After result table, raw k6 summaries and matching CloudWatch windows after running the complete matrix.
- Replace the conditional cost ranking with actual calculator assumptions and, if enabled, sanitized Cost Explorer evidence.
- Record team/user review of ADRs, architecture diagram and report content; do not mark those acceptance items complete from this draft alone.

# DocuFlow V7 Architecture

Diagram: [PNG export](architecture-v7.png) · editable [draw.io source](architecture-v7.drawio) · [SVG source/export](architecture-v7.svg)

The diagram follows the checked-in CloudFormation template and backend/API specifications. The V5 template deploys Amplify separately, a public Lambda Function URL, a Lambda function in supplied private subnets, an existing or optionally created S3 document bucket, and an existing Cognito User Pool. Lambda connects to the externally managed RDS MySQL instance. Cognito access tokens are validated by the backend. The Lambda application contains the Share Link and Branch Head Review routes; share-link tokens are stored as hashes, and authorized users receive short-lived S3 pre-signed URLs. GitHub Actions runs CI on pushes/PRs and has a manual environment-scoped CloudFormation/Lambda deployment workflow.

**Deployment gap:** the backend can read a database secret when `DB_SECRET_ARN` is configured, but the current CloudFormation template does not provision or wire that integration. It also does not provision NAT Gateway or VPC endpoints. Database/session/TU secrets are otherwise configured as Lambda environment parameters; the Lambda needs an egress path for Cognito/TU APIs. The diagram marks Secrets Manager as an unconfigured capability, not a deployed resource. It marks network egress as externally supplied; do not present NAT/endpoint topology as deployed without verification.

```mermaid
flowchart LR
  User[User browser]
  Amplify[AWS Amplify\nStatic frontend]
  Cognito[Amazon Cognito\nUser Pool / access token]
  URL[Lambda Function URL\nPublic HTTPS endpoint]
  Lambda[AWS Lambda\nNode.js API in VPC\nShare Link + Branch Head Review]
  RDS[(Amazon RDS\nMySQL, external instance)]
  S3[(Amazon S3\nPrivate document bucket)]
  Secrets[Secrets Manager\nBackend capability only; not wired by template]
  NAT[NAT / VPC egress\nNetwork dependency, externally managed]
  Pipeline[GitHub Actions\nCI + manual deploy\nCloudFormation + Lambda package]
  Cfn[AWS CloudFormation\nLambda / IAM / Function URL\nOptional new S3 bucket]

  User -->|HTTPS| Amplify
  Amplify -->|Sign in| Cognito
  Cognito -->|Access token| Amplify
  Amplify -->|Bearer API request| URL
  URL --> Lambda
  Lambda -->|Validate token / user lookup| Cognito
  Lambda -->|Metadata, workflow, audit| RDS
  Lambda -->|Authorize then presign| S3
  Amplify -->|Upload/download via short-lived pre-signed URL| S3
  Lambda -.->|Future managed secret retrieval| Secrets
  Lambda -->|Outbound API calls| NAT
  Pipeline -->|Validate / package / deploy| Cfn
  Cfn -->|Provision / update| Lambda
  Cfn -.->|Optional bucket mode| S3
```

## Data and security boundaries

- Browser traffic uses HTTPS. Function URL has public transport access; application authorization is enforced in Lambda using Cognito JWT and document/role checks.
- File bytes transfer directly between browser and private S3 with short-lived pre-signed URLs after the backend checks authorization. Share-link access is read-only and limited to one document.
- RDS remains an existing external resource. CloudFormation accepts its connection settings but does not create the database.
- Lambda subnets, security groups, and egress are supplied by the deployment environment. Exact account, region, routes, and deployed resources require read-only AWS verification before claiming live parity.

# V6 AWS Cost Analysis — GitHub Issue #92

## สถานะและหลักฐาน

เอกสารนี้แยก **Actual** (ค่าใช้จ่ายที่ปรากฏใน Cost Explorer), **Verified** (configuration/usage ที่สังเกตได้ใน snapshot), **Estimated** (แบบจำลองจากสมมติฐาน) และ **Unknown/Pending** (ยังไม่มีข้อมูลหรือราคาเพียงพอ) ค่า Estimated ไม่ใช่ใบแจ้งหนี้และห้ามนำไปกล่าวอ้างเป็น savings จริง

- **Current environment:** ap-southeast-2, Account 735188459911. Snapshot ที่มีอยู่ระบุว่าตรวจจาก AWS Console/CloudWatch เมื่อ 2 ธ.ค. 2026
- **Historical environment:** us-east-1, Account เดิม, Cost Explorer 1–30 พ.ย. 2026
- **ข้อจำกัดการตรวจรอบนี้:** AWS credentials ไม่พร้อมใช้งาน จึงดึง Cost Explorer และ CloudWatch metrics สดไม่ได้; ยังไม่มี dated AWS Pricing Calculator estimate หรือ regional Price List quote ที่บันทึกเป็นหลักฐาน
- IaC ยืนยันสิ่งที่กำหนดให้ deploy ไม่ใช่สถานะของ AWS resource ที่กำลังทำงาน
- **Issue status:** ยังไม่ complete — ไม่มี cost reduction ที่ implement สำหรับ Issue #92 พร้อมผลวัด Before/After

## Executive Summary

| ข้อสรุป | สถานะ / หลักฐาน |
|---|---|
| Current monthly actual costs | Pending — ยังไม่มี Cost Explorer export สำหรับ current account/region |
| Current Top 3 services | Pending — ห้ามจัดอันดับจากราคา placeholder หรือข้อมูล historical |
| Historical Top 3 | RDS $23.88, EC2-Other $5.68, EC2-Instances $2.74 (us-east-1, พ.ย. 2026) |
| Lambda network path | Snapshot ระบุ Lambda อยู่นอก VPC; ไม่พบ NAT Gateway ใน VPC ที่ตรวจสอบ จึงยังไม่มีหลักฐานรองรับ NAT removal เป็น savings |
| Cost reduction recommendation | ยังไม่มีตัวเลือกที่ข้อมูลปัจจุบันรองรับให้เปลี่ยนโดยไม่เสี่ยงข้อกำหนด/ระบบ ควรเก็บ baseline และยืนยันเงื่อนไขก่อน |
| Issue #92 implementation | **ไม่มีรายการที่ยืนยันได้**; existing work และ proposals ไม่ถือเป็น implementation ของ Issue นี้ |
| Savings claimed | ไม่มี — ไม่มีการเปลี่ยนที่ผูกกับ Issue #92 และไม่มีผลวัด Before/After |

## Current Environment — Configuration Snapshot

ข้อมูลในตารางเป็น snapshot ที่เอกสารเดิมบันทึกจาก AWS Console/CloudWatch เมื่อ 2 ธ.ค. 2026 ไม่ใช่การตรวจสดในรอบนี้

| Service | Configuration / usage ที่มีหลักฐาน | ข้อจำกัด |
|---|---|---|
| RDS | docuflow-dev-db, MySQL 8.4.13, db.t4g.micro, GP3 20 GiB, 3000 IOPS, 125 MiB/s, Single-AZ ap-southeast-2c, backup retention 1 วัน, encryption on, deletion protection on, PubliclyAccessible true, snapshot status Stopped | Running hours และ billed storage/backup usage ต่อเดือนยังไม่มี |
| Lambda | docuflow-dev-api, nodejs22.x, 512 MB, timeout 30 s, อยู่นอก VPC; วันที่ 2 ธ.ค.: 415 invocations, avg duration 318 ms, max 4,132 ms, 0 errors | วันเดียวไม่ใช่ monthly baseline |
| S3 | artifacts bucket: 2 objects ประมาณ 19.7 MB; docs bucket: 0 objects; versioning, SSE-S3 และ Block Public Access เปิด; ไม่มี Lifecycle Rules | อายุ object, noncurrent versions, requests และ data transfer ไม่มี |
| NAT Gateway | ไม่พบใน VPC ที่ตรวจสอบใน ap-southeast-2 | ไม่ใช่การยืนยัน inventory ของทุก VPC/ทุก Region/ค่า EC2-Other ทั้งบัญชี |
| Secrets Manager | ยังไม่มีจำนวน Secret หรือ billing line item ที่ยืนยันได้; snapshot ระบุว่า Lambda มี secret values ใน environment variables | ห้ามสรุปว่าไม่มี Secrets Manager resource จากการไม่พบข้อมูลในเอกสาร |
| Cognito | User Pool ap-southeast-2_Lw3moJgVc และ App Client มีใน snapshot | MAU, SMS/MFA, advanced security และ billed usage ไม่ทราบ |
| Amplify | app docuflow-dev, branch main, Basic plan; snapshot รายงาน build time 3 วินาที | build minutes, data served, storage, จำนวน build และค่าบริการรายเดือนยังไม่ทราบ |
| CloudWatch | /aws/lambda/docuflow-dev-api, retention 7 วัน; snapshot ระบุไม่พบ alarms และ Step Functions logging disabled | ingestion bytes, stored bytes, Logs Insights scans และ billing ยังไม่ทราบ |

## Monthly Cost Breakdown — Actual and 1× / 10× Model

### Meaning of the columns

- **Actual Before/After** คือยอดที่ต้องยืนยันจาก Cost Explorer สำหรับช่วง billing เดียวกัน; ปัจจุบันไม่มีข้อมูล
- **1×** คือ scenario ประมาณการจากหลักฐาน/สมมติฐานในเอกสาร ไม่ใช่ measured month.
- **10×** เพิ่มเฉพาะ input ที่สมมติให้เติบโตตาม workload; fixed capacity/cost คงเดิมจนกว่าจะมีหลักฐานว่าต้อง scale
- Rates ใช้ตัวแปรราคา ap-southeast-2 ที่ยัง Pending. จึงรายงาน usage units และสูตรแทนการแต่งยอดเงิน

| Service | Actual Before → After | 1× monthly model (Estimated) | 10× monthly model (Estimated) |
|---|---|---|---|
| **Lambda** | Pending → Pending; ไม่มี Issue #92 implementation | N = 12,450 invocations; 1,979.55 GB-s. Cost = max(0, 1,979.55 − remaining free-tier GB-s) × regional GB-s rate + max(0, N − remaining free requests) × request rate | N = 124,500; 19,795.5 GB-s. ใช้สูตรเดียวกันโดยแทน N และ GB-s ด้วยค่าของ 10× |
| **RDS** | Pending → Pending; Auto-stop มีอยู่ก่อน Issue #92 จึงไม่ใช่ Before/After ของ Issue นี้ | 160 running hours (สมมติ 8 h/day × 20 workdays) + 20 GiB GP3. Cost = 160 × db.t4g.micro hourly rate + 20 × GP3 rate + billed backup/extra IOPS/throughput/CPU credits | คง 160 h และ 20 GiB ตาม capacity assumption; cost ใช้สูตรเดียวกับ 1×. ไม่ได้สมมติว่า RDS รองรับ 10× โดยไม่ต้อง scale |
| **S3** | Pending → Pending; ไม่มี Lifecycle change | 19.7 MB snapshot; ใช้ 20 MB ≈ 0.020 GB เป็น model input. Cost = GB-month by storage class × regional rate + requests + retrieval/transfer + versioned-object storage | สมมติ object data โต 10× เป็น 200 MB ≈ 0.200 GB; requests 10× เฉพาะเมื่อ workload โตตามสัดส่วน. Cost ใช้สูตรเดียวกับ 1× |
| **NAT Gateway** | Pending account-wide → Pending account-wide; ไม่พบ NAT ใน VPC ที่ตรวจสอบ | สำหรับ VPC ที่ตรวจ snapshot: ไม่มี NAT resource ที่พบ. ถ้ามี resource ใน account: hours × hourly rate + processed GB × processing rate + transfer | คง 0 เฉพาะกรณี topology เดิมและ VPC เดิม; ถ้ามี NAT เพิ่ม/อยู่นอก VPC ที่ตรวจ ต้องใช้ inventory และ billing จริง. ค่า processing ส่วนผันแปรต้องใช้ traffic จริง |
| **Secrets Manager** | Pending → Pending; ยังไม่มีจำนวน Secret/line item ที่ยืนยัน | Unknown. Cost = จำนวน secrets × regional secret-month rate + API calls × request rate | Unknown. จำนวน Secret เป็น fixed input จนกว่าจะมีเหตุให้สร้างเพิ่ม; API calls อาจ scale แต่ไม่มี baseline |
| **Cognito** | Pending → Pending; MAU unknown | Unknown. Cost = billable MAU × regional tier rate + SMS/MFA/advanced-security charges (ถ้ามี) | Sensitivity model: หาก MAU โต 10× ให้แทน MAU ด้วย 10 × MAU₁; MAU₁ และองค์ประกอบบิลยัง unknown |
| **Amplify** | Pending → Pending; มีเพียง build duration snapshot 3 วินาที | Unknown. Cost = build minutes × regional build rate + served GB × transfer rate + storage/other billed units | Build minutes ไม่ได้สมมติว่าโตตาม request count. Sensitivity: ถ้า build/data served โต 10× ให้ใช้ 10 × usage input; baseline ไม่มี |
| **CloudWatch Logs** | Pending → Pending; retention 7 วัน, ไม่มี before/after change | 0.1 GB/month เป็น illustrative-only ingestion input, ไม่ได้ derived จาก invocations. ภายใต้ ingestion สม่ำเสมอ 30 วันและ retention 7 วัน: average retained ≈ 0.0233 GB-month. Cost = ingest GB × regional ingest rate + stored GB-month × storage rate + scanned GB × query rate | 1 GB/month เป็น illustrative-only input, ไม่ได้ derived จาก invocations. สมมติฐานเดียวกัน: average retained ≈ 0.233 GB-month. ต้องวัด ingestion/storage จริงจาก CloudWatch |

**RDS runtime assumption:** ทั้ง 1× และ 10× ระบุชัดว่า **Estimated Dev workload scenario — not measured runtime data**. 160 ชั่วโมงคำนวณจาก 8 ชั่วโมงต่อวัน × 20 วันทำงาน; เป็นเพียงสมมติฐาน runtime ไม่ใช่ billing evidence และไม่ใช่ savings จาก Auto-stop

**Lambda calculation check:** 512 MB = 0.5 GB; 318 ms = 0.318 s. ดังนั้น 0.5 × 0.318 × 12,450 = 1,979.55 GB-s และ 0.5 × 0.318 × 124,500 = 19,795.5 GB-s. Avg duration จากวันที่ 2 ธ.ค. ถูกสมมติให้คงที่ในทั้งเดือน/10× scenario; ต้องวัดหลายวันเพื่อแทนสมมติฐานนี้

ตัวคูณ duration ในแบบจำลองใช้ Average Duration เป็น proxy ของ billed duration; ค่า GB-s จริงต้องคำนวณจาก Billed Duration หรือข้อมูล billing ที่วัดได้ รวมการปัดเศษราย invocation ตามวิธีคิดค่าบริการของ Lambda

**CloudWatch assumption:** 1 GB/month ที่ 10× เป็นตัวอย่างเท่านั้น ไม่ใช่การคูณ Lambda invocation และไม่ใช่ observed ingestion. ค่าเก็บเฉลี่ยเป็น derived scenario เท่านั้น; actual log ingestion และ stored bytes ต้องวัดใน CloudWatch

### Pricing Verification — ap-southeast-2

ยังไม่มี AWS Pricing Calculator export หรือ regional quote ที่บันทึกลงหลักฐาน ราคาในหน้า AWS แบบ static ที่ตรวจได้บางรายการระบุว่าเปลี่ยนตาม Region หรือแสดงตัวอย่างของ Region อื่น จึงไม่นำมาใส่เป็นราคา Sydney. ช่องราคาต่อไปนี้คงเป็น **Pending** จนกว่าจะเก็บ quote ที่ระบุ ap-southeast-2 และวันที่ดึงข้อมูล

| Service | ราคา/inputs ที่ต้องยืนยันใน Pricing Calculator หรือ Cost Explorer |
|---|---|
| Lambda | ราคา GB-second และ request ตาม architecture/runtime; account Free Tier/credits |
| RDS | db.t4g.micro running hour, GP3 GiB-month/IOPS/throughput, backup, CPU credit |
| S3 | storage class GB-month, request, retrieval, transfer, versioned objects |
| NAT Gateway | gateway hour, processed GB, data transfer; ตรวจ resource inventory ก่อน |
| Secrets Manager | secret-month, API requests, replication/rotation ที่ใช้ |
| Cognito | MAU pricing tier และ SMS/MFA/advanced-security usage |
| Amplify | build minute, data served/transfer, storage และ plan allowance |
| CloudWatch | log ingestion, log storage, Logs Insights scanned data และ account free allowance |

Official pricing references: [AWS Pricing Calculator](https://calculator.aws/), [Lambda](https://aws.amazon.com/lambda/pricing/), [RDS MySQL](https://aws.amazon.com/rds/mysql/pricing/), [S3](https://aws.amazon.com/s3/pricing/), [NAT Gateway](https://aws.amazon.com/vpc/pricing/), [VPC endpoint pricing](https://aws.amazon.com/privatelink/pricing/), [S3 Gateway Endpoint behavior](https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html), [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/), [Cognito](https://aws.amazon.com/cognito/pricing/), [Amplify](https://aws.amazon.com/amplify/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/). Calculator evidence must include selected ap-southeast-2, pricing date, usage assumptions and saved estimate/export.

### Reconciliation of previous illustrative totals (not current costs)

The earlier totals differed because the lower pair omitted the modeled Secrets Manager line. Under the previous illustrative assumptions of one Secret at $0.40/secret-month, 10,000 API reads at 1× and 100,000 reads at 10×, and $0.05 per 10,000 API calls, the complete-scope arithmetic is:

| Scenario | Previous subtotal excluding Secrets Manager | Secrets Manager assumption | Reconciled illustrative total |
|---|---:|---:|---:|
| 1× | $49.07 | (1 × $0.40) + (10,000 ÷ 10,000 × $0.05) = $0.45 | **$49.52** = $49.07 + $0.45 |
| 10× | $75.34 | (1 × $0.40) + (100,000 ÷ 10,000 × $0.05) = $0.90 | **$76.24** = $75.34 + $0.90 |

Keep only **$49.52 / $76.24** when referring to this previous all-service illustrative model; $49.07 / $75.34 are incomplete subtotals that omit Secrets Manager. These values use unverified legacy placeholder prices and usage assumptions (including an earlier RDS estimate); they are **not** ap-southeast-2 quotes, current monthly costs, or Actual savings. The current model above remains unpriced until regional rates and actual service usage are verified.

## Historical Environment — Separate from Current

Cost Explorer snapshot for **us-east-1, previous account, 1–30 Nov 2026, Net Unblended Cost**:

| Historical rank | AWS service | Historical amount | Evidence detail |
|---:|---|---:|---|
| 1 | RDS | $23.88 | MySQL 8.0 Extended Support $21.69 + db.t3.micro $1.84 + GP2 storage $0.35 |
| 2 | EC2-Other | $5.68 | NAT Gateway hours $4.95 + GP3 EBS $0.72 + about $0.01 other |
| 3 | EC2-Instances | $2.74 | t3.large $2.51 + t3.micro $0.23 |
| — | Total, 16 services | $33.05 | Historical account only |

This is the only evidenced AWS-service ranking. It must not be presented as the current account Top 3. Current ap-southeast-2 Top 3 remains **Pending Cost Explorer**. RDS Extended Support, instance usage and GP2 storage are **RDS cost components**, not separate AWS services; NAT $4.95 is a component of historical **EC2-Other**, not a separate service total.

Historical configuration was RDS cs361-docuflow-rds, MySQL 8.0.46, db.t3.micro, GP2 20 GiB and Single-AZ. It belongs to the previous account/environment and is not a current price baseline.

## Cost-Reduction Options and Before/After Evidence

No option below has an Issue #92 implementation with measured Before/After savings. Existing RDS Auto-stop, db.t4g.micro, GP3, disabled Extended Support and 7-day retention predate this Issue and are not counted as new reductions.

| Option | Current → proposed | Security / Availability / Performance | Measurement, rollback and current decision |
|---|---|---|---|
| **NAT Gateway → VPC Endpoint** | Lambda is outside VPC in the snapshot; no NAT was found in the reviewed VPC. No current NAT dependency/baseline established. S3 Gateway Endpoint has no hourly charge; Secrets Manager Interface Endpoint adds hourly and data processing charges. | **Security:** endpoint policy can restrict access. **Availability:** route/policy error can break service access. **Performance:** measure path latency and throughput. Endpoint does not reduce Secrets Manager service charges. | Baseline requires account/VPC/route inventory, NAT bytes/hours and Cost Explorer. After requires endpoint charges and same-workload service tests. Rollback removes endpoint routes/config and restores prior path. **Not applicable to observed Lambda path; no savings claim.** |
| **RDS instance size / Single-AZ vs Multi-AZ** | Snapshot: db.t4g.micro, Single-AZ, stopped. Do not count pre-existing Auto-stop. | **Security:** preserve encryption, TLS and access controls. **Availability:** Multi-AZ improves failover availability. **Performance:** smaller size can raise CPU/memory pressure and latency; Multi-AZ may affect writes/failover behavior. | Baseline CPU, connections, latency, errors, running hours and billing; test representative load/failover if changed; rollback to prior class/AZ deployment. **No resize target supported by metrics; Single-AZ already configured.** |
| **S3 Lifecycle** | Snapshot: 2 artifacts (~19.7 MB), docs bucket empty, versioning on, no rules. | **Security:** preserve encryption and access policy. **Availability:** archive requires restore and expiration can remove needed current/noncurrent documents. **Performance:** retrieval/restore can take longer. | Need object age, versions, access/retention rules, requests and class rates. Compare inventory and billing before/after. Rollback disables rule; already expired objects may not be recoverable. **Do not create a rule without retention/access evidence.** |
| **CloudWatch retention 7→3 days** | Snapshot: 7 days; proposed 3 days is not approved. No measured ingestion/stored bytes. | **Security:** shorter history reduces audit/incident evidence. **Availability:** troubleshooting evidence may no longer exist during incident response. **Performance:** application request path is not expected to change. Verify retention requirements first. | Measure IncomingBytes/stored bytes and account charges under stable workload; use regional storage rate. Restore 7 days to rollback, but expired logs cannot be recovered. **Not approved and no savings estimate supported.** |
| **Lambda memory tuning (optional)** | Snapshot: 512 MB. No 256/512/1024 benchmark results. | **Security:** keep IAM/config behavior constant. **Availability:** lower memory can increase timeout/error risk. **Performance:** lower memory can increase duration; higher memory may improve latency but increase per-ms rate. | Replay same workload at 256/512/1024; capture duration, errors, throttles, GB-s and cost. Roll back to 512 MB. **Optional; no measured winner.** |
| **Proposal only — Pre-signed URL before/after benchmark** | No benchmark results available; no prior work is credited as an Issue #92 implementation. | **Security:** URL is a bearer credential until expiry; maintain API authorization and short TTL. **Availability:** S3/Browser availability becomes critical. **Performance:** direct transfer may avoid Lambda bottlenecks but must be measured. | Compare same file sizes/workload, Lambda GB-s, S3 requests/transfer, latency and errors. Roll back to proxy transfer path. **Proposal only; no Issue #92 implementation or savings verified.** |

### Before/After Cost Summary

| Measure | Before actual | After actual | Model / evidence status |
|---|---:|---:|---|
| Current 8-service monthly cost | Pending | Not applicable | Cost Explorer export absent |
| Current Top 3 | Pending | Not applicable | Current account ranking unsupported |
| Any new Issue #92 reduction | No Issue-specific baseline recorded | No Issue-specific change or result | No actual savings measured |
| RDS Auto-stop | Pre-Issue #92 | Pre-Issue #92 | Existing executions show mechanism ran; do not count as this Issue's reduction |
| CloudWatch 7→3 days | 7-day setting in snapshot | Not changed | Proposed only; unapproved and usage/pricing evidence missing |
| NAT → endpoint | No NAT found in reviewed VPC | Not changed | No observed NAT baseline or Lambda VPC dependency |

### Recommendation

**Do not implement a cost change yet.** The Issue names NAT Gateway as the primary candidate, but the latest available snapshot has Lambda outside VPC and no NAT in the VPC reviewed. RDS is already Single-AZ and db.t4g.micro; RDS Auto-stop predates this Issue. S3 lifecycle and CloudWatch retention lack object/log usage and retention-policy evidence. No measured comparison currently supports an implementation without risking availability, data retention, troubleshooting or security requirements.

First collect the missing regional billing/usage evidence below, then choose a candidate and record same-period Before/After Cost Explorer and operational test results. Keep CloudWatch retention at 7 days unless a shorter period is explicitly approved.

## Evidence Required to Complete Issue #92

| Evidence | Source / method | Why required |
|---|---|---|
| Current service costs and Top 3 | Cost Explorer export for account 735188459911, ap-southeast-2, complete billing period, grouped by Service and Usage Type | Actual monthly breakdown and supported ranking |
| Regional prices | AWS Pricing Calculator export with ap-southeast-2, usage inputs, date and service configuration | Reproducible model when billing is unavailable |
| Lambda baseline | CloudWatch invocations/duration/errors over representative full month; architecture and memory | Replace one-day extrapolation |
| RDS billing/runtime | Cost Explorer plus Start/Stop history; storage, backup and IOPS charges | Distinguish running-hour savings from persistent storage |
| NAT/endpoint | VPC inventory across relevant region/account, route tables, endpoint policy, bytes processed and NAT billing | Prove dependency and calculate net endpoint change |
| S3 | Bucket inventory/S3 Inventory including object age, class, current/noncurrent versions, requests and retrieval | Evaluate eligible objects and lifecycle cost |
| Secrets Manager | Resource count and Cost Explorer usage types; do not include secret values | Estimate secret-month and API charges |
| Cognito | Monthly MAU and any SMS/MFA/advanced security usage | Determine billable usage/tier |
| Amplify | Monthly build minutes, data served, storage and plan/billing | Estimate variable hosting cost |
| CloudWatch | Per-log-group ingestion bytes, stored bytes, retention, Insights scans and billing | Compare log storage/ingestion cost |
| After-change verification | Same workload and period, application health, latency/errors, security checks and Cost Explorer | Prove service behavior and actual savings |
| Issue evidence | Pricing Calculator export, Cost Explorer screenshot/export, test results and updated cost-analysis document attached to Issue | Complete Issue verification/evidence checklist |

## Issue #92 Acceptance Criteria

Statuses below distinguish the issue's checked items from work still unsupported by available evidence.

| Acceptance criterion / task | Status | Evidence / remaining work |
|---|---|---|
| Monthly service-cost table Before/After with assumptions | **Partial** | This document gives all 8 services, workload inputs and formulas. Actual Before/After billing is Pending; no reduction has been measured. |
| Identify 3 most expensive services and reasons | **Partial** | Historical Top 3 and usage drivers are documented. Current Top 3 is Pending Cost Explorer. |
| Security / Availability / Performance trade-offs for each option | **Completed (analysis)** | Options comparison above; no option is implemented. |
| Review prices using Pricing Calculator where Cost Explorer unavailable | **Pending** | No dated ap-southeast-2 Calculator export or regional price evidence. |
| Verify system operates normally after change | **Blocked** | No new change selected or deployed; verification requires an approved implementation and test environment. |
| Implement at least one real cost reduction and show Before/After | **Blocked** | No candidate is supported by current evidence; AWS credentials/billing/usage evidence are unavailable. Existing Auto-stop is pre-Issue #92 and excluded. |
| Attach pricing, Cost Explorer and document evidence to Issue | **Pending** | Historical screenshot comment exists for Auto Stopped and Logs & events; current cost/pricing and post-change evidence are not attached. |

**Issue #92 is not complete.** Do not mark it complete until current cost analysis is reviewed, a supported cost reduction is implemented, the system is verified after the change, and evidence is attached.

## Historical and Existing Optimizations

These changes predate Issue #92 and are configuration comparisons only:

| Existing item | Evidence from available snapshot | Limitation |
|---|---|---|
| MySQL Extended Support disabled / MySQL 8.4 | Current configuration snapshot | Historical $21.69 is from a different account/Region and is not measured savings |
| db.t3.micro → db.t4g.micro | Current RDS snapshot | Regional rate and equivalent workload cost comparison missing |
| GP2 → GP3 | Current RDS snapshot: 20 GiB GP3 | Regional GP3 total and prior comparable use missing |
| RDS Auto-stop | Step Functions executions recorded as Succeeded; RDS observed Stopped | Proves observed executions only; not an Issue #92 change or measured savings |
| 7-day CloudWatch retention | Current configuration snapshot | Does not establish log volume or storage savings |

The available execution notes identify docuflow-rds-stop-timer (7200-second timer) and docuflow-rds-autostop (300-second wait) as successful stop paths. A successful observed run does not establish monthly runtime savings. While RDS is stopped, instance compute is not billed, but provisioned storage and backup can still incur charges. No pre-Issue #92 Auto-stop savings are credited in this analysis.

## Security and Operations Notes from the Snapshot

- RDS was recorded as PubliclyAccessible true. A prior review also reported TCP 3306 open to 0.0.0.0/0; reverify the live security group before acting on this observation. This is a security concern, not a cost-saving claim.
- The snapshot review reported secret values in Lambda environment variables. No values are reproduced here; Secrets Manager use and inventory remain unverified.
- No CloudWatch alarms were reported. Adding alarms may improve detection but is not a cost-reduction implementation and could add charges.

## Sources

- GitHub Issue #92: https://github.com/PathananBantad/CS361_Groupproject/issues/92
- AWS Console / CloudWatch snapshot (Account 735188459911, ap-southeast-2; recorded 2 Dec 2026) — configuration and one-day workload values in this document
- Historical Cost Explorer (previous account, us-east-1; 1–30 Nov 2026) — historical amounts only
- Issue #92 comment attachments — Auto Stopped and Logs & events screenshots
- Repository IaC: infra/cloudformation/database.json, infra/cloudformation/docuflow.json, infra/cloudformation/artifact-bucket.json, infra/cloudformation/budget.json, infra/cloudformation/rds-power.json
- Repository workflow: .github/workflows/rds-power.yml, .github/workflows/deploy.yml
- AWS pricing references listed in the regional pricing section; no ap-southeast-2 Calculator export is currently available

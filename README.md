# DocuFlow – Electronic Mailbox & Document Flow System (G6)

ระบบรับและกระจายเอกสารอิเล็กทรอนิกส์สำหรับจัดการเอกสารภายในองค์กร ตั้งแต่การรับเอกสาร การลงทะเบียน การจัดเก็บ การมอบหมายงาน การส่งต่อ และการติดตามสถานะ เพื่อให้ทุกขั้นตอนสามารถตรวจสอบย้อนหลังได้อย่างเป็นระบบ

## Live Application

**Frontend:** https://cs361-groupproject.amplify.app/

**Repository:** [CS361_Groupproject](https://github.com/PathananBantad/CS361_Groupproject)

---

## 1. Project Overview

### 1.1 Project Vision

DocuFlow พัฒนาขึ้นเพื่อเป็นระบบกลางสำหรับจัดการเอกสารอิเล็กทรอนิกส์ภายในองค์กร ช่วยให้การรับเอกสาร ลงทะเบียน จัดเก็บ มอบหมาย และส่งต่อเอกสารเป็นไปอย่างมีระบบ

ผู้ใช้งานสามารถติดตามสถานะเอกสาร ตรวจสอบผู้รับผิดชอบ และตรวจสอบประวัติการดำเนินงานย้อนหลังได้ ช่วยลดปัญหาเอกสารสูญหาย การส่งต่องานล่าช้า และความไม่ชัดเจนในการประสานงานระหว่างหน่วยงาน

### 1.2 Problems and Solutions

ปัจจุบันการรับและกระจายเอกสารภายในองค์กรมีหลายช่องทาง เช่น Email, LINE, เอกสารกระดาษ เจ้าหน้าที่ประจำสาขา และหน่วยงานภายนอก ทำให้เกิดปัญหา เช่น

- ข้อมูลประเภทเอกสารและรายละเอียดที่ต้องเตรียมไม่ชัดเจน
- การส่งต่อเอกสารระหว่างหลายฝ่ายเกิดความล่าช้า
- ตรวจสอบขั้นตอนการดำเนินงานและประวัติย้อนหลังได้ยาก
- เอกสารอาจสูญหายหรือตกหล่นระหว่างการส่งต่อ
- การติดตามผู้รับผิดชอบและสถานะงานทำได้ไม่สะดวก

DocuFlow จึงรวมกระบวนการจัดการเอกสารไว้ในระบบเดียว โดยเน้นความถูกต้อง ความปลอดภัย และความสามารถในการตรวจสอบย้อนหลัง (Traceability)

### 1.3 Primary Users

ระบบรองรับผู้ใช้งานหลัก ได้แก่

| ผู้ใช้งาน | หน้าที่ |
|---|---|
| เจ้าหน้าที่รับเอกสาร | รับและลงทะเบียนเอกสาร กำหนดข้อมูลเบื้องต้น และส่งต่อเอกสาร |
| อาจารย์ / เจ้าหน้าที่ | รับเอกสาร ตรวจสอบรายละเอียด และดำเนินการตามสิทธิ์ |
| ผู้รับผิดชอบเรื่อง | ดำเนินการเอกสารที่ได้รับมอบหมาย ปรับสถานะ และส่งต่อ |
| ผู้ดูแลระบบ | จัดการผู้ใช้งาน สิทธิ์ และข้อมูลพื้นฐานของระบบ |
| ผู้บริหาร | ตรวจสอบภาพรวมสถานะเอกสารและงานค้าง |
| หัวหน้าสาขา | ตรวจสอบสถานะเอกสารและส่งต่อให้ผู้รับผิดชอบเรื่อง |

---

## 2. Development Evolution

DocuFlow พัฒนาระบบอย่างต่อเนื่องตั้งแต่ V1 ถึง V7 โดยแต่ละเวอร์ชันมุ่งเน้นการปรับปรุงความสามารถและคุณภาพของระบบ

| Version | เป้าหมายหลัก |
|---|---|
| V1–V4 | พัฒนาความสามารถหลักในการรับ ลงทะเบียน จัดเก็บ มอบหมาย และติดตามเอกสาร |
| V5 | ปรับปรุงการจัดการ Infrastructure และกระบวนการ Deployment ด้วย IaC และ Automation |
| V6 | วิเคราะห์ Performance และต้นทุนของระบบ |
| V7 | ทบทวนและปรับปรุง Architecture ทั้งระบบ โดยเน้น Security, Workflow, Traceability, Auditability และความสามารถในการดูแลรักษาระบบ |

**V7 เป็นขอบเขตหลักของการพัฒนาในปัจจุบัน** โดยนำผลการพัฒนาจากเวอร์ชันก่อนหน้ามาต่อยอดและปรับปรุงให้เหมาะสมกับการใช้งานจริง

---

## 3. V7 Objectives

V7 มุ่งเน้นการปรับปรุงคุณภาพของระบบในด้านต่อไปนี้

1. **Architecture:** ปรับปรุงโครงสร้างระบบให้ชัดเจน แยกความรับผิดชอบของแต่ละองค์ประกอบ
2. **Security:** ตรวจสอบตัวตนและสิทธิ์ของผู้ใช้งาน รวมถึงการป้องกันการเข้าถึงข้อมูลโดยไม่ได้รับอนุญาต
3. **Workflow:** ปรับปรุงกระบวนการรับ มอบหมาย ส่งต่อ และติดตามเอกสาร
4. **Traceability:** ทำให้สามารถติดตามสถานะและผู้รับผิดชอบของเอกสารได้
5. **Auditability:** รองรับการตรวจสอบประวัติและการดำเนินงานย้อนหลัง
6. **File Security:** จำกัดการเข้าถึงไฟล์เอกสารผ่าน URL ที่มีอายุการใช้งานจำกัด
7. **Infrastructure:** จัดการทรัพยากรสำคัญด้วย Infrastructure as Code
8. **Automation:** ใช้ระบบอัตโนมัติช่วยจัดการ Deployment และการควบคุมการทำงานของ Infrastructure
9. **Cost Management:** ติดตามและควบคุมค่าใช้จ่ายของ AWS Resources

---

## 4. V7 System Architecture

### 4.1 Architecture Diagram

Architecture V7 แสดงองค์ประกอบหลักของระบบและความสัมพันธ์ระหว่าง Frontend, Authentication, Backend, Database, File Storage และ Infrastructure

<img width="1666" height="944" alt="Architecture V7" src="https://github.com/user-attachments/assets/c8273e71-f94b-436e-a1c4-353013ce46b1" />


### 4.2 Architecture Components

| Component | หน้าที่ |
|---|---|
| AWS Amplify | ให้บริการ Frontend ของระบบ |
| Amazon Cognito | จัดการการยืนยันตัวตนและกลุ่มผู้ใช้งาน |
| AWS Lambda | ประมวลผล Backend และ Business Logic |
| Lambda Function URL | ช่องทางรับ API Requests จาก Frontend โดยตรง |
| Amazon RDS for MySQL 8.4 | จัดเก็บข้อมูลผู้ใช้งาน เอกสาร และ Workflow |
| Amazon S3 | จัดเก็บไฟล์เอกสาร |
| S3 Pre-signed URL | อนุญาตให้อัปโหลดหรือดาวน์โหลดไฟล์ตามสิทธิ์และระยะเวลาที่กำหนด |
| Amazon CloudWatch | จัดเก็บ Logs สำหรับตรวจสอบการทำงาน |
| AWS CloudFormation | กำหนดและจัดการ Infrastructure ผ่าน Template |
| Amazon EventBridge | กำหนดเหตุการณ์เพื่อเริ่มกระบวนการอัตโนมัติ |
| AWS Step Functions | จัดการลำดับขั้นตอนการทำงานอัตโนมัติ |
| AWS Budgets | ติดตามค่าใช้จ่ายและแจ้งเตือนตามงบประมาณ |
| GitHub Actions | ตรวจสอบ Code และดำเนินการ Deployment |
| IAM OIDC | ให้ GitHub Actions ขอสิทธิ์เข้าถึง AWS โดยไม่ต้องจัดเก็บ Long-lived Access Keys |

### 4.3 System Request Flow

ลำดับการทำงานหลักของระบบมีดังนี้

1. ผู้ใช้เข้าใช้งาน Web Application ผ่าน AWS Amplify
2. ผู้ใช้เข้าสู่ระบบผ่าน Authentication ที่ระบบรองรับ
3. Amazon Cognito ใช้จัดการข้อมูลผู้ใช้และกลุ่มสิทธิ์
4. Frontend ส่ง API Request ไปยัง AWS Lambda ผ่าน Lambda Function URL โดยตรง
5. Backend ตรวจสอบ JWT และสิทธิ์ของผู้ใช้งานก่อนดำเนินการกับ API ที่มีการป้องกัน
6. Lambda ติดต่อ Amazon RDS เพื่ออ่านหรือปรับปรุงข้อมูล
7. เมื่อต้องจัดการไฟล์ ระบบจะใช้ Amazon S3 ผ่านกระบวนการสร้าง Pre-signed URL ตามสิทธิ์ที่กำหนด
8. ผลการดำเนินงานถูกส่งกลับไปยัง Frontend
9. CloudWatch Logs ใช้สำหรับตรวจสอบการทำงานและวิเคราะห์ข้อผิดพลาด

**หมายเหตุ:** ระบบไม่ได้ใช้ Amazon API Gateway เป็นตัวกลางในการรับ API Requests แต่ใช้ Lambda Function URL โดยตรง

---

## 5. Authentication and Authorization

### 5.1 Authentication

ระบบใช้ Amazon Cognito User Pool และ App Client สำหรับจัดการการยืนยันตัวตนของผู้ใช้งาน

Backend ตรวจสอบ Cognito Access Token ก่อนอนุญาตให้เรียกใช้งาน API ที่มีการป้องกัน

นอกจากนี้ TU Authentication ยังคงเป็นส่วนหนึ่งของกระบวนการเข้าสู่ระบบที่ระบบรองรับ

### 5.2 Role-Based Access Control (RBAC)

ระบบใช้ Cognito Groups เพื่อกำหนดกลุ่มผู้ใช้งานและควบคุมสิทธิ์การเข้าถึง โดยมีการกำหนดกลุ่มผู้ใช้งานทั้งหมด 6 กลุ่ม

การตรวจสอบสิทธิ์ดำเนินการภายใน Backend เพื่อให้ผู้ใช้สามารถเข้าถึงข้อมูลและดำเนินการได้เฉพาะตามสิทธิ์ที่ได้รับ

### 5.3 API Security

Lambda Function URL ใช้ Auth Type เป็น `NONE` เพื่อให้ Frontend สามารถเรียก Backend ได้โดยตรง

อย่างไรก็ตาม การกำหนดค่า `NONE` ไม่ได้หมายความว่า API ทุกส่วนเปิดให้เข้าถึงข้อมูลได้โดยไม่มีการตรวจสอบ

API ที่ต้องมีการป้องกันยังคงใช้ Middleware สำหรับตรวจสอบ Cognito JWT และ Authorization ก่อนดำเนินการ

---

## 6. Document Storage and Secure File Access

ระบบใช้ Amazon S3 สำหรับจัดเก็บไฟล์เอกสาร โดยไม่เปิดให้ผู้ใช้งานเข้าถึงไฟล์ผ่าน Public URL โดยตรง

### 6.1 Pre-signed URL

ระบบใช้ S3 Pre-signed URL เพื่อให้ผู้ใช้งานเข้าถึงไฟล์ได้ตามสิทธิ์ที่กำหนด

กระบวนการทำงานประกอบด้วย

1. ผู้ใช้ร้องขอการเข้าถึงไฟล์ผ่าน Backend
2. Backend ตรวจสอบตัวตนและสิทธิ์ในการเข้าถึงเอกสาร
3. Backend สร้าง Pre-signed URL สำหรับไฟล์ที่ได้รับอนุญาต
4. ส่ง URL กลับไปยังผู้ใช้
5. ผู้ใช้สามารถอัปโหลดหรือดาวน์โหลดไฟล์ผ่าน URL ดังกล่าวภายในระยะเวลาที่กำหนด

การใช้ URL ที่มีอายุจำกัดช่วยลดความเสี่ยงจากการเปิดเผยลิงก์ไฟล์โดยไม่จำเป็น

### 6.2 Share Link Token

ตามแนวทางการออกแบบใน ADR #72 ระบบมีการกำหนดแนวทางใช้ Share Link Token สำหรับการแชร์เอกสารแบบอ่านอย่างเดียว โดยแยกจากการเข้าถึงไฟล์ผ่าน S3 Pre-signed URL

Share Link Token มีขอบเขตการเข้าถึงเอกสารเฉพาะรายการ และไม่ควรใช้แทนสิทธิ์ผู้ใช้งานภายในระบบ

สถานะการตัดสินใจและการนำไปใช้งานต้องตรวจสอบจาก ADR และ Implementation ที่เกี่ยวข้องก่อนกล่าวอ้างว่าเปิดใช้งานจริงครบถ้วนแล้ว

---

## 7. Workflow, Traceability and Auditability

DocuFlow ให้ความสำคัญกับการติดตามกระบวนการดำเนินงานของเอกสาร

ความสามารถหลักประกอบด้วย

- การรับและลงทะเบียนเอกสาร
- การกำหนดผู้รับผิดชอบ
- การมอบหมายและส่งต่อเอกสาร
- การปรับปรุงสถานะการดำเนินงาน
- การติดตามรายการเอกสาร
- การตรวจสอบประวัติการดำเนินงาน
- การควบคุมการเข้าถึงตามสิทธิ์ของผู้ใช้งาน

### 7.1 Traceability

ช่วยให้สามารถตรวจสอบความคืบหน้าของเอกสารและติดตามผู้รับผิดชอบในแต่ละขั้นตอน

### 7.2 Auditability

ช่วยให้สามารถตรวจสอบประวัติการดำเนินงานย้อนหลัง และใช้ข้อมูลประกอบการตรวจสอบเมื่อเกิดปัญหา

---

## 8. Infrastructure as Code (IaC)

V7 ใช้ AWS CloudFormation ในการกำหนดและจัดการ Infrastructure ผ่าน Template เพื่อให้การสร้างและปรับปรุงทรัพยากรมีรูปแบบที่ตรวจสอบได้

### 8.1 CloudFormation Templates

Template ที่เกี่ยวข้องกับระบบประกอบด้วย

| Template | หน้าที่ |
|---|---|
| `artifact-bucket.json` | กำหนด S3 Bucket สำหรับจัดเก็บ Deployment Artifacts |
| `docuflow.json` | กำหนดทรัพยากร Backend เช่น Lambda, Execution Role, Function URL และ Log Group |
| `database.json` | กำหนดทรัพยากร Amazon RDS for MySQL และการตั้งค่าที่เกี่ยวข้อง |
| `identity.json` | กำหนด Cognito User Pool, App Client และกลุ่มผู้ใช้งาน |
| `budget.json` | กำหนด AWS Budget และการแจ้งเตือนค่าใช้จ่าย |
| `github-oidc.json` | กำหนด GitHub OIDC Provider และ Deployment Role |

การมี Template อยู่ใน Repository หมายถึงมีนิยามสำหรับสร้างหรือจัดการทรัพยากร แต่ไม่ได้ยืนยันว่า Template ทุกตัวถูก Deploy ใน AWS Environment ปัจจุบันแล้ว

### 8.2 Database Infrastructure

ระบบใช้ Amazon RDS for MySQL 8.4 โดยมีการกำหนดค่าทรัพยากรตาม Template ที่เกี่ยวข้อง

ข้อมูลการตั้งค่าที่ระบุในโครงสร้าง Infrastructure ได้แก่

- Database Engine: MySQL 8.4
- Instance Class: `db.t4g.micro`
- Deployment: Single-AZ
- Storage: gp3 20 GiB
- Backup Retention: 1 วัน
- Database Connection: TLS

การตั้งค่า Network และ Security Group ต้องพิจารณาร่วมกับรูปแบบการเชื่อมต่อของ Lambda และ RDS

### 8.3 Secret Management

ระบบมีการรองรับการจัดการข้อมูลลับใน Backend แต่การเชื่อมต่อ AWS Secrets Manager กับ Deployment และ Runtime ยังไม่ควรถูกระบุว่าเสร็จสมบูรณ์หากไม่มีหลักฐานยืนยัน

ค่าการเชื่อมต่อฐานข้อมูลและ Secret ที่ใช้งานจริงต้องจัดเก็บและส่งผ่านช่องทางที่เหมาะสม โดยไม่ฝังไว้ใน Source Code หรือ Repository

---

## 9. Automation and Infrastructure Management

ระบบใช้ Amazon EventBridge และ AWS Step Functions เพื่อช่วยจัดการกระบวนการอัตโนมัติที่เกี่ยวข้องกับการดูแล Infrastructure

มีการกำหนด Step Functions จำนวน 2 ชุด สำหรับกระบวนการจัดการการทำงานของ RDS

การทำงานอัตโนมัติช่วยลดการจัดการทรัพยากรด้วยตนเอง และสนับสนุนการควบคุมการใช้ทรัพยากรตามช่วงเวลาที่กำหนด

รายละเอียดของ Schedule, State Machine และสถานะการทำงานจริงให้ตรวจสอบจาก CloudFormation Templates และ AWS Environment ที่ใช้งาน

---

## 10. CI/CD and Deployment

ระบบใช้ GitHub Actions สำหรับการตรวจสอบ Code และการดำเนินการ Deployment ไปยัง AWS

### 10.1 Continuous Integration

Workflow:

```text
.github/workflows/ci.yml
```

ใช้สำหรับตรวจสอบการเปลี่ยนแปลงของ Code โดยมีขั้นตอนหลัก ได้แก่

1. ติดตั้ง Dependencies
2. ตรวจสอบ JavaScript Syntax
3. รัน Backend Tests

### 10.2 Deployment Workflow

Workflow:

```text
.github/workflows/deploy.yml
```

ใช้สำหรับเริ่มกระบวนการ Deployment โดยเลือก Environment ที่ต้องการผ่าน Manual Workflow Dispatch ตาม Configuration ที่กำหนด

ขั้นตอนหลักประกอบด้วย

1. ติดตั้ง Dependencies
2. รัน Automated Tests
3. ตรวจสอบ Deployment Configuration
4. ตรวจสอบ Branch และ Environment ที่อนุญาต
5. ใช้ IAM OIDC เพื่อขอสิทธิ์เข้าถึง AWS
6. ตรวจสอบ AWS Account
7. ดำเนินการ Deployment ตาม Script และ CloudFormation Template

### 10.3 IAM OIDC

GitHub Actions ใช้ OpenID Connect (OIDC) เพื่อขอสิทธิ์เข้าถึง AWS ผ่าน IAM Role

แนวทางนี้ช่วยลดความจำเป็นในการจัดเก็บ AWS Access Key แบบระยะยาวไว้ใน GitHub Secrets

การกำหนดสิทธิ์ของ Deployment Role ต้องจำกัดตาม Repository, Environment และทรัพยากรที่จำเป็นต่อการ Deploy

---

## 11. Performance and Cost Analysis

V6 เป็นช่วงที่เริ่มวิเคราะห์ประสิทธิภาพและต้นทุนของระบบ ก่อนนำผลมาประกอบการพัฒนา V7

### 11.1 Performance

การประเมิน Performance ต้องพิจารณาจากข้อมูลที่วัดได้จริง เช่น

- จำนวน Requests
- Average Response Time
- Maximum Response Time
- Error Rate
- Resource Utilization

ข้อมูลการทดสอบต้องแยกจากค่าที่ประมาณหรือค่าที่ได้จากการทดสอบในสภาพแวดล้อมจำลอง

### 11.2 Cost Management

ระบบใช้ AWS Budgets เพื่อช่วยติดตามค่าใช้จ่าย และใช้ข้อมูลการใช้งาน AWS ประกอบการวิเคราะห์ต้นทุน

การประเมินค่าใช้จ่ายควรพิจารณา

- Compute Cost
- Database Cost
- Storage Cost
- Network Cost
- Data Transfer Cost
- ค่าใช้จ่ายจากทรัพยากรที่เปิดทำงานต่อเนื่อง


---

## 12. Architecture Decision Records (ADRs)

V7 จัดทำ Architecture Decision Records เพื่อบันทึกเหตุผลและแนวทางการตัดสินใจด้านสถาปัตยกรรม

| ADR | หัวข้อ | รายละเอียด |
|---|---|---|
| ADR-071 | Branch-head Review for Official Correspondence | แนวทางตรวจสอบ Branch Head สำหรับเอกสารราชการ |
| ADR-072 | Share-link Token Instead of Guest Access | แนวทางใช้ Share Link Token แทน Guest Access |


**หมายเหตุ:** ADR เป็นเอกสารบันทึกการตัดสินใจทางสถาปัตยกรรม สถานะ Proposed หรือ Approved ไม่ได้ยืนยันว่าฟีเจอร์นั้นถูกนำไปใช้งานจริงแล้ว ต้องตรวจสอบ Implementation และผลทดสอบประกอบด้วย

---

## 13. Testing and Verification

การตรวจสอบระบบแบ่งออกเป็นหลายระดับ

### 13.1 Backend Tests

ติดตั้ง Dependencies:

```powershell
npm --prefix backend ci
```

รัน Tests:

```powershell
npm --prefix backend test
```

### 13.2 Security Tests

หัวข้อที่ควรตรวจสอบ ได้แก่

- การตรวจสอบ Cognito JWT
- การตรวจสอบสิทธิ์ RBAC
- การป้องกันการเข้าถึงเอกสารโดยไม่มีสิทธิ์
- การตรวจสอบ Share Link Token
- การกำหนดอายุของ Pre-signed URL
- การป้องกันการเข้าถึง S3 โดยตรง
- การตรวจสอบข้อมูลลับใน Configuration

### 13.3 Functional Tests

| รายการ | สิ่งที่ตรวจสอบ |
|---|---|
| Authentication | ผู้ใช้เข้าสู่ระบบได้ |
| Authorization | ผู้ใช้เข้าถึงข้อมูลตามสิทธิ์ |
| Document Registration | ลงทะเบียนเอกสารได้ |
| File Upload | อัปโหลดไฟล์ได้ |
| File Download | ดาวน์โหลดไฟล์ตามสิทธิ์ได้ |
| Assignment | มอบหมายเอกสารได้ |
| Workflow | ดำเนินการและส่งต่อเอกสารได้ |
| Status Tracking | ตรวจสอบสถานะเอกสารได้ |
| Audit History | ตรวจสอบประวัติการดำเนินงานได้ |
| Share Link | จำกัดการเข้าถึงเอกสารตามขอบเขตของลิงก์ |

### 13.4 Deployment Verification

การตรวจสอบ Deployment ต้องอาศัยหลักฐานจาก AWS Environment จริง เช่น

- CloudFormation Stack Status
- Lambda Configuration
- Lambda Function URL
- Cognito Configuration
- RDS Configuration
- S3 Bucket Configuration
- EventBridge Rules
- Step Functions Execution
- CloudWatch Logs
- GitHub Actions Workflow Results

การทดสอบผ่าน Unit Tests หรือการตรวจสอบ Source Code เพียงอย่างเดียวไม่ถือเป็นหลักฐานยืนยันว่า AWS Deployment ทำงานสำเร็จแล้ว

---

## 14. Recovery and Rollback

การกู้คืนระบบต้องพิจารณาแยกตามองค์ประกอบ

### 14.1 Application Rollback

สามารถนำ Application Package เวอร์ชันก่อนหน้ากลับมาใช้งานได้ หากมี Deployment Artifact และ Configuration ที่ถูกต้อง

### 14.2 Database Recovery

การย้อนกลับ Application ไม่ได้ย้อนกลับ Database Schema หรือข้อมูลที่เปลี่ยนแปลงไปโดยอัตโนมัติ

การกู้คืนฐานข้อมูลต้องอาศัย Backup และขั้นตอน Recovery ที่เหมาะสม

### 14.3 File Recovery

ไฟล์เอกสารใน S3 ต้องพิจารณาตามการตั้งค่า Versioning และ Retention ของ Bucket ที่ใช้งาน

การ Rollback Application ไม่ได้ย้อนกลับไฟล์เอกสารโดยอัตโนมัติ

---

## 15. Security and Operational Limitations

ข้อจำกัดที่ต้องพิจารณาในการใช้งานและดูแลระบบ ได้แก่

1. Lambda Function URL ใช้ Auth Type `NONE` ดังนั้น Backend ต้องตรวจสอบ JWT และสิทธิ์ภายในทุก API ที่ต้องมีการป้องกัน
2. RDS Network Exposure และ Security Group ต้องได้รับการตรวจสอบอย่างเหมาะสม
3. การจัดเก็บ Database Credentials ใน Lambda Environment Variables เป็นข้อจำกัดที่ควรปรับปรุง
4. Secrets Manager Backend Support ยังไม่ถือว่าเชื่อมต่อกับ AWS Runtime แล้ว หากไม่มีหลักฐานยืนยัน
5. Cognito Configuration และ Trigger ต้องตรวจสอบกับ AWS Environment จริง
6. Pre-signed URL เป็นลิงก์ที่ใช้ได้ภายในระยะเวลาที่กำหนด ผู้ที่ได้รับลิงก์อาจใช้งานได้จนกว่าจะหมดอายุ
7. Share Link Token ต้องตรวจสอบขอบเขตการเข้าถึงและการยกเลิกสิทธิ์ตาม Implementation จริง

---

## 16. Technology Stack

| Category | Technology |
|---|---|
| Frontend | AWS Amplify |
| Authentication | Amazon Cognito |
| Backend | Node.js / AWS Lambda |
| API | AWS Lambda Function URL |
| Database | Amazon RDS for MySQL 8.4 |
| File Storage | Amazon S3 |
| Secure File Access | S3 Pre-signed URL |
| Logging | Amazon CloudWatch |
| Infrastructure as Code | AWS CloudFormation |
| Automation | Amazon EventBridge, AWS Step Functions |
| CI/CD | GitHub Actions |
| AWS Authentication for CI/CD | IAM OIDC |
| Cost Management | AWS Budgets |
| Version Control | Git / GitHub |

---

## 17. Project Information

**Project:** Electronic Mailbox & Document Flow System (DocuFlow)

**Group:** G6

**Course:** CS361

**Current Development Version:** V7

**Member:**
นางสาวพาขวัญ จุลโยธิน	   6709650532
นางสาวพัทธนันท์ บรรทัด	   6709650516	
นางสาวมณีรัตน์ อุ่นตาล     6709650599	
นางสาวอชิรญา ขำปลอดภัย  6709650714	

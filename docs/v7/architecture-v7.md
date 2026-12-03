# สถาปัตยกรรม DocuFlow V7

ไฟล์ภาพสำหรับรายงานฉบับสมบูรณ์และการนำเสนอ:

- [แผนภาพ PNG](architecture-v7.png)
- [ไฟล์ต้นฉบับ draw.io ที่แก้ไขได้](architecture-v7.drawio)

## ขอบเขตของหลักฐาน

แผนภาพนี้อธิบายรูปแบบการ Deploy ตามหลักฐานจาก source code, template, คู่มือ Deploy และ workflow ใน branch `main` ไม่ได้ยืนยันว่าบัญชี AWS ปัจจุบันมี resource เหล่านั้นตรงตามภาพทุกประการ ใน repository ระบุว่าการตรวจ AWS แบบ read-only ก่อนหน้านี้ยังยืนยัน account identity, เจ้าของ stack, การตั้งค่า bucket, VPC config ของ Lambda และ Cognito triggers ไม่ได้ เจ้าของระบบต้องตรวจสถานะที่ Deploy จริงก่อนใช้แผนภาพนี้เป็นรายการ resource ที่กำลังทำงานอยู่

## รูปแบบการทำงานตาม repository

- AWS Amplify ใช้โฮสต์ frontend แบบ static โดย `amplify.yml` สร้างการตั้งค่า environment ฝั่ง frontend จาก build variables ของ Amplify
- Frontend เรียก AWS Lambda Function URL โดยตรง CloudFormation กำหนด `AuthType: NONE` และอนุญาตการ invoke แบบ public จึงเป็น endpoint ที่เปิดรับการเชื่อมต่อในระดับ transport ส่วน route ที่ต้องยืนยันตัวตนจะตรวจ Cognito access-token JWT และตรวจ role/สิทธิ์ต่อเอกสารใน Lambda
- Cognito User Pool และ app client ถูกจัดการแยกจาก application stack ใน repository มี identity template แยก แต่ deployment script ไม่ได้ Deploy template นี้
- Lambda ของแอปเชื่อมต่อกับ Amazon RDS for MySQL ที่จัดการแยก โดยใช้ TLS บน port 3306 คู่มือ Deploy อธิบาย profile ที่ Lambda อยู่นอก VPC และ RDS เปิดให้เข้าถึงจากภายนอก ส่วน database template แบบ standalone สร้าง RDS ที่เข้าถึงได้จากภายนอก พร้อม VPC security group ซึ่งกำหนด CIDR ขาเข้าเป็น parameter (ค่าเริ่มต้น `0.0.0.0/0`) ต้องตรวจ security group ที่ Deploy จริงก่อนสรุปการตั้งค่า
- การต่อ Lambda เข้า VPC เป็นตัวเลือก โดยต้องระบุ subnet ID อย่างน้อย 2 รายการ และ security group ID อย่างน้อย 1 รายการ application CloudFormation stack รับ ID เหล่านี้เป็นค่า parameter แต่ไม่ได้สร้าง VPC, subnet, route, NAT หรือ security group ของ Lambda
- Amazon S3 จัดเก็บ bytes ของไฟล์เอกสาร ค่าเริ่มต้น `DocumentBucketMode=Existing` หมายถึง template ไม่จัดการ policy หรือ CORS ของ bucket ภายนอก หากเลือก `Create` template จะสร้าง bucket แบบ private พร้อมบล็อก public access เปิด encryption และ versioning รวมถึงตั้งค่า CORS
- Backend ตรวจสิทธิ์ก่อนส่ง S3 pre-signed URL ที่มีอายุสั้น จากนั้น browser รับส่ง bytes ของไฟล์กับ S3 โดยตรง Share Link Token ใช้อนุญาตให้อ่านเอกสารเดียวผ่าน API และเป็นคนละ credential กับ S3 URL ระบบบันทึกเหตุการณ์เปิด Share Link เมื่อยอมรับ token แต่เหตุการณ์นี้เพียงอย่างเดียวไม่ได้ยืนยันว่า S3 ส่งไฟล์ให้ browser สำเร็จ
- Backend มี code path สำหรับอ่าน credential ของฐานข้อมูลจาก Secrets Manager เมื่อกำหนด `DB_SECRET_ARN` แต่ application CloudFormation template ปัจจุบันไม่มี parameter นี้และไม่ได้ให้สิทธิ์ `secretsmanager:GetSecretValue` อีกทั้ง deployment script ก็ไม่ได้ส่ง ARN ดังกล่าว จึงยังไม่มีหลักฐานว่า Secrets Manager ถูกเชื่อมใช้งานใน application stack ที่ Deploy อยู่ คู่มือ Deploy ปัจจุบันระบุการส่ง DB credentials เป็น Lambda environment parameters

## Infrastructure as Code และ CI/CD

- `.github/workflows/ci.yml` ตรวจ syntax และรัน backend tests เมื่อ push, pull request หรือสั่ง manual dispatch
- `.github/workflows/deploy.yml` ทำงานเมื่อสั่ง manual `workflow_dispatch` โดยเลือก environment เป็น dev, staging หรือ production จากนั้นรันทดสอบ ตรวจ configuration ขอใช้ AWS role ที่จำกัดตาม environment ผ่าน GitHub OIDC ตรวจ account identity และเรียก `scripts/deploy-aws.js`
- Deployment script อัปโหลด Lambda package ไปยัง artifact bucket แยกต่างหาก แล้วสร้างหรืออัปเดต application CloudFormation stack โดย stack นี้จัดการ Lambda, execution role (หากไม่ได้ส่ง role มาให้), log group, Function URL/permissions และสร้าง document bucket ใหม่ได้ตามตัวเลือก
- มี template สำหรับ RDS และ Cognito แยกต่างหาก แต่ `deploy-aws.js` ไม่ได้ Deploy template เหล่านี้ ส่วน Amplify ยังคงถูกจัดการภายนอก
- แผนภาพแสดงเส้นทางรับส่งไฟล์ตรงจาก S3 ตาม Issue #91 แต่ repository ไม่มีผลวัดที่ยืนยันว่าประสิทธิภาพหรือต้นทุนดีขึ้น Issue #92 ใช้ Lambda-in-VPC/NAT เป็นฐานสำหรับวิเคราะห์ต้นทุน ซึ่งขัดกับ profile ในคู่มือ Deploy ที่ระบุว่า Lambda อยู่นอก VPC ยังไม่มีการยืนยัน network configuration ที่ Deploy จริงหรือการเปลี่ยนแปลงต้นทุน จึงไม่สรุปว่าประหยัดได้จริง

## การตัดสินใจที่เกี่ยวข้อง

- [ADR #71: ขั้นพิจารณาโดยหัวหน้าสาขาสำหรับหนังสือราชการ](adr/ADR-071-branch-head-review.md)
- [ADR #72: ใช้ Share Link Token แทน Guest access](adr/ADR-072-share-link-token.md)

## รายการที่ต้องตรวจสอบกับระบบจริง

1. ยืนยัน AWS account, region, CloudFormation stack ที่กำลังทำงาน และ Lambda Function URL
2. ตรวจว่า Lambda มี `VpcConfig` หรือไม่ หากมี ให้บันทึก subnet/security group และเส้นทางออกจาก VPC หากไม่มี ให้ตรวจการเข้าถึง RDS และกฎ inbound ของ security group
3. ยืนยัน RDS instance, การตั้งค่า TLS, security group และแหล่ง DB secret ว่ามาจาก environment variables หรือ Secrets Manager
4. ตรวจ document bucket จริง รวมถึง public access block, encryption, CORS และการเก็บ S3 access logs/data events
5. ยืนยัน Cognito pool/app client และ PostAuthentication trigger โดยห้ามเปลี่ยน trigger configuration ระหว่างตรวจ
6. ตรวจ branch/build configuration ของ Amplify และ Function URL ที่ถูกใส่ใน frontend config ที่สร้างขึ้น
7. ขอให้ผู้ดูแล Backend และ DevOps ตรวจทานตามที่ Issue #73 กำหนด

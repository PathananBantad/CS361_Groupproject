# V6 Performance Runner: คู่มือการใช้งานตัวรันทดสอบประสิทธิภาพ

ไฟล์ `v6.js` ใช้สำหรับวัดประสิทธิภาพของ API ที่ผ่านการยืนยันตัวตนครั้งละหนึ่งเส้นทางการใช้งาน

ให้รันเฉพาะกับระบบที่ Deploy อยู่ในสภาพแวดล้อม `dev` หรือ `staging` ที่แยกไว้สำหรับการทดสอบเท่านั้น

Script จะปฏิเสธการทำงานหากพบว่าเป้าหมายเป็น `production` และจะไม่แสดง Bearer Token ในผลลัพธ์

## สิ่งที่ต้องเตรียม (Prerequisites)

- ติดตั้งโปรแกรม `k6` ในเครื่อง
- มี URL ของ Lambda Function URL หรือ API Base URL สำหรับ Dev/Staging โดยไม่มีเครื่องหมาย `/` ต่อท้าย
- ตั้งค่าพารามิเตอร์ Environment ของ Lambda เป็น `PerformanceTimingLogs=true` สำหรับการทดสอบ เพื่อให้ระบบสร้าง JSON Logs ที่ผ่านการกรองข้อมูลแล้ว และปิดการตั้งค่านี้เมื่อทดสอบเสร็จ
- มี Cognito Access Token สำหรับทดสอบเท่านั้น โดยต้องเป็น Token ของบทบาทที่กำลังทดสอบ
- มี Synthetic Document IDs สำหรับไฟล์ขนาด 100 KB, 1 MB และ 5 MB โดยใช้ ID ของเอกสารที่เป็นของผู้ใช้ทดสอบคณะหรือถูกมอบหมายให้ผู้ใช้ดังกล่าว เพื่อให้สามารถทดสอบได้ทั้งสองบทบาท
- มีชุดข้อมูล Inbox ที่ผ่านการ Seed แล้ว จำนวน 1,000 และ 5,000 เอกสาร

## ตัวแปรที่ใช้ในการทดสอบ (Inputs)

| ตัวแปร | จำเป็นหรือไม่ | คำอธิบาย |
|---|---|---|
| `PERF_ENVIRONMENT` | จำเป็น | ระบุ `dev` หรือ `staging` โดยระบบจะปฏิเสธ `production` |
| `BASE_URL` | จำเป็น | API Root เช่น `https://<function-id>.lambda-url.<region>.on.aws/api` |
| `PERF_SCENARIO` | จำเป็น | สถานการณ์ทดสอบ `inbox`, `preview-file` หรือ `download-file` |
| `PERF_ROLE` | จำเป็น | บทบาท `document_officer` หรือ `faculty_staff` |
| `DOCUMENT_OFFICER_TOKEN` / `FACULTY_STAFF_TOKEN` | จำเป็น | Cognito Access Token สำหรับทดสอบเท่านั้น และต้องเป็น Token อายุสั้นของบทบาทที่เลือก |
| `PERF_DOCUMENTS` | เฉพาะ Inbox | จำนวนเอกสาร `1000` หรือ `5000` โดยจะบันทึกเป็น Result Tag |
| `PERF_FILE_SIZE` | เฉพาะเส้นทางเปิดไฟล์ | ขนาดไฟล์ `100kb`, `1mb` หรือ `5mb` |
| `PERF_DOC_ID_100KB`, `PERF_DOC_ID_1MB`, `PERF_DOC_ID_5MB` | เฉพาะเส้นทางเปิดไฟล์ | Synthetic Document IDs ที่ได้จาก Seed Utility |
| `PERF_VUS` | จำเป็น | จำนวน Virtual Users พร้อมกัน ได้แก่ 1, 10 หรือ 50 |
| `PERF_DURATION` | จำเป็น | ระยะเวลาของการทดสอบหนึ่งรอบ เช่น `3m` |
| `PERF_THINK_TIME_SECONDS` | ไม่จำเป็น | ระยะเวลาพักระหว่าง Request ของแต่ละ VU ค่าเริ่มต้นคือ 1 วินาที |

## ตัวอย่างการใช้งาน (PowerShell)

กำหนดตัวแปรเหล่านี้ใน Test Shell หรือ Secret Manager

**ห้ามใส่ Access Token ลงในไฟล์นี้หรือใน Shell History**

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

ให้ทำซ้ำแต่ละรายการในตารางการทดสอบทั้งหมด 3 รอบ โดยเปลี่ยนชื่อไฟล์ผลลัพธ์เป็น `run2` และ `run3`

กำหนด Role, Scenario, VUs, Dataset/File Size, Token และ ID ให้ตรงกับแต่ละแถวในตารางการทดสอบ

เก็บ Raw JSON และสรุปค่า p50/p95, Error Rate และขนาดข้อมูลเป็นไบต์ (Bytes) สำหรับแต่ละรอบ

ต้องรวบรวม CloudWatch Lambda Metrics และ Sanitized Server Timing Summaries ให้ตรงกับช่วงเวลา UTC ของการทดสอบแต่ละรอบด้วย

ในระหว่างทดสอบไฟล์ Response Body จะถูกอ่านและประมวลผล เนื่องจาก Stream Endpoints ที่มีอยู่ในปัจจุบันส่งข้อมูลไฟล์ผ่าน Lambda

**ห้ามทดสอบด้วย 50 VUs กับบัญชีที่ใช้ร่วมกันหรือบัญชี Production**
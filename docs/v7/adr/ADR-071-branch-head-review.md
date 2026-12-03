# ADR-071: ขั้นหัวหน้าสาขาสำหรับหนังสือราชการ

- สถานะ: Proposed (รอผู้เกี่ยวข้อง review)
- วันที่: 2026-11-30
- ผู้ตัดสินใจ: ทีม DocuFlow
- ที่มา: Issue #71

> ปรับเมื่อ 2026-12-03 ตามผู้ใช้: สารบรรณลงทะเบียน → ผู้รับผิดชอบเรื่อง (`responsible_person`) ส่งให้หัวหน้าสาขา → หัวหน้าส่งกลับมาที่ผู้รับผิดชอบเรื่องเพื่อแจกจ่าย เพิ่ม `review_state = SCREENING` (V8 migration) ส่วนที่กล่าวว่าสารบรรณส่งหัวหน้า/ส่งใหม่/แจกจ่ายด้านล่าง ให้ใช้ผู้รับผิดชอบเรื่องแทน

## บริบท

ผู้ใช้ยืนยัน workflow เมื่อ 13 พ.ย.: สารบรรณรับเอกสาร หนังสือราชการส่งให้หัวหน้าสาขาสั่งการก่อน โดยหัวหน้าเลือกผู้รับหนึ่งคนพร้อมหมายเหตุ หรือส่งกลับพร้อมเหตุผล สารบรรณเป็นผู้แจกจ่ายตามคำสั่ง ส่วนเอกสารทั่วไปสารบรรณมอบหมายได้ทันที หัวหน้าสาขาไม่ทำหน้าที่แจกจ่ายหรือส่งต่อเอกสารเอง

## ทางเลือก

1. ให้เอกสารทุกฉบับผ่านหัวหน้าสาขา — เพิ่มขั้นตอนกับเอกสารทั่วไปโดยไม่จำเป็น
2. ให้เฉพาะหนังสือราชการผ่านหัวหน้าสาขา — สอดคล้องกับ workflow ที่ผู้ใช้ยืนยัน
3. ให้หัวหน้าสาขามอบหมาย/ส่งต่อเอกสารเอง — ขัดกับหน้าที่ของสารบรรณและทำให้ความรับผิดชอบไม่ชัด

## การตัดสินใจ

เลือกทางเลือก 2: ใช้ `documents.is_official` ระบุหนังสือราชการ และใช้ `documents.review_state` แยกสถานะการสั่งการออกจาก workflow หลัก ซึ่งยังคงมี 4 ค่า `Received`, `Assigned`, `Processing`, `Completed` ตาม FR4

- หนังสือราชการเริ่มที่ `review_state = PENDING`; สารบรรณส่งเข้าคิวหัวหน้า
- หัวหน้าสาขาเลือก `DIRECTED` พร้อมผู้รับหนึ่งคนและหมายเหตุ หรือ `RETURNED` พร้อมเหตุผล
- เมื่อ `DIRECTED` แล้ว สารบรรณเป็นผู้ `assign` และผู้รับต้องตรงกับคนที่หัวหน้าเลือก
- เมื่อ `RETURNED` สารบรรณแก้ไข/ส่งกลับเข้าคิวด้วยเลขอ้างอิงเดิม ประวัติคำสั่งการเก็บเพิ่มแบบ append-only
- เอกสารทั่วไปไม่ผ่านคิวหัวหน้า; สารบรรณมอบหมายได้ตาม workflow เดิม
- หัวหน้าสาขาไม่มีสิทธิ์ assign หรือ forward เอกสาร

## State diagram

```mermaid
stateDiagram-v2
  state "เอกสารทั่วไป" as General {
    [*] --> Received
    Received --> Assigned: สารบรรณ assign
    Assigned --> Processing: ผู้รับเริ่มดำเนินการ
    Processing --> Completed: ปิดงาน
  }
  state "หนังสือราชการ" as Official {
    [*] --> ReceivedOfficial
    ReceivedOfficial --> Pending: สารบรรณส่งหัวหน้า
    Pending --> Directed: หัวหน้าเลือกผู้รับ 1 คน
    Pending --> Returned: หัวหน้าส่งกลับพร้อมเหตุผล
    Returned --> Pending: สารบรรณแก้และส่งใหม่
    Directed --> AssignedOfficial: สารบรรณ assign ให้ผู้รับที่เลือก
    AssignedOfficial --> ProcessingOfficial: ผู้รับเริ่มดำเนินการ
    ProcessingOfficial --> CompletedOfficial: ปิดงาน
  }
```

สถานะหลักยังเป็น 4 ค่าเดิม; `PENDING`, `DIRECTED`, `RETURNED`, `DONE` เป็น `review_state` หรือผลคำสั่งการแยกต่างหาก ไม่ใช่ค่าใหม่ของ `documents.status`.

## Permission matrix

| การกระทำ | `document_officer` | `branch_head` | ผู้รับ / `faculty_staff` |
|---|---:|---:|---:|
| สร้าง/รับเอกสาร | ✓ | — | — |
| ส่งหนังสือราชการเข้าคิวหัวหน้า | ✓ | — | — |
| อ่าน/สั่งการในคิวหัวหน้า | — | ✓ | — |
| เลือกผู้รับหนึ่งคน/ส่งกลับ | — | ✓ | — |
| assign ผู้รับตามคำสั่ง | ✓ | — | — |
| assign เอกสารทั่วไป | ✓ | — | — |
| ดำเนินการเอกสารที่ได้รับมอบหมาย | — | เฉพาะเมื่อได้รับมอบหมายในฐานะผู้ใช้ | ✓ |
| forward / เปลี่ยนผู้รับ | ✓ ตาม workflow เดิมและนโยบาย | — | ตามสิทธิ์ปัจจุบัน |

## ผลกระทบและความเสี่ยง

- แยกสถานะ review ออกจาก workflow หลัก ลดผลกระทบต่อ API/client เดิม
- API ต้องตรวจว่า `DIRECTED` มีผู้รับ และ assign ต้องตรงกับผู้รับนั้น
- การส่งกลับควรรักษา reference number และ append ประวัติ ห้ามเขียนทับคำสั่งเดิม
- role `branch_head` และการ map Cognito group ต้องตั้งค่าแยก; ห้ามอนุมานสิทธิ์จากชื่อผู้ใช้
- การยืนยันกับอาจารย์ฐาปนาและสารบรรณ รวมถึง review โดย ผิง/เพลง/มายด์ ยังเป็นงานค้าง

## ความสอดคล้องกับโค้ด

ฟิลด์ที่ schema/backend ใช้จริง:

| ตาราง/ฟิลด์ | หน้าที่ |
|---|---|
| `documents.is_official` | flag ว่าเข้าขั้นหัวหน้าสาขาหรือไม่; ค่าเดิมเริ่ม `0` |
| `documents.review_state` | `NULL`, `PENDING`, `DIRECTED`, `RETURNED`, `DONE`; แยกจาก `documents.status` |
| `document_head_reviews.id`, `document_id` | ID คำสั่งการและเอกสารเป้าหมาย |
| `document_head_reviews.head_id` | ผู้สั่งการ (FK ไป `users.id`) |
| `document_head_reviews.decision` | `DIRECTED` หรือ `RETURNED` |
| `document_head_reviews.assignee_id` | ผู้รับที่หัวหน้าเลือก; ต้องมีเมื่อ `DIRECTED` |
| `document_head_reviews.note`, `reason` | คำสั่งถึงผู้รับ หรือเหตุผลส่งกลับ |
| `document_head_reviews.created_at` | เวลาแต่ละคำสั่งการ; ประวัติ append-only |

`documents.status` คง 4 ค่า `Received`, `Assigned`, `Processing`, `Completed`. Fields `is_official` และ `review_state` เพิ่มใน V7 migration; ทุกคำสั่งการเก็บเป็น row ใหม่ใน `document_head_reviews`. ERD และ API spec อธิบาย schema/route เพิ่มเติม; การยืนยันกับอาจารย์ฐาปนา, สารบรรณ และ peer review ยัง pending.

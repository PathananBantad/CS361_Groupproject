# ADR-072: ใช้ Share Link Token แทน Guest

- สถานะ: Proposed (รอผู้เกี่ยวข้อง review และตรวจ deployment)
- วันที่: 2026-11-30
- ผู้ตัดสินใจ: ทีม DocuFlow
- ที่มา: Issue #72; แทนข้อกำหนด Guest เดิมใน #57

## บริบท

การให้ผู้ไม่ login เรียก `GET /api/documents` เพื่อดู reference number และสถานะของเอกสารทั้งหมดเปิดเผย metadata เกินความจำเป็น Feedback ล่าสุดต้องการให้ผู้มีสิทธิ์ส่งลิงก์เฉพาะเอกสารให้ผู้รับ โดยลิงก์มีสิทธิ์อ่านอย่างเดียว

## ทางเลือก

| ทางเลือก | ข้อดี | ข้อเสีย/ความเสี่ยง |
|---|---|---|
| Opaque token ใน DB (เลือก) | เพิกถอนได้, จำกัดเอกสาร/อายุ, audit ได้, ตรวจสิทธิ์ก่อนสร้าง | ต้องดูแลตารางและ endpoint; ผู้ถือ token ใช้ได้จนหมดอายุ/ถูกเพิกถอน |
| S3 pre-signed URL ตรง ๆ | เปิดไฟล์ได้โดยไม่ผ่าน Lambda | เป็น bearer URL เพิกถอนรายลิงก์ได้ยาก, ไม่ครอบคลุม metadata/workflow, audit การเปิดระดับแอปยาก |
| JWT ลงลายเซ็น | ไม่ต้องค้น row เพื่อยืนยัน token | เพิกถอน/เปลี่ยนสถานะยาก ต้องจัดการ signing key และความเสี่ยงจาก token ที่ยังไม่หมดอายุ |

## การตัดสินใจ

เลือก opaque token ที่สุ่มด้วย CSPRNG อย่างน้อย 32 bytes (256 bits) ส่ง token ดิบให้ผู้สร้างครั้งเดียว และบันทึกเฉพาะ SHA-256 hash ใน DB. หนึ่ง link อ้างถึงเอกสารหนึ่งฉบับ เป็น read-only, มีวันหมดอายุบังคับ, ยกเลิกได้ และทุกการเปิดที่ผ่านการตรวจ token บันทึก Audit Trail. นโยบายอายุเลือก default 72 ชั่วโมง; ผู้สร้างปรับได้ 1–720 ชั่วโมง (สูงสุด 30 วัน) โดย 7 วันใน issue เป็นตัวอย่างอายุลิงก์ ไม่ใช่เพดานบังคับ. หลังตรวจสิทธิ์และสถานะเอกสารแล้วจึงออก S3 pre-signed URL ระยะสั้นเพื่อเปิดไฟล์.

- ผู้สร้าง: ผู้ login ที่มีสิทธิ์อ่านเอกสารนั้นและได้รับสิทธิ์สร้าง share link
- ห้าม share link ทำ workflow action, assign, forward, edit, หรือ list เอกสารอื่น
- ให้เก็บ `token_hash`, `document_id`, `created_by`, `expires_at`, `revoked_at`, `last_used_at` และเวลาสร้างใน row; ไม่มี unique constraint บน `document_id` จึงอนุญาตหลายลิงก์ต่อเอกสารได้ แต่แต่ละลิงก์ชี้เอกสารเดียว
- เปรียบเทียบ hash แบบค่าคงที่เท่าที่ library รองรับ; จำกัดอัตราการลอง token และอย่า log token/URL เต็ม
- เก็บ `SHARE_LINK_OPEN` audit event สำหรับการเปิดที่ token ผ่าน; invalid/expired/revoked ปัจจุบันได้ 404 แบบเดียวกันและไม่บันทึกเป็นการเปิดสำเร็จ
- `/api/documents` ต้อง require authentication; issue #57 เดิมถูกแทนที่ด้วยข้อกำหนดนี้และ share link เฉพาะเอกสาร

## ผลกระทบ

การรั่วไหลของฐานข้อมูลอย่างเดียวไม่เปิดใช้ลิงก์ได้ เพราะเก็บเพียง hash; แต่ลิงก์ที่รั่วระหว่างอายุยังใช้ได้จน revoke/expire จึงต้องส่งผ่านช่องทางที่เหมาะสมและไม่ใส่ token ใน analytics/referrer/logs. HTTPS, expiration, revocation, audit และการจำกัดสิทธิ์ endpoint เป็นมาตรการจำเป็น. S3 pre-signed URL ที่ออกหลังเปิดลิงก์ยังเป็น bearer credential ชั่วคราวและมีอายุสั้นกว่า share link.

## ความสอดคล้องกับ implementation

ตรวจ API และ schema ใน `docs/api-v7.md`, `backend/shareLinks.js` และ migration ก่อนปิด issue: ยืนยัน 32-byte token, hash-only storage, mandatory expiry, revoke, audit การเปิดที่ผ่าน token, read-only behavior และไม่มี guest listing. อายุปัจจุบัน default 72 ชม. ผู้สร้างเปลี่ยนได้แต่ไม่เกิน 30 วัน; ผู้ใช้ควรเลือกอายุสั้นเท่าที่จำเป็นและยกเลิกเมื่อเลิกแชร์.

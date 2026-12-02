-- =====================================================
-- DocuFlow Database Schema (AWS RDS MySQL)
-- =====================================================

-- 1. ตาราง channels (ช่องทางการรับเอกสาร)
CREATE TABLE IF NOT EXISTS channels (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 2. ตาราง document_types (ประเภทเอกสาร)
CREATE TABLE IF NOT EXISTS document_types (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. ตาราง documents (เอกสารหลัก)
CREATE TABLE IF NOT EXISTS documents (
    id INT AUTO_INCREMENT PRIMARY KEY,
    reference_no VARCHAR(50) NOT NULL UNIQUE,
    document_number VARCHAR(100) NULL,
    subject VARCHAR(255) NOT NULL,
    document_type VARCHAR(100) NOT NULL,
    sender_name VARCHAR(150) NOT NULL,
    sender_department VARCHAR(150) NULL,
    sender_contact VARCHAR(150) NULL,
    receiver_name VARCHAR(150) NULL,
    sent_date DATE NULL,
    receive_date DATE NULL,
    deadline DATE NULL,
    remarks TEXT NULL,
    receiving_channel VARCHAR(100) NOT NULL,
    status VARCHAR(50) DEFAULT 'Received',
    file_key VARCHAR(255) NULL,
    owner_id INT NULL,
    assignee_id INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_doc_assignee (assignee_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. ตาราง document_files (ไฟล์แนบเอกสาร)
CREATE TABLE IF NOT EXISTS document_files (
    id INT AUTO_INCREMENT PRIMARY KEY,
    document_id INT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_path TEXT NOT NULL,
    file_size INT NULL,
    mime_type VARCHAR(100) NULL,
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_file_doc (document_id),
    CONSTRAINT fk_file_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. ตาราง document_status_logs (ประวัติการเปลี่ยนสถานะ Workflow V3)
CREATE TABLE IF NOT EXISTS document_status_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    document_id INT NOT NULL,
    old_status VARCHAR(50) NOT NULL,
    new_status VARCHAR(50) NOT NULL,
    changed_by VARCHAR(100) NULL,
    changed_by_user_id INT NULL,
    remarks TEXT NULL,
    changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_doc_id (document_id),
    CONSTRAINT fk_status_log_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. เพิ่ม Master Data ช่องทางรับเอกสาร
INSERT IGNORE INTO channels (code, name) VALUES 
('EMAIL', 'อีเมล'),
('PAPER', 'กระดาษ / ยื่นด้วยตนเอง');

-- 7. เพิ่ม Master Data ประเภทเอกสาร 7 ประเภท
INSERT IGNORE INTO document_types (name, description) VALUES 
('เอกสารประชาสัมพันธ์', 'ใช้สำหรับแจ้งข่าวสาร หรือกิจกรรมต่าง ๆ'),
('เอกสารขออนุมัติ', 'ใช้สำหรับเสนอเรื่องเพื่อขออนุมัติ'),
('เอกสารมอบหมายงาน', 'ใช้สำหรับมอบหมายงานหรือหน้าที่'),
('เอกสารแจ้งเพื่อทราบ', 'ใช้สำหรับแจ้งข้อมูลให้ผู้รับทราบ'),
('เอกสารรอการตอบกลับ', 'ใช้สำหรับรอการยืนยันหรือการตอบกลับ'),
('เอกสารแจ้งกำหนดการ/การนัดหมาย', 'ใช้สำหรับแจ้งวัน เวลา และรายละเอียดการนัดหมาย'),
('เอกสารรายงานผล', 'ใช้สำหรับสรุปผลการดำเนินงาน');

-- 8. ตาราง roles
CREATE TABLE IF NOT EXISTS roles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    description VARCHAR(255) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. ตาราง users
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(150) NULL,
    full_name VARCHAR(150) NOT NULL,
    password VARCHAR(255) NULL,
    role VARCHAR(50) NULL,
    cognito_sub VARCHAR(100) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. ตาราง users_roles (ตารางเชื่อมความสัมพันธ์ ผู้ใช้งาน กับ บทบาท - Many-to-Many)
CREATE TABLE IF NOT EXISTS users_roles (
    user_id INT NOT NULL,
    role_id INT NOT NULL,
    PRIMARY KEY (user_id, role_id),
    CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_ur_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. ตาราง document_assignments
CREATE TABLE IF NOT EXISTS document_assignments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    document_id INT NOT NULL,
    assigned_by_user_id VARCHAR(100) NOT NULL,
    assigned_by_username VARCHAR(100) NULL,
    previous_assignee_id VARCHAR(100) NULL,
    new_assignee_id VARCHAR(100) NOT NULL,
    action_type VARCHAR(50) NOT NULL COMMENT 'ASSIGN หรือ FORWARD',
    remarks TEXT NULL,
    assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_assign_doc (document_id),
    INDEX idx_assign_new (new_assignee_id),
    CONSTRAINT fk_assign_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. ตาราง document_audit_trails (ประวัติการดำเนินการ Audit Trail ส่วนกลาง)
CREATE TABLE IF NOT EXISTS document_audit_trails (
    id INT AUTO_INCREMENT PRIMARY KEY,
    document_id INT NOT NULL,
    actor_user_id VARCHAR(100) NOT NULL,
    actor_username VARCHAR(100) NULL,
    actor_role VARCHAR(50) NULL,
    event_type VARCHAR(50) NOT NULL COMMENT 'ASSIGN, FORWARD, STATUS_CHANGE, DOCUMENT_CREATE',
    before_state JSON NULL COMMENT 'ข้อมูลก่อนการเปลี่ยนแปลง',
    after_state JSON NULL COMMENT 'ข้อมูลหลังการเปลี่ยนแปลง',
    details JSON NULL COMMENT 'รายละเอียดเพิ่มเติม เช่น หมายเหตุ เหตุผล (Sanitized)',
    ip_address VARCHAR(45) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_doc (document_id),
    INDEX idx_audit_event (event_type),
    INDEX idx_audit_actor (actor_user_id),
    INDEX idx_audit_time (created_at),
    CONSTRAINT fk_audit_document FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. เพิ่ม Master Data บทบาททั้ง 5 ตาม Role Matrix ของ V3
INSERT IGNORE INTO roles (name, description) VALUES 
('document_officer', 'เจ้าหน้าที่รับเอกสาร'),
('faculty_staff', 'อาจารย์ / เจ้าหน้าที่'),
('responsible_person', 'ผู้รับผิดชอบเรื่อง'),
('admin', 'ผู้ดูแลระบบ'),
('executive', 'ผู้บริหาร');
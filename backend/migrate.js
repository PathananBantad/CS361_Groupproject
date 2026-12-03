const { runV7Migration } = require("./database/migrations/v7");
const { runV8Migration } = require("./database/migrations/v7.2");

// รันซ้ำได้ทุกขั้น: CREATE ... IF NOT EXISTS / ตรวจ INFORMATION_SCHEMA ก่อน ALTER / seed แบบไม่ซ้ำ
// ไม่มีการ DROP หรือ RENAME column เดิม
async function runMigration(pool, log = console.log) {
    log("🚀 กำลังตรวจสอบและ Migrate โครงสร้างฐานข้อมูล DocuFlow (AWS RDS)...");

    // 0. ตาราง roles, users, users_roles (สิทธิ์และผู้ใช้งาน)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS roles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(50) NOT NULL UNIQUE,
        description VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await pool.query(`
      INSERT INTO roles (name, description) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE description = VALUES(description)
    `, ["responsible_person", "ผู้รับผิดชอบเรื่อง"]);
    log("  + Verified 'responsible_person' role in roles table");

    // Role อื่นตาม Role Matrix (INSERT IGNORE: ไม่แตะ description ของ DB ที่มีอยู่แล้ว)
    await pool.query(`
      INSERT IGNORE INTO roles (name, description) VALUES
      ('document_officer', 'เจ้าหน้าที่รับเอกสาร'),
      ('faculty_staff', 'อาจารย์ / เจ้าหน้าที่'),
      ('admin', 'ผู้ดูแลระบบ'),
      ('executive', 'ผู้บริหาร')
    `);

    // Baseline users / users_roles สำหรับ DB ว่างเท่านั้น (IF NOT EXISTS = ไม่แตะตารางเดิมบน RDS)
    // คอลัมน์ตรงกับที่ server.js / auth.js ใช้จริง: username, email, full_name, password, role, cognito_sub, is_active
    await pool.query(`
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
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users_roles (
        user_id INT NOT NULL,
        role_id INT NOT NULL,
        PRIMARY KEY (user_id, role_id),
        CONSTRAINT fk_ur_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_ur_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 1. ตาราง channels (ช่องทางการรับเอกสาร)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS channels (
        id INT AUTO_INCREMENT PRIMARY KEY,
        code VARCHAR(50) NOT NULL UNIQUE,
        name VARCHAR(100) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    // 2. ตาราง document_types (ประเภทเอกสาร)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS document_types (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    // 3. ตาราง documents (เอกสารหลัก)
    await pool.query(`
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
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `);

    // 4. ตาราง document_files (ไฟล์แนบเอกสาร)
    await pool.query(`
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
    `);

    // 5. ตาราง document_status_logs (ประวัติ Workflow V3 - รวมจาก migrate_v3.js)
    await pool.query(`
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
    `);

    // 6. เพิ่ม Master Data ช่องทางรับเอกสาร
    await pool.query(`
      INSERT IGNORE INTO channels (code, name) VALUES 
      ('EMAIL', 'อีเมล'),
      ('PAPER', 'กระดาษ / ยื่นด้วยตนเอง');
    `);

    // 7. เพิ่ม Master Data ประเภทเอกสาร 7 ประเภท
    // document_types.name ไม่มี UNIQUE จึงใช้ INSERT IGNORE ไม่ได้ (เดิมรันซ้ำแล้วได้แถวซ้ำ)
    // ใส่เฉพาะชื่อที่ยังไม่มี เพื่อให้รันซ้ำได้โดยไม่ต้องเพิ่ม UNIQUE ให้ข้อมูลเดิมที่อาจซ้ำอยู่แล้ว
    const documentTypes = [
      ['เอกสารประชาสัมพันธ์', 'ใช้สำหรับแจ้งข่าวสาร หรือกิจกรรมต่าง ๆ'],
      ['เอกสารขออนุมัติ', 'ใช้สำหรับเสนอเรื่องเพื่อขออนุมัติ'],
      ['เอกสารมอบหมายงาน', 'ใช้สำหรับมอบหมายงานหรือหน้าที่'],
      ['เอกสารแจ้งเพื่อทราบ', 'ใช้สำหรับแจ้งข้อมูลให้ผู้รับทราบ'],
      ['เอกสารรอการตอบกลับ', 'ใช้สำหรับรอการยืนยันหรือการตอบกลับ'],
      ['เอกสารแจ้งกำหนดการ/การนัดหมาย', 'ใช้สำหรับแจ้งวัน เวลา และรายละเอียดการนัดหมาย'],
      ['เอกสารรายงานผล', 'ใช้สำหรับสรุปผลการดำเนินงาน']
    ];
    for (const [name, description] of documentTypes) {
      await pool.query(
        `INSERT INTO document_types (name, description)
         SELECT ?, ? FROM DUAL
         WHERE NOT EXISTS (SELECT 1 FROM document_types WHERE name = ?)`,
        [name, description, name]
      );
    }

    // 8. ตรวจสอบและเพิ่ม assignee_id ในตาราง documents
    try {
      const [colRows] = await pool.query(`
        SELECT COUNT(*) as cnt
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'documents'
          AND COLUMN_NAME = 'assignee_id'
      `);
      if (colRows[0].cnt === 0) {
        await pool.query(`
          ALTER TABLE documents
          ADD COLUMN assignee_id INT NULL,
          ADD INDEX idx_doc_assignee (assignee_id)
        `);
        log("  + Added assignee_id column to documents table");
      }
    } catch (colErr) {
      console.warn("  ! Note on assignee_id column:", colErr.message);
    }

    // 8.1 document_files.file_hash (SHA-256 hex) ใช้ตรวจไฟล์ซ้ำใน server.js findDuplicateFileHash
    const [hashCol] = await pool.query(`
      SELECT COUNT(*) AS cnt
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'document_files'
        AND COLUMN_NAME = 'file_hash'
    `);
    if (Number(hashCol[0].cnt) === 0) {
      await pool.query(`
        ALTER TABLE document_files
        ADD COLUMN file_hash CHAR(64) NULL,
        ADD INDEX idx_file_hash (file_hash)
      `);
      log("  + Added file_hash column to document_files table");
    }

    // 9. ตาราง document_assignments (การมอบหมายและการส่งต่อเอกสาร)
    await pool.query(`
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
    `);

    // 10. ตาราง document_audit_trails (บันทึก Audit Trail ส่วนกลาง - ครบถ้วนตามมาตรฐานความมั่นคงปลอดภัย)
    await pool.query(`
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
    `);

    // 11. Trigger ป้องกันการแก้ไข (UPDATE) และการลบ (DELETE) บนตาราง document_audit_trails
    // เพื่อให้ประวัติเป็น Append-Only อย่างแท้จริง (Immutability & Tamper Protection)
    try {
      await pool.query("DROP TRIGGER IF EXISTS prevent_audit_trail_update");
      await pool.query(`
        CREATE TRIGGER prevent_audit_trail_update
        BEFORE UPDATE ON document_audit_trails
        FOR EACH ROW
        BEGIN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Audit trail records are immutable and cannot be updated.';
        END;
      `);
      await pool.query("DROP TRIGGER IF EXISTS prevent_audit_trail_delete");
      await pool.query(`
        CREATE TRIGGER prevent_audit_trail_delete
        BEFORE DELETE ON document_audit_trails
        FOR EACH ROW
        BEGIN
            SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Audit trail records are immutable and cannot be deleted.';
        END;
      `);
      log("  + Immutability triggers (UPDATE + DELETE) on document_audit_trails active");
    } catch (trigErr) {
      console.warn("  ! Note on trigger creation:", trigErr.message);
    }

    // 12. V7: share link, pins, seen_at, หัวหน้าสาขา, index ของ Inbox (ดู docs/ERD-V7.md)
    await runV7Migration(pool, log);

    // 13. V8: หนังสือราชการผ่านผู้รับผิดชอบเรื่องก่อนหัวหน้าสาขา (SCREENING)
    await runV8Migration(pool, log);

    log("✅ ตรวจสอบและสร้างโครงสร้างตารางทุกส่วน (รวม Audit Trail, Workflow V3 และ V7) สำเร็จเรียบร้อย!");
    const [tables] = await pool.query("SHOW TABLES");
    log("📋 รายการตารางทั้งหมดในฐานข้อมูล:", tables.map(t => Object.values(t)[0]));
}

module.exports = { runMigration };

if (require.main === module) {
  const pool = require("./db");
  runMigration(pool)
    .then(() => process.exit(0))
    .catch(err => {
      console.error("❌ เกิดข้อผิดพลาดในการ Migrate:", err.message);
      process.exit(1);
    });
}
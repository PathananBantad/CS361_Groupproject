// =====================================================
// V8 Schema Migration: หนังสือราชการผ่านผู้รับผิดชอบเรื่องก่อนถึงหัวหน้าสาขา
// -----------------------------------------------------
// เพิ่มค่า SCREENING ต่อท้าย ENUM documents.review_state และขยาย CHECK ให้ตรงกัน
// รันซ้ำได้ และไม่เปลี่ยนข้อมูลเดิม (เอกสาร PENDING/DIRECTED/RETURNED/DONE คงสถานะเดิม)
// ต้องรันก่อน deploy backend ที่ลงทะเบียนหนังสือราชการเป็น SCREENING
// =====================================================
const { REVIEW_STATES: V7_REVIEW_STATES, getColumn } = require("./v7");

const REVIEW_STATES = [...V7_REVIEW_STATES, "SCREENING"];

async function runV8Migration(db, log = console.log) {
    log("🧩 V8 migration ...");
    const values = REVIEW_STATES.map(state => `'${state}'`).join(",");
    const column = await getColumn(db, "documents", "review_state");
    if (!column) throw new Error("V8 migration requires documents.review_state (run V7 first)");

    if (!column.COLUMN_TYPE.includes("'SCREENING'")) {
        // คำสั่งเดียว: ไม่มีช่วงที่ ENUM กับ CHECK ไม่ตรงกัน
        await db.query(`
            ALTER TABLE documents
                DROP CHECK chk_doc_review_state,
                MODIFY COLUMN review_state ENUM(${values}) NULL DEFAULT NULL
                    COMMENT 'NULL = ไม่เข้าขั้นหัวหน้าสาขา; SCREENING/PENDING/DIRECTED/RETURNED/DONE (ADR #71)',
                ADD CONSTRAINT chk_doc_review_state CHECK (review_state IS NULL OR review_state IN (${values}))
        `);
        log("  + Added documents.review_state value SCREENING");
    }
    log("  ✓ V8 migration done");
}

module.exports = { runV8Migration, REVIEW_STATES };

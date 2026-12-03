// =====================================================
// #79 ขั้นหัวหน้าสาขาสำหรับหนังสือราชการ (ADR #71, สเปก docs/api-v7.md)
// -----------------------------------------------------
// ลงทะเบียน is_official=1 ──► SCREENING ──(ผู้รับผิดชอบเรื่องส่งหัวหน้า)──► PENDING
// PENDING ──(หัวหน้าสั่งการ)──► DIRECTED ──(ผู้รับผิดชอบเรื่องแจกจ่าย)──► DONE
//    ▲   └──(หัวหน้าส่งกลับ)──► RETURNED
//    └──(ผู้รับผิดชอบเรื่องส่งใหม่)──┘
// - เอกสารทั่วไป (is_official=0) review_state = NULL และไม่ผ่านโมดูลนี้
// - ทุกการเปลี่ยนสถานะทำใน transaction เดียว + ล็อกแถวเอกสาร (SELECT ... FOR UPDATE)
//   แล้ว UPDATE แบบมีเงื่อนไขสถานะเดิมอีกชั้น: กดซ้ำ / 2 คนพร้อมกัน คนที่สองได้ 409 ไม่เกิดแถวซ้ำ
// - เลขอ้างอิงเดิมตลอด: ส่งกลับ/ส่งใหม่เปลี่ยนแค่ review_state ของแถวเอกสารเดิม
// =====================================================
const express = require("express");
const { REVIEW_STATES } = require("./database/migrations/v7.2");

const TEXT_MAX_LENGTH = 2000;

// event ที่ทำให้เอกสารเข้าสถานะ PENDING (ใช้คำนวณ submitted_at)
const PENDING_ENTRY_EVENTS = ["HEAD_REVIEW_REQUESTED", "RESUBMITTED"];

// คำสั่งการล่าสุดของเอกสาร (ใช้ร่วมใน list / detail / head queue) — ต้องมี alias d = documents
// JOIN เฉพาะแถวล่าสุด (MAX id) จึงไม่ทำให้ได้เอกสารซ้ำ
const HEAD_REVIEW_COLUMNS = `
    hr.id AS head_review_id,
    hr.decision AS head_review_decision,
    hr.assignee_id AS head_review_assignee_id,
    COALESCE(hr_assignee.full_name, hr_assignee.username) AS head_review_assignee_name,
    hr.note AS head_review_note,
    hr.reason AS head_review_reason,
    COALESCE(hr_head.full_name, hr_head.username) AS head_review_head_name,
    hr.created_at AS head_review_created_at`;

const HEAD_REVIEW_JOIN = `
    LEFT JOIN document_head_reviews hr ON hr.id = (
        SELECT MAX(hr2.id) FROM document_head_reviews hr2 WHERE hr2.document_id = d.id
    )
    LEFT JOIN users hr_assignee ON hr_assignee.id = hr.assignee_id
    LEFT JOIN users hr_head ON hr_head.id = hr.head_id`;

const HEAD_REVIEW_KEYS = {
    head_review_id: "id",
    head_review_decision: "decision",
    head_review_assignee_id: "assignee_id",
    head_review_assignee_name: "assignee_name",
    head_review_note: "note",
    head_review_reason: "reason",
    head_review_head_name: "head_name",
    head_review_created_at: "created_at"
};

// แยกคอลัมน์ head_review_* ออกจากแถว แล้วคืน { row, headReview } ตามรูปแบบ head_review object ในสเปก
// (ครบทุก key เสมอ ไม่มีค่าให้เป็น null; ยังไม่เคยพิจารณาเลย = null ทั้ง object)
function splitHeadReview(row) {
    const rest = { ...row };
    const review = {};
    for (const [column, key] of Object.entries(HEAD_REVIEW_KEYS)) {
        review[key] = rest[column] ?? null;
        delete rest[column];
    }
    if (review.id == null) return { row: rest, headReview: null };
    review.id = Number(review.id);
    review.assignee_id = review.assignee_id == null ? null : Number(review.assignee_id);
    return { row: rest, headReview: review };
}

function withHeadReview(row) {
    const { row: rest, headReview } = splitHeadReview(row);
    return { ...rest, head_review: headReview };
}

function isOfficial(document) {
    return Number(document?.is_official || 0) === 1;
}

// ค่า is_official จาก body: รับ boolean (สเปก) และ 1/0, "true"/"false" (จาก form) ไม่ส่ง = false
function parseIsOfficial(value) {
    if (value === undefined || value === null || value === "") return { value: false };
    if (value === true || value === 1 || value === "1" || value === "true") return { value: true };
    if (value === false || value === 0 || value === "0" || value === "false") return { value: false };
    return { error: "is_official must be a boolean" };
}

// ข้อความจากผู้ใช้: ตัดช่องว่าง, กัน HTML tag แบบเดียวกับ sanitizeInput ของ server.js, จำกัดความยาว
function cleanText(value) {
    if (value === undefined || value === null) return { value: null };
    if (typeof value !== "string") return { error: "must be a string" };
    const text = value.replace(/</g, "&lt;").replace(/>/g, "&gt;").trim();
    if (text.length > TEXT_MAX_LENGTH) return { error: `must not exceed ${TEXT_MAX_LENGTH} characters` };
    return { value: text || null };
}

function parsePositiveInt(value) {
    const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    return /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

class HeadReviewError extends Error {
    constructor(status, code, message, extra = {}) {
        super(message);
        this.status = status;
        this.code = code;
        this.extra = extra;
    }
}

function sendHeadReviewError(res, error) {
    return res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
}

// กติกา 409 ตอนแจกจ่าย (POST /assign และ /forward) — เรียกภายใต้ row lock ของเอกสาร
// คืน { distribute: true, headReview } เมื่อการมอบหมายนี้คือการแจกจ่ายตามคำสั่งการ (ต้องตั้ง DONE หลังสำเร็จ)
// admin ไม่ได้รับการยกเว้น; หลัง DONE แล้วเอกสารกลับไปทำงานแบบเดิม (ผู้รับส่งต่อได้ตามปกติ)
async function assertOfficialDistribution(db, document, targetAssigneeId) {
    if (!isOfficial(document) || document.review_state === "DONE") return { distribute: false };

    if (document.review_state !== "DIRECTED") {
        throw new HeadReviewError(409, "HEAD_REVIEW_REQUIRED",
            "หนังสือราชการต้องผ่านการสั่งการของหัวหน้าสาขาก่อน",
            { review_state: document.review_state || null });
    }

    const [rows] = await db.query(
        `SELECT id, decision, assignee_id FROM document_head_reviews
         WHERE document_id = ? ORDER BY id DESC LIMIT 1`,
        [document.id]
    );
    const latest = rows[0];
    if (!latest || latest.decision !== "DIRECTED" || latest.assignee_id == null) {
        throw new HeadReviewError(409, "HEAD_REVIEW_REQUIRED",
            "หนังสือราชการต้องผ่านการสั่งการของหัวหน้าสาขาก่อน",
            { review_state: document.review_state });
    }
    if (targetAssigneeId == null || String(latest.assignee_id) !== String(targetAssigneeId)) {
        throw new HeadReviewError(409, "HEAD_REVIEW_ASSIGNEE_MISMATCH",
            "ต้องแจกจ่ายให้ผู้รับที่หัวหน้าสาขาสั่งการเท่านั้น",
            { review_state: document.review_state, directed_assignee_id: Number(latest.assignee_id) });
    }
    return { distribute: true, headReview: latest };
}

// หลังแจกจ่ายสำเร็จ (ใน transaction เดียวกับ assign/forward): DIRECTED → DONE + Audit DISTRIBUTED
async function completeOfficialDistribution(db, { document, headReview, assigneeId, actionType, actor, audit }) {
    const [result] = await db.query(
        "UPDATE documents SET review_state = 'DONE' WHERE id = ? AND review_state = 'DIRECTED'",
        [document.id]
    );
    if (Number(result.affectedRows) !== 1) {
        // ไม่ควรเกิดเพราะถือ row lock อยู่ — กันไว้เพื่อไม่ให้แจกจ่ายซ้ำ
        throw new HeadReviewError(409, "INVALID_REVIEW_STATE", "สถานะเอกสารเปลี่ยนแล้ว กรุณารีเฟรช");
    }
    await audit.recordAuditEvent({
        documentId: document.id,
        actorUserId: actor.actorUserId,
        actorUsername: actor.actorUsername,
        actorRole: actor.actorRole,
        eventType: audit.AUDIT_EVENTS.DISTRIBUTED,
        beforeState: { review_state: "DIRECTED", assignee_id: document.assignee_id ?? null },
        afterState: { review_state: "DONE", assignee_id: assigneeId },
        details: { head_review_id: headReview.id, assignee_id: assigneeId, action_type: actionType },
        ipAddress: actor.ipAddress,
        connection: db
    });
}

function createHeadReviewRouter({
    pool, requireAuth, loadUserRole, requireAction, canAccessDocument, assigneeRoles, audit
}) {
    const router = express.Router();
    const { AUDIT_EVENTS, recordAuditEvent, extractServerActor } = audit;
    const rolesOf = req => (req.userRoles || [req.userRole]).map(r => String(r || "").trim().toLowerCase());

    async function loadHeadReview(db, reviewId) {
        const [rows] = await db.query(
            `SELECT ${HEAD_REVIEW_COLUMNS}
             FROM document_head_reviews hr
             LEFT JOIN users hr_assignee ON hr_assignee.id = hr.assignee_id
             LEFT JOIN users hr_head ON hr_head.id = hr.head_id
             WHERE hr.id = ?`,
            [reviewId]
        );
        return rows[0] ? splitHeadReview(rows[0]).headReview : null;
    }

    // ล็อกแถวเอกสารแล้วตรวจสถานะ — คำขอที่มาทีหลังจะรอ lock แล้วเห็นสถานะใหม่ (409)
    async function lockOfficialDocument(db, req, documentId, action, expectedState) {
        const [rows] = await db.query(
            `SELECT id, reference_no, is_official, review_state, assignee_id, status
             FROM documents WHERE id = ? FOR UPDATE`,
            [documentId]
        );
        const document = rows[0];
        if (!document) throw new HeadReviewError(404, "DOCUMENT_NOT_FOUND", "ไม่พบเอกสาร");
        if (!canAccessDocument({ roles: req.userRoles || [req.userRole], userId: req.userId, document, action }) ||
            document.review_state !== expectedState) {
            throw new HeadReviewError(409, "INVALID_REVIEW_STATE",
                isOfficial(document)
                    ? `เอกสารนี้ไม่อยู่ในสถานะ ${expectedState}`
                    : "เอกสารนี้ไม่ใช่หนังสือราชการ จึงไม่ต้องผ่านหัวหน้าสาขา",
                { review_state: document.review_state || null });
        }
        return document;
    }

    async function inTransaction(work) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const result = await work(connection);
            await connection.commit();
            return result;
        } catch (error) {
            try { await connection.rollback(); } catch (rollbackError) {
                console.error("Head review rollback failed:", rollbackError);
            }
            throw error;
        } finally {
            connection.release();
        }
    }

    function handleError(res, error, label) {
        if (error instanceof HeadReviewError) return sendHeadReviewError(res, error);
        console.error(`${label} error:`, error);
        return res.status(500).json({ error: "เกิดข้อผิดพลาดในขั้นหัวหน้าสาขา", code: "HEAD_REVIEW_FAILED" });
    }

    // ---------- คิวของหัวหน้าสาขา ----------
    router.get("/api/head/reviews", requireAuth, loadUserRole, async (req, res) => {
        try {
            const roles = rolesOf(req);
            if (!roles.some(r => ["branch_head", "admin"].includes(r))) {
                return res.status(403).json({ error: "Forbidden", code: "FORBIDDEN" });
            }
            const rawState = req.query.state;
            if (Array.isArray(rawState) || (rawState !== undefined && typeof rawState !== "string")) {
                return res.status(400).json({ error: "Invalid state", code: "INVALID_QUERY" });
            }
            const state = rawState === undefined || rawState === "" ? "PENDING" : rawState.trim().toUpperCase();
            if (!REVIEW_STATES.includes(state)) {
                return res.status(400).json({ error: "Invalid state", code: "INVALID_QUERY" });
            }

            const eventPlaceholders = PENDING_ENTRY_EVENTS.map(() => "?").join(", ");
            const [rows] = await pool.query(
                `SELECT d.id, d.reference_no, d.subject, d.document_type, d.sender_name,
                        d.receive_date, d.deadline, d.review_state,
                        COALESCE((
                            SELECT MAX(at.created_at) FROM document_audit_trails at
                            WHERE at.document_id = d.id AND at.event_type IN (${eventPlaceholders})
                        ), d.created_at) AS submitted_at,
                        ${HEAD_REVIEW_COLUMNS}
                 FROM documents d
                 ${HEAD_REVIEW_JOIN}
                 WHERE d.is_official = 1 AND d.review_state = ?
                 ORDER BY submitted_at ASC, d.id ASC`,
                [...PENDING_ENTRY_EVENTS, state]
            );
            const data = rows.map(withHeadReview);

            // รายชื่อผู้รับที่หัวหน้าเลือกได้ (กติกาเดียวกับตอนตรวจ assignee_id ใน POST /head-review)
            // frontend หน้า head-reviews อ่าน recipients จาก response นี้ไปเติม dropdown
            const [recipients] = await pool.query(
                `SELECT DISTINCT u.id, u.username, u.full_name
                 FROM users u
                 JOIN users_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
                 WHERE u.is_active = 1 AND r.name COLLATE utf8mb4_general_ci IN (?)
                 ORDER BY u.full_name, u.username`,
                [assigneeRoles]
            );
            return res.json({ data, total: data.length, recipients });
        } catch (error) {
            return handleError(res, error, "Head review queue");
        }
    });

    // ---------- หัวหน้าสาขาสั่งการ / ส่งกลับ ----------
    router.post("/api/documents/:id/head-review", requireAuth, loadUserRole, requireAction("head_review"),
        async (req, res) => {
            const documentId = parsePositiveInt(req.params.id);
            if (!documentId) {
                return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง", code: "INVALID_DOCUMENT_ID" });
            }
            const body = req.body || {};
            const decision = body.decision;
            let assigneeId = null;
            let note = null;
            let reason = null;

            if (decision === "DIRECTED") {
                assigneeId = parsePositiveInt(body.assignee_id);
                if (!assigneeId) {
                    return res.status(400).json({ error: "กรุณาเลือกผู้รับ 1 คน", code: "INVALID_DECISION" });
                }
                const cleanNote = cleanText(body.note);
                if (cleanNote.error) {
                    return res.status(400).json({ error: `note ${cleanNote.error}`, code: "INVALID_NOTE" });
                }
                note = cleanNote.value;
            } else if (decision === "RETURNED") {
                const cleanReason = cleanText(body.reason);
                if (cleanReason.error || !cleanReason.value) {
                    return res.status(400).json({
                        error: cleanReason.error ? `reason ${cleanReason.error}` : "การส่งกลับต้องระบุเหตุผล",
                        code: "INVALID_DECISION"
                    });
                }
                reason = cleanReason.value;
            } else {
                return res.status(400).json({ error: "decision ต้องเป็น DIRECTED หรือ RETURNED", code: "INVALID_DECISION" });
            }

            const actor = extractServerActor(req);
            try {
                const reviewId = await inTransaction(async connection => {
                    const document = await lockOfficialDocument(connection, req, documentId, "head_review", "PENDING");

                    let assignee = null;
                    if (decision === "DIRECTED") {
                        const [assigneeRows] = await connection.query(
                            `SELECT DISTINCT u.id, u.username, u.full_name FROM users u
                             JOIN users_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
                             WHERE u.id = ? AND u.is_active = 1 AND r.name COLLATE utf8mb4_general_ci IN (?)
                             LIMIT 1`,
                            [assigneeId, assigneeRoles]
                        );
                        assignee = assigneeRows[0];
                        if (!assignee) {
                            throw new HeadReviewError(400, "INVALID_ASSIGNEE",
                                "ไม่พบผู้รับที่ใช้งานอยู่และรับมอบหมายเอกสารได้");
                        }
                    }

                    const [insert] = await connection.query(
                        `INSERT INTO document_head_reviews (document_id, head_id, decision, assignee_id, note, reason)
                         VALUES (?, ?, ?, ?, ?, ?)`,
                        [documentId, req.userId, decision, assigneeId, note, reason]
                    );
                    const [update] = await connection.query(
                        "UPDATE documents SET review_state = ? WHERE id = ? AND review_state = 'PENDING'",
                        [decision, documentId]
                    );
                    if (Number(update.affectedRows) !== 1) {
                        throw new HeadReviewError(409, "INVALID_REVIEW_STATE", "เอกสารนี้ไม่อยู่ในสถานะ PENDING");
                    }

                    await recordAuditEvent({
                        documentId,
                        actorUserId: actor.actorUserId,
                        actorUsername: actor.actorUsername,
                        actorRole: actor.actorRole,
                        eventType: decision === "DIRECTED" ? AUDIT_EVENTS.HEAD_DIRECTED : AUDIT_EVENTS.HEAD_RETURNED,
                        beforeState: { review_state: document.review_state },
                        afterState: { review_state: decision },
                        details: {
                            head_review_id: insert.insertId,
                            reference_no: document.reference_no,
                            assignee_id: assigneeId,
                            assignee_name: assignee ? (assignee.full_name || assignee.username) : null,
                            note,
                            reason
                        },
                        ipAddress: actor.ipAddress,
                        connection
                    });
                    return insert.insertId;
                });

                return res.status(201).json({
                    document_id: documentId,
                    review_state: decision,
                    head_review: await loadHeadReview(pool, reviewId)
                });
            } catch (error) {
                return handleError(res, error, "Head review");
            }
        });

    // ---------- ผู้รับผิดชอบเรื่องส่งหนังสือราชการใหม่ให้หัวหน้าสาขา ----------
    router.post("/api/documents/:id/submit-head", requireAuth, loadUserRole, requireAction("submit_head"),
        async (req, res) => {
            const documentId = parsePositiveInt(req.params.id);
            if (!documentId) {
                return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง", code: "INVALID_DOCUMENT_ID" });
            }
            const cleanNote = cleanText(req.body?.note);
            if (cleanNote.error) {
                return res.status(400).json({ error: `note ${cleanNote.error}`, code: "INVALID_NOTE" });
            }

            const actor = extractServerActor(req);
            try {
                const document = await inTransaction(async connection => {
                    const doc = await lockOfficialDocument(connection, req, documentId, "submit_head", "SCREENING");
                    const [update] = await connection.query(
                        "UPDATE documents SET review_state = 'PENDING' WHERE id = ? AND review_state = 'SCREENING'",
                        [documentId]
                    );
                    if (Number(update.affectedRows) !== 1) {
                        throw new HeadReviewError(409, "INVALID_REVIEW_STATE", "เอกสารนี้ไม่อยู่ในสถานะ SCREENING");
                    }
                    await recordAuditEvent({
                        documentId,
                        actorUserId: actor.actorUserId,
                        actorUsername: actor.actorUsername,
                        actorRole: actor.actorRole,
                        eventType: AUDIT_EVENTS.HEAD_REVIEW_REQUESTED,
                        beforeState: { review_state: "SCREENING" },
                        afterState: { review_state: "PENDING" },
                        details: { reference_no: doc.reference_no, note: cleanNote.value },
                        ipAddress: actor.ipAddress,
                        connection
                    });
                    return doc;
                });

                return res.json({
                    document_id: documentId,
                    reference_no: document.reference_no,
                    review_state: "PENDING"
                });
            } catch (error) {
                return handleError(res, error, "Submit to head");
            }
        });

    // ---------- ผู้รับผิดชอบเรื่องส่งให้หัวหน้าพิจารณาใหม่ (เลขอ้างอิงเดิม) ----------
    router.post("/api/documents/:id/resubmit", requireAuth, loadUserRole, requireAction("resubmit"),
        async (req, res) => {
            const documentId = parsePositiveInt(req.params.id);
            if (!documentId) {
                return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง", code: "INVALID_DOCUMENT_ID" });
            }
            const cleanNote = cleanText(req.body?.note);
            if (cleanNote.error || !cleanNote.value) {
                return res.status(400).json({
                    error: cleanNote.error ? `note ${cleanNote.error}` : "กรุณาระบุว่าแก้ไขอะไรก่อนส่งใหม่",
                    code: "INVALID_NOTE"
                });
            }

            const actor = extractServerActor(req);
            try {
                const document = await inTransaction(async connection => {
                    const doc = await lockOfficialDocument(connection, req, documentId, "resubmit", "RETURNED");
                    const [update] = await connection.query(
                        "UPDATE documents SET review_state = 'PENDING' WHERE id = ? AND review_state = 'RETURNED'",
                        [documentId]
                    );
                    if (Number(update.affectedRows) !== 1) {
                        throw new HeadReviewError(409, "INVALID_REVIEW_STATE", "เอกสารนี้ไม่อยู่ในสถานะ RETURNED");
                    }
                    const [returnedRows] = await connection.query(
                        `SELECT id, reason FROM document_head_reviews
                         WHERE document_id = ? AND decision = 'RETURNED' ORDER BY id DESC LIMIT 1`,
                        [documentId]
                    );
                    await recordAuditEvent({
                        documentId,
                        actorUserId: actor.actorUserId,
                        actorUsername: actor.actorUsername,
                        actorRole: actor.actorRole,
                        eventType: AUDIT_EVENTS.RESUBMITTED,
                        beforeState: { review_state: "RETURNED" },
                        afterState: { review_state: "PENDING" },
                        details: {
                            reference_no: doc.reference_no,
                            note: cleanNote.value,
                            returned_head_review_id: returnedRows[0]?.id ?? null,
                            returned_reason: returnedRows[0]?.reason ?? null
                        },
                        ipAddress: actor.ipAddress,
                        connection
                    });
                    return doc;
                });

                return res.json({
                    document_id: documentId,
                    reference_no: document.reference_no,
                    review_state: "PENDING"
                });
            } catch (error) {
                return handleError(res, error, "Resubmit");
            }
        });

    // ---------- ตัวเลขบน navbar ----------
    // ทุก key ส่งเสมอ (role ที่ไม่เกี่ยวข้องได้ 0)
    router.get("/api/me/pending-counts", requireAuth, loadUserRole, async (req, res) => {
        try {
            const roles = rolesOf(req);
            const isHead = roles.some(r => ["branch_head", "admin"].includes(r));
            const isResponsible = roles.some(r => ["responsible_person", "admin"].includes(r));

            const [[inbox]] = await pool.query(
                `SELECT COUNT(*) AS cnt
                 FROM documents d
                 JOIN document_assignments a ON a.id = (
                     SELECT MAX(a2.id) FROM document_assignments a2
                     WHERE a2.document_id = d.id AND a2.new_assignee_id = ?
                 )
                 WHERE d.assignee_id = ? AND a.seen_at IS NULL`,
                [String(req.userId), req.userId]
            );

            const counts = { inbox_new: Number(inbox?.cnt || 0), head_pending: 0, to_submit: 0, to_distribute: 0, returned: 0 };
            if (isHead || isResponsible) {
                const [[review]] = await pool.query(
                    `SELECT
                        COALESCE(SUM(review_state = 'SCREENING'), 0) AS screening,
                        COALESCE(SUM(review_state = 'PENDING'), 0) AS pending,
                        COALESCE(SUM(review_state = 'DIRECTED'), 0) AS directed,
                        COALESCE(SUM(review_state = 'RETURNED'), 0) AS returned
                     FROM documents
                     WHERE is_official = 1 AND review_state IN ('SCREENING', 'PENDING', 'DIRECTED', 'RETURNED')`
                );
                if (isHead) counts.head_pending = Number(review?.pending || 0);
                if (isResponsible) {
                    counts.to_submit = Number(review?.screening || 0);
                    counts.to_distribute = Number(review?.directed || 0);
                    counts.returned = Number(review?.returned || 0);
                }
            }
            return res.json(counts);
        } catch (error) {
            return handleError(res, error, "Pending counts");
        }
    });

    return router;
}

module.exports = {
    HEAD_REVIEW_COLUMNS,
    HEAD_REVIEW_JOIN,
    HeadReviewError,
    sendHeadReviewError,
    splitHeadReview,
    withHeadReview,
    isOfficial,
    parseIsOfficial,
    assertOfficialDistribution,
    completeOfficialDistribution,
    createHeadReviewRouter
};

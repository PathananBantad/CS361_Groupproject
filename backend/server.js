require("dotenv").config({
    path: require("path").resolve(__dirname, "../.env")
});
require("dotenv").config({
    path: require("path").resolve(__dirname, ".env")
});

const express = require("express");
const cors = require("cors");
const pool = require("./db");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const sessionMiddleware = require("./session");
const authRouter = require("./auth");
const { requireCognitoAuth } = require("./cognito-auth");
const { getCorsAllowedOrigins } = require("./config");
const {
    ROLES: DOCUMENT_ROLES,
    requireAction,
    canPerformAction,
    canAccessDocument,
    mapCognitoGroupsToRoles,
    resolvePrimaryRole
} = require("./documentAuthorization");

const {
    AUDIT_EVENTS,
    extractServerActor,
    recordAuditEvent,
    getAuditTrailByDocumentId,
    queryAuditTrails
} = require("./auditTrail");
const { createShareLinkRouter } = require("./shareLinks");
const {
    FOR_INFO_TYPES,
    buildInboxOrderBy,
    parseInboxQuery,
    inboxFields
} = require("./inboxPriority");
const {
    HEAD_REVIEW_COLUMNS,
    HEAD_REVIEW_JOIN,
    HeadReviewError,
    sendHeadReviewError,
    withHeadReview,
    parseIsOfficial,
    assertOfficialDistribution,
    completeOfficialDistribution,
    createHeadReviewRouter
} = require("./headReview");


async function loadUserRole(req, res, next) {
    if (!req.auth?.sub) {
        return res.status(401).json({
            error: "Authentication required"
        });
    }

    const cognitoSub = String(req.auth.sub).trim();
    const username = String(req.auth.username || "").trim().toLowerCase();
    if (!username) {
        return res.status(403).json({
            error: "No authorized role found for this user"
        });
    }

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();


        let user = null;

        // 1. ค้นหาด้วย Cognito Sub ก่อน
        // ถ้าพบหลายบัญชี ให้เลือกบัญชีที่ username ไม่ใช่ Cognito Sub
        const [subRows] = await connection.execute(
            `SELECT id, username, full_name, cognito_sub, role
             FROM users
             WHERE cognito_sub = ?
               AND is_active = 1
             ORDER BY (username = ?) ASC, id ASC
             LIMIT 1
             FOR UPDATE`,
            [cognitoSub, cognitoSub]
        );

        if (subRows.length > 0) {
            user = subRows[0];
        }

        // 2. ถ้าไม่พบ Cognito Sub ให้ค้นหาจาก Username
        if (!user) {
            const [usernameRows] = await connection.execute(
                `SELECT id, username, full_name, cognito_sub, role
                 FROM users
                 WHERE username = ?
                   AND is_active = 1
                 LIMIT 1
                 FOR UPDATE`,
                [username]
            );

            if (usernameRows.length > 0) {
                user = usernameRows[0];

                // ป้องกันการนำ Cognito Sub ไปผูกกับบัญชีที่มี Sub คนละค่า
                if (user.cognito_sub && user.cognito_sub !== cognitoSub) {
                    await connection.rollback();
                    return res.status(409).json({
                        error: "This username is already linked to another Cognito account"
                    });
                }

                await connection.execute(
                    `UPDATE users
                     SET cognito_sub = ?
                     WHERE id = ?`,
                    [cognitoSub, user.id]
                );

                user.cognito_sub = cognitoSub;
            }
        }

        // 3. ถ้าไม่มีบัญชีเดิมจริง ๆ จึงสร้างบัญชีใหม่
        if (!user) {
            const mappedRoles = mapCognitoGroupsToRoles(
                req.auth.groups || []
            );
            if (mappedRoles.length === 0) {
                await connection.rollback();
                return res.status(403).json({
                    error: "No authorized role found for this user"
                });
            }

            const assignedRole = resolvePrimaryRole(mappedRoles);

            const [roleRows] = await connection.execute(
                `SELECT id, name
                 FROM roles
                 WHERE name = ?
                 LIMIT 1`,
                [assignedRole]
            );

            if (roleRows.length === 0) {
                await connection.rollback();
                return res.status(403).json({
                    error: "Configured role does not exist"
                });
            }

            const [insertResult] = await connection.execute(
                `INSERT INTO users
                    (username, password, role, cognito_sub, is_active, full_name)
                 VALUES (?, 'COGNITO_AUTH', ?, ?, 1, ?)`,
                [username, assignedRole, cognitoSub, username]
            );

            user = {
                id: insertResult.insertId,
                username,
                full_name: username,
                cognito_sub: cognitoSub,
                role: assignedRole
            };
        }

        // 4. ตรวจสอบ Role Mapping ของ User ที่เลือก
        const [existingRoleRows] = await connection.execute(
            `SELECT r.id, r.name
             FROM users_roles ur
             JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id = ?`,
            [user.id]
        );

        let roles = [
            ...new Set(
                existingRoleRows
                    .map(row => String(row.name || "").trim().toLowerCase())
                    .filter(role => DOCUMENT_ROLES.includes(role))
            )
        ];

        const mappedRoles = mapCognitoGroupsToRoles(req.auth.groups || []);

        // Older ResponsiblePerson accounts were provisioned as faculty_staff.
        // Clean up faculty_staff if user has responsible_person in Cognito and was not explicitly assigned faculty_staff.
        if (mappedRoles.includes("responsible_person") &&
            !mappedRoles.includes("faculty_staff") &&
            roles.includes("faculty_staff") && roles.length === 1) {
            await connection.execute(
                "DELETE ur FROM users_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.name = 'faculty_staff'",
                [user.id]
            );
            roles = roles.filter(role => role !== "faculty_staff");
        }

        // 5. ซิงค์ mappedRoles จาก Cognito ลงใน users_roles เพื่อให้อ่าน role จาก Cognito และ DB ตรงกัน
        if (mappedRoles.length > 0) {
            for (const rName of mappedRoles) {
                if (!roles.includes(rName)) {
                    const [roleRows] = await connection.execute(
                        `SELECT id, name FROM roles WHERE name = ? LIMIT 1`,
                        [rName]
                    );
                    if (roleRows.length > 0) {
                        await connection.execute(
                            `INSERT IGNORE INTO users_roles (user_id, role_id) VALUES (?, ?)`,
                            [user.id, roleRows[0].id]
                        );
                        roles.push(rName);
                    }
                }
            }
        }

        // ถ้ายังไม่มี Mapping ใน DB และไม่มีจาก Cognito ให้ใส่ fallback role
        if (roles.length === 0) {
            const fallbackRole = String(user.role || "").trim().toLowerCase();
            if (!DOCUMENT_ROLES.includes(fallbackRole)) {
                await connection.rollback();
                return res.status(403).json({
                    error: "No authorized role found for this user"
                });
            }

            const [roleRows] = await connection.execute(
                `SELECT id, name FROM roles WHERE name = ? LIMIT 1`,
                [fallbackRole]
            );
            if (roleRows.length > 0) {
                await connection.execute(
                    `INSERT IGNORE INTO users_roles (user_id, role_id) VALUES (?, ?)`,
                    [user.id, roleRows[0].id]
                );
                roles.push(fallbackRole);
            }
        }

        roles = [...new Set(roles)];
        if (roles.length === 0) {
            await connection.rollback();
            return res.status(403).json({
                error: "No authorized role found for this user"
            });
        }

        const activeRole = resolvePrimaryRole(roles);

        if (user.role !== activeRole) {
            await connection.execute("UPDATE users SET role = ? WHERE id = ?", [activeRole, user.id]);
            user.role = activeRole;
        }

        await connection.commit();

        // 6. ส่งข้อมูล User ที่เลือกไปยัง Middleware ถัดไป
        req.userId = user.id;
        req.dbUsername = user.username;
        req.userFullName = user.full_name || user.username;
        req.userRoles = roles;
        req.userRole = activeRole;

        return next();

    } catch (error) {
        await connection.rollback();

        console.error("Failed to verify user role:", error);

        return res.status(500).json({
            error: "Unable to verify user authorization"
        });

    } finally {
        connection.release();
    }
}

const {
    createUploadUrl,
    createDownloadUrl,
    getS3Object,
    getObjectMetadata,
    getMimeTypeByExtension,
    getObjectBuffer,
    uploadObjectBuffer,
    deleteS3Object
} = require("./s3");

const app = express();
const {
    requestTimingMiddleware
} = require("./performanceMetrics");

// CORS: อนุญาตเฉพาะ Origin ใน CORS_ALLOWED_ORIGINS (ค่าเริ่มต้น: Amplify + localhost) และ same-origin
// - ไม่มี Origin header (curl, server-to-server, same-origin GET) -> ผ่าน
// - Origin ไม่อยู่ในรายการ -> 403 CORS_ORIGIN_DENIED (รวมถึง OPTIONS preflight)
// - Origin ที่อนุญาต -> ได้ CORS headers และ OPTIONS ตอบ 204
const CORS_ALLOWED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const CORS_ALLOWED_HEADERS = ["Content-Type", "Authorization"];

function isSameOrigin(origin, req) {
    try {
        return new URL(origin).host.toLowerCase() === String(req.headers.host || "").toLowerCase();
    } catch (_) {
        return false;
    }
}

function isOriginAllowed(origin, req) {
    if (!origin) return true;
    const normalized = String(origin).replace(/\/+$/, "").toLowerCase();
    return getCorsAllowedOrigins().includes(normalized) || isSameOrigin(origin, req);
}

app.use(requestTimingMiddleware);
app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin, req)) {
        return res.status(403).json({ error: "Origin not allowed", code: "CORS_ORIGIN_DENIED" });
    }
    return next();
});

app.use(cors((req, callback) => {
    callback(null, {
        origin: isOriginAllowed(req.headers.origin, req),
        credentials: true,
        methods: CORS_ALLOWED_METHODS,
        allowedHeaders: CORS_ALLOWED_HEADERS,
        maxAge: 600,
        optionsSuccessStatus: 204
    });
}));

app.use(express.json({ limit: "1mb" }));
app.use(sessionMiddleware);
app.use("/api/auth", authRouter);

const PORT = Number(process.env.PORT || 3000);

// คำนวณ SHA-256 ของไฟล์
function calculateFileHash(buffer) {
    return crypto
        .createHash("sha256")
        .update(buffer)
        .digest("hex");
}

// ตรวจว่าไฟล์มีเนื้อหาซ้ำกับเอกสารอื่นหรือไม่
async function findDuplicateFileHash(fileHash, documentId) {
    const [rows] = await pool.query(
        `
        SELECT
            df.id,
            df.document_id,
            df.file_name,
            d.document_number,
            d.reference_no
        FROM document_files df
        LEFT JOIN documents d ON d.id = df.document_id
        WHERE df.file_hash = ?
          AND df.document_id <> ?
        LIMIT 1
        `,
        [fileHash, documentId]
    );

    return rows.length > 0 ? rows[0] : null;
}

// Helper ฟังก์ชันป้องกัน XSS
function sanitizeInput(str) {
    if (typeof str !== 'string') return str;
    return str.replace(/</g, "&lt;").replace(/>/g, "&gt;").trim();
}

// ตอบ error รูปแบบเดียวกันทุกจุด: คง "error" ไว้ให้ frontend เดิม และเพิ่ม "code"
function sendError(res, status, code, message) {
    return res.status(status).json({ error: message, code });
}

// Helper ฟังก์ชันตรวจรูปแบบวันที่ YYYY-MM-DD
function isValidDate(dateString) {
    if (!dateString) return true;
    const regEx = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateString.match(regEx)) return false;
    const d = new Date(dateString);
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateString;
}

// Helper แยกชื่อไฟล์จาก fileKey ถ้าไม่มีในตาราง document_files
function extractFileNameFromKey(fileKey) {
    if (!fileKey) return null;
    const parts = fileKey.split("/");
    const lastPart = parts[parts.length - 1];
    const dashIdx = lastPart.indexOf("-");
    return dashIdx !== -1 ? lastPart.substring(dashIdx + 1) : lastPart;
}

// ตรวจสอบนามสกุลที่สามารถแสดงตัวอย่าง (Preview) ได้
const PREVIEWABLE_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png"];

function isPreviewable(fileNameOrKey) {
    if (!fileNameOrKey) return false;
    const ext = path.extname(fileNameOrKey).toLowerCase();
    return PREVIEWABLE_EXTENSIONS.includes(ext);
}

// Helper ตรวจสอบสิทธิ์การเข้าถึง Preview และ Download ไฟล์
const PREVIOUS_ASSIGNEE_SQL = `EXISTS (
    SELECT 1 FROM document_assignments a
    WHERE a.document_id = d.id AND a.previous_assignee_id = ?
)`;

async function wasPreviouslyAssigned(document, userId, db = pool) {
    if (!userId || String(document.assignee_id) === String(userId)) return false;
    const [[row]] = await db.query(
        `SELECT ${PREVIOUS_ASSIGNEE_SQL} AS previous_assignee FROM documents d WHERE d.id = ?`,
        [String(userId), document.id]
    );
    return Boolean(row?.previous_assignee);
}

async function checkDocumentAccess(req, document, action = "read", db = pool) {
    const roles = req.userRoles || [req.userRole];
    const previousAssignee = await wasPreviouslyAssigned(document, req.userId, db);
    const forwardedByViewer = ["assign", "forward", "status"].includes(action)
        && await didOfficerForward(req, document, db);
    return { allowed: canAccessDocument({ roles, userId: req.userId, document, action, previousAssignee, forwardedByViewer }) };
}

async function auditDocumentFileAccess(req, documentId, accessType, delivery) {
    const actor = extractServerActor(req);
    return recordAuditEvent({
        documentId,
        actorUserId: actor.actorUserId,
        actorUsername: actor.actorUsername,
        actorRole: actor.actorRole,
        eventType: AUDIT_EVENTS.DOCUMENT_FILE_ACCESS,
        details: { access_type: accessType, delivery },
        ipAddress: actor.ipAddress
    });
}

async function didOfficerForward(req, document, db = pool) {
    if (!(req.userRoles || [req.userRole]).includes("document_officer") ||
        document.assignee_id == null || String(document.assignee_id) === String(req.userId)) return false;

    const [rows] = await db.query(
        `SELECT 1 FROM document_assignments
         WHERE document_id = ? AND assigned_by_user_id = ?
           AND action_type = 'FORWARD' AND new_assignee_id REGEXP '^[0-9]+$'
           AND (previous_assignee_id IS NULL OR previous_assignee_id <> new_assignee_id)
         LIMIT 1`,
        [document.id, String(req.userId)]
    );
    return rows.length > 0;
}

// #77 สถานะ Inbox ของผู้ดูคนนี้: ดาวของตัวเอง + แถวมอบหมายล่าสุดที่ส่งถึงตัวเอง
// is_new จริงได้เฉพาะเมื่อผู้ดูเป็นผู้รับปัจจุบัน (ผู้รับเดิม/admin/officer เป็น false เสมอ)
async function loadViewerInboxState(document, userId, db = pool) {
    const [pinRows] = await db.query(
        "SELECT 1 AS pinned FROM document_pins WHERE user_id = ? AND document_id = ? LIMIT 1",
        [userId, document.id]
    );
    const state = { isPinned: pinRows.length > 0, isNew: false, assignmentId: null };

    if (userId == null || document.assignee_id == null || String(document.assignee_id) !== String(userId)) {
        return state;
    }
    const [assignmentRows] = await db.query(
        `SELECT id, seen_at FROM document_assignments
         WHERE document_id = ? AND new_assignee_id = ?
         ORDER BY id DESC LIMIT 1`,
        [document.id, String(userId)]
    );
    const latest = assignmentRows[0];
    if (latest && latest.id != null) {
        state.assignmentId = latest.id;
        state.isNew = latest.seen_at == null;
    }
    return state;
}

// ตั้ง seen_at ครั้งเดียว: เงื่อนไข seen_at IS NULL กันการเขียนทับเมื่อเปิดซ้ำหรือเปิดพร้อมกัน
async function markAssignmentSeen(assignmentId, db = pool) {
    if (assignmentId == null) return;
    await db.query(
        "UPDATE document_assignments SET seen_at = CURRENT_TIMESTAMP WHERE id = ? AND seen_at IS NULL",
        [assignmentId]
    );
}

// Redirect root to html/index.html before static middleware catches it
app.get('/', (req, res) => {
    res.redirect('/html/index.html');
});

// เปลี่ยนจาก path.join(__dirname, '../') เป็น:
app.use(express.static(path.join(__dirname, '../frontend')));

// Test API + Database
app.get("/api/health", async (req, res) => {
    try {
        await pool.query("SELECT 1");

        res.json({
            ok: true,
            database: "connected"
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            ok: false,
            database: "disconnected"
        });
    }
});

// ดึงรายการเอกสารพร้อม Metadata ของไฟล์ (ต้องเข้าสู่ระบบ — ไม่มีโหมด Guest)
app.get(
    "/api/documents",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        try {
            const userId = req.userId;
            const role = String(req.userRole || "").trim().toLowerCase();

            if (!userId || !DOCUMENT_ROLES.includes(role)) {
                return res.status(403).json({
                    error: "Invalid or unauthorized user role"
                });
            }

            const {
                reference_no,
                subject,
                document_type,
                sender_name,
                receiver_name,
                status,
                from_date,
                to_date,
                search,
                type,
                month
            } = req.query;

            const inboxQuery = parseInboxQuery(req.query);
            if (inboxQuery.error) {
                return res.status(400).json({ error: inboxQuery.error, code: "INVALID_QUERY" });
            }

            // #77: ดาว (p) เป็นของผู้ดูคนนี้เท่านั้น ส่วน a คือแถวมอบหมายล่าสุดที่ส่งถึงผู้ดู
            // และ JOIN เฉพาะตอนที่ผู้ดูเป็นผู้รับปัจจุบัน (is_new ของคนอื่นเป็น false เสมอ)
            // ไฟล์และแถวมอบหมาย JOIN เฉพาะแถวล่าสุด เพื่อไม่ให้ได้เอกสารซ้ำ (ERD-V7 #90)
            let sql = `
            SELECT
                d.*,
                assignee.username AS assignee_username,
                assignee.full_name AS assignee_full_name,
                owner.username AS owner_username,
                owner.full_name AS owner_full_name,
                f.file_name,
                f.file_size,
                f.mime_type,
                f.uploaded_at AS file_uploaded_at,
                (p.user_id IS NOT NULL) AS inbox_is_pinned,
                (a.id IS NOT NULL AND a.seen_at IS NULL) AS inbox_is_new,
                -- ผู้ใช้เคยถือเอกสารนี้แต่ส่งต่อ/ถูกมอบหมายให้คนอื่นแล้ว (frontend แยกไปแท็บ "ส่งต่อแล้ว")
                ((d.assignee_id IS NULL OR d.assignee_id <> ?) AND ${PREVIOUS_ASSIGNEE_SQL}) AS viewer_forwarded,
                ${HEAD_REVIEW_COLUMNS}
            FROM documents d
            LEFT JOIN document_files f ON f.id = (
                SELECT MAX(f2.id) FROM document_files f2 WHERE f2.document_id = d.id
            )
            LEFT JOIN users assignee ON assignee.id = d.assignee_id
            LEFT JOIN users owner ON owner.id = d.owner_id
            LEFT JOIN document_pins p ON p.document_id = d.id AND p.user_id = ?
            LEFT JOIN document_assignments a ON d.assignee_id = ? AND a.id = (
                SELECT MAX(a2.id) FROM document_assignments a2
                WHERE a2.document_id = d.id AND a2.new_assignee_id = ?
            )
            ${HEAD_REVIEW_JOIN}
            WHERE 1 = 1
        `;

            // ลำดับ placeholder: viewer_forwarded (2) → document_pins → document_assignments (2)
            const params = [userId, String(userId), userId, userId, String(userId)];

            // Admin, Executive, and Document Officer roles can view all documents and their files across the system.
            // Faculty/Responsible users are scoped to assignees.
            const userRoles = (req.userRoles || (role ? [role] : [])).map((r) => String(r || "").trim().toLowerCase());
            const canViewAll = userRoles.some((r) => ["admin", "executive", "document_officer"].includes(r));
            if (!canViewAll) {
                if (userRoles.includes("responsible_person")) {
                    // ผู้รับผิดชอบเรื่องเห็นหนังสือราชการทุกฉบับ และเอกสารที่เป็น Current หรือ Previous Assignee
                    sql += ` AND (d.is_official = 1 OR d.assignee_id = ? OR ${PREVIOUS_ASSIGNEE_SQL})`;
                    params.push(userId, String(userId));
                } else if (userRoles.includes("branch_head")) {
                    // Branch heads see official documents already submitted to them and documents currently assigned to them.
                    sql += ` AND ((d.is_official = 1 AND NOT (d.review_state <=> 'SCREENING')) OR d.assignee_id = ?`;
                    params.push(userId);
                    // Preserve existing staff visibility if the account has an additional staff role.
                    if (userRoles.includes("faculty_staff")) {
                        sql += ` OR ${PREVIOUS_ASSIGNEE_SQL}`;
                        params.push(String(userId));
                    }
                    sql += `)`;
                } else {
                    // ห้ามใช้ owner_id เป็นเกณฑ์กรองสิทธิ์ตาม Permission Matrix V5
                    // faculty_staff เห็นเฉพาะเอกสารที่เป็น Current หรือ Previous Assignee
                    sql += ` AND (d.assignee_id = ? OR ${PREVIOUS_ASSIGNEE_SQL})`;
                    params.push(userId, String(userId));
                }
            }

            // Search by reference number
            if (reference_no) {
                sql += " AND d.reference_no LIKE ?";
                params.push(`%${reference_no}%`);
            }

            // Search by subject
            if (subject) {
                sql += " AND d.subject LIKE ?";
                params.push(`%${subject}%`);
            }

            // Search by document type
            if (document_type) {
                sql += " AND d.document_type = ?";
                params.push(document_type);
            }

            // Search by sender
            if (sender_name) {
                sql += " AND d.sender_name LIKE ?";
                params.push(`%${sender_name}%`);
            }

            // Search by receiver
            if (receiver_name) {
                sql += " AND d.receiver_name LIKE ?";
                params.push(`%${receiver_name}%`);
            }

            // Search by status
            if (status) {
                const statuses = Array.isArray(status) ? status : [status];
                if (statuses.length > 0) {
                    const placeholders = statuses.map(() => '?').join(',');
                    sql += ` AND d.status IN (${placeholders})`;
                    params.push(...statuses);
                }
            }

            // Search from date
            if (from_date) {
                sql += " AND d.receive_date >= ?";
                params.push(from_date);
            }

            // Search to date
            if (to_date) {
                sql += " AND d.receive_date <= ?";
                params.push(to_date);
            }

            if (search) {
                sql += `
                AND (
                    d.sender_name LIKE ?
                    OR d.receiver_name LIKE ?
                    OR d.document_number LIKE ?
                    OR d.reference_no LIKE ?
                    OR d.subject LIKE ?
                )
            `;
                const keyword = `%${search}%`;
                params.push(keyword, keyword, keyword, keyword, keyword);
            }

            if (type) {
                sql += " AND d.document_type = ?";
                params.push(type);
            }

            if (month) {
                sql += " AND MONTH(d.receive_date) = ?";
                params.push(month);
            }

            // #77 group: ใช้เงื่อนไขเดียวกับ buildInboxOrderBy (ประเภทที่ไม่รู้จัก/ว่าง = ต้องดำเนินการ)
            if (inboxQuery.group) {
                const infoPlaceholders = FOR_INFO_TYPES.map(() => "?").join(", ");
                sql += inboxQuery.group === "info"
                    ? ` AND d.document_type IN (${infoPlaceholders})`
                    : ` AND (d.document_type IS NULL OR d.document_type NOT IN (${infoPlaceholders}))`;
                params.push(...FOR_INFO_TYPES);
            }

            if (inboxQuery.pinned) {
                sql += " AND p.user_id IS NOT NULL";
            }

            if (inboxQuery.sort === "due") {
                sql += " ORDER BY d.deadline IS NULL ASC, d.deadline ASC, d.created_at DESC, d.id DESC";
            } else {
                // seenExpr เป็น NULL เฉพาะตอน is_new = true เพื่อให้ลำดับตรงกับ field is_new ที่ส่งออก
                const orderBy = buildInboxOrderBy({
                    pinnedExpr: "p.user_id IS NOT NULL",
                    seenExpr: "IF(a.id IS NOT NULL AND a.seen_at IS NULL, NULL, 1)"
                });
                sql += ` ${orderBy.sql}`;
                params.push(...orderBy.params);
            }

            const [rows] = await pool.query(sql, params);

            // Enrich attachment metadata for authenticated readers.
            const now = new Date();
            const enrichedRows = rows.map(withHeadReview).map(({ inbox_is_pinned, inbox_is_new, viewer_forwarded, ...doc }) => {
                const finalFileName = doc.file_name || extractFileNameFromKey(doc.file_key);
                const ext = finalFileName ? path.extname(finalFileName).toLowerCase() : "";
                const canPreview = isPreviewable(finalFileName || doc.file_key);

                return {
                    ...doc,
                    ...inboxFields(doc, {
                        isPinned: Number(inbox_is_pinned) === 1,
                        isNew: Number(inbox_is_new) === 1
                    }, now),
                    viewer_forwarded: Number(viewer_forwarded) === 1,
                    display_file_name: finalFileName,
                    file_extension: ext,
                    can_preview: canPreview,
                    mime_type: doc.mime_type || getMimeTypeByExtension(finalFileName || doc.file_key)
                };
            });

            res.json({
                data: enrichedRows,
                total: enrichedRows.length
            });

        } catch (error) {
            console.error(error);
            res.status(500).json({
                error: "Failed to search documents"
            });
        }
    });

// Get document by ID พร้อม Metadata ของไฟล์
app.get(
    "/api/documents/:id",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");
        try {
            const [rows] = await pool.query(
                `
            SELECT 
                d.*,
                assignee.username AS assignee_username,
                assignee.full_name AS assignee_full_name,
                owner.username AS owner_username,
                owner.full_name AS owner_full_name,
                (SELECT at.actor_username FROM document_audit_trails at WHERE at.document_id = d.id AND at.event_type = 'DOCUMENT_CREATE' ORDER BY at.id ASC LIMIT 1) AS creator_username,
                f.file_name,
                f.file_size,
                f.mime_type,
                f.uploaded_at AS file_uploaded_at,
                ${HEAD_REVIEW_COLUMNS}
            FROM documents d
            LEFT JOIN document_files f ON d.id = f.document_id
            LEFT JOIN users assignee ON assignee.id = d.assignee_id
            LEFT JOIN users owner ON owner.id = d.owner_id
            ${HEAD_REVIEW_JOIN}
            WHERE d.id = ?
            `,
                [req.params.id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    error: "Document not found"
                });
            }

            const doc = withHeadReview(rows[0]);
            const previousAssignee = await wasPreviouslyAssigned(doc, req.userId);
            const forwardedByViewer = await didOfficerForward(req, doc);
            const can = action => canAccessDocument({
                roles: req.userRoles, userId: req.userId, document: doc, action, previousAssignee, forwardedByViewer
            });
            if (!can("read")) {
                return res.status(403).json({ error: "Permission Denied" });
            }

            // #77: ส่ง is_new เป็นค่าก่อนเปิด แล้วตั้ง seen_at ครั้งแรกครั้งเดียว
            const inboxState = await loadViewerInboxState(doc, req.userId);
            if (inboxState.isNew) {
                await markAssignmentSeen(inboxState.assignmentId);
            }

            const finalFileName = doc.file_name || extractFileNameFromKey(doc.file_key);
            const ext = finalFileName ? path.extname(finalFileName).toLowerCase() : "";
            const canPreview = isPreviewable(finalFileName || doc.file_key);
            const resolvedMime = doc.mime_type || getMimeTypeByExtension(finalFileName || doc.file_key);

            let previewUrl = null;
            let downloadUrl = null;
            if (doc.file_key) {
                try {
                    if (canPreview) {
                        previewUrl = await createDownloadUrl(doc.file_key, {
                            disposition: "inline",
                            fileName: finalFileName,
                            contentType: resolvedMime
                        });
                    }
                    downloadUrl = await createDownloadUrl(doc.file_key, {
                        disposition: "attachment",
                        fileName: finalFileName,
                        contentType: resolvedMime
                    });
                } catch (err) {
                    console.warn("createDownloadUrl error in GET /api/documents/:id:", err.message);
                }
            }

            res.json({
                ...doc,
                ...inboxFields(doc, inboxState),
                viewer_role: req.userRole,
                previous_assignee: previousAssignee,
                permissions: {
                    assign: can("assign"),
                    forward: can("forward"),
                    status: can("status"),
                    deadline: can("deadline"),
                    share: can("share"),
                    pin: true,
                    submit_head: can("submit_head") && doc.review_state === "SCREENING",
                    distribute: can("assign") && doc.review_state === "DIRECTED",
                    head_review: can("head_review") && doc.review_state === "PENDING",
                    resubmit: can("resubmit") && doc.review_state === "RETURNED"
                },
                display_file_name: finalFileName,
                file_extension: ext,
                can_preview: canPreview,
                mime_type: resolvedMime,
                preview_url: previewUrl,
                download_url: downloadUrl
            });

        } catch (error) {
            console.error(error);
            res.status(500).json({
                error: "Failed to fetch document"
            });
        }
    });
    // แก้ไข Deadline ของเอกสาร เฉพาะ Admin และ Document Officer
        app.patch(
            "/api/documents/:id/deadline",
            requireCognitoAuth,
            loadUserRole,
            requireAction("deadline"),
            async (req, res) => {
                try {
                    const id = Number(req.params.id);
                    if (!Number.isInteger(id) || id <= 0) {
                        return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง" });
                    }

                    const deadline = req.body?.deadline;

                    // บังคับให้กรอกวันที่ และตรวจทั้งรูปแบบกับวันที่จริง
                    if (
                        typeof deadline !== "string" ||
                        deadline.trim() === "" ||
                        !isValidDate(deadline.trim())
                    ) {
                        return res.status(400).json({
                            error: "กรุณากรอกวันที่จริงในรูปแบบ YYYY-MM-DD"
                        });
                    }

                    const [documents] = await pool.query(
                        "SELECT id, assignee_id FROM documents WHERE id = ?",
                        [id]
                    );

                    if (documents.length === 0) {
                        return res.status(404).json({ error: "ไม่พบเอกสาร" });
                    }

                    if (!(await checkDocumentAccess(req, documents[0], "deadline")).allowed) {
                        return res.status(403).json({ error: "คุณไม่มีสิทธิ์แก้ไข Deadline" });
                    }
                    const cleanDeadline = deadline.trim();

                    await pool.query(
                        "UPDATE documents SET deadline = ? WHERE id = ?",
                        [cleanDeadline, id]
                    );

                    return res.json({ deadline: cleanDeadline });
                } catch (error) {
                    console.error("Update document deadline error:", error);
                    return res.status(500).json({
                        error: "บันทึก Deadline ไม่สำเร็จ"
                    });
                }
            }
        );

// #77 ปักดาว / เลิกปักดาว: ทุก role ที่อ่านเอกสารได้ ดาวเป็นของแต่ละคน (document_pins.user_id)
async function handleDocumentPin(req, res, pinned) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง", code: "INVALID_DOCUMENT_ID" });
        }

        const [documents] = await pool.query(
            "SELECT id, assignee_id, status, is_official, review_state FROM documents WHERE id = ?",
            [id]
        );
        if (documents.length === 0) {
            return res.status(404).json({ error: "ไม่พบเอกสาร", code: "DOCUMENT_NOT_FOUND" });
        }
        if (!(await checkDocumentAccess(req, documents[0], "read")).allowed) {
            return res.status(403).json({ error: "คุณไม่มีสิทธิ์เข้าถึงเอกสารนี้", code: "FORBIDDEN" });
        }

        if (pinned) {
            // ปักซ้ำได้ ไม่ error (PRIMARY KEY (user_id, document_id))
            await pool.query(
                "INSERT IGNORE INTO document_pins (user_id, document_id) VALUES (?, ?)",
                [req.userId, id]
            );
        } else {
            await pool.query(
                "DELETE FROM document_pins WHERE user_id = ? AND document_id = ?",
                [req.userId, id]
            );
        }

        return res.json({ document_id: id, is_pinned: pinned });
    } catch (error) {
        console.error("Document pin error:", error);
        return res.status(500).json({ error: "บันทึกการปักดาวไม่สำเร็จ", code: "PIN_FAILED" });
    }
}

app.put("/api/documents/:id/pin", requireCognitoAuth, loadUserRole,
    (req, res) => handleDocumentPin(req, res, true));
app.delete("/api/documents/:id/pin", requireCognitoAuth, loadUserRole,
    (req, res) => handleDocumentPin(req, res, false));

// Create document
app.post("/api/documents", requireCognitoAuth, loadUserRole, requireAction("register"), async (req, res) => {
    try {
        // สิทธิ์ลงทะเบียนเอกสารตรวจแล้วโดย requireAction("register") (เฉพาะ document_officer เท่านั้น)
        let {
            reference_no,
            document_number,
            subject,
            document_type,
            sender_name,
            sender_department,
            sender_contact,
            receiver_name,
            sent_date,
            receive_date,
            deadline,
            remarks,
            receiving_channel,
            status = "Received",
            assignee_id = null,
            assignee_name
        } = req.body;
        if (req.body.file_key != null) return res.status(400).json({ error: "file_key is assigned by the server during upload" });

        // หนังสือราชการ: เข้าคิวผู้รับผิดชอบเรื่อง (SCREENING) ก่อนถึงหัวหน้าสาขา และยังไม่มอบหมายใคร
        const officialInput = parseIsOfficial(req.body.is_official);
        if (officialInput.error) {
            return res.status(400).json({ error: officialInput.error, code: "INVALID_IS_OFFICIAL" });
        }
        const isOfficialDocument = officialInput.value;
        if (isOfficialDocument && (assignee_id != null || assignee_name !== undefined)) {
            return res.status(400).json({
                error: "หนังสือราชการต้องให้หัวหน้าสาขาสั่งการก่อน จึงยังระบุผู้รับมอบหมายไม่ได้",
                code: "HEAD_REVIEW_REQUIRED"
            });
        }
        if (isOfficialDocument && status !== "Received") {
            return res.status(400).json({
                error: "หนังสือราชการต้องลงทะเบียนด้วยสถานะ Received",
                code: "HEAD_REVIEW_REQUIRED"
            });
        }

        // 1. ตรวจสอบช่องทางรับเอกสารจาก master data
        if (typeof receiving_channel !== "string" || !receiving_channel.trim()) {
            return res.status(400).json({
                error: "receiving_channel must match a configured receiving channel"
            });
        }
        const [channelRows] = await pool.query(
            "SELECT code FROM channels WHERE code = ?",
            [receiving_channel]
        );
        if (!channelRows.some(channel => channel.code === receiving_channel)) {
            return res.status(400).json({
                error: "receiving_channel must match a configured receiving channel"
            });
        }

        // 2. ตรวจสอบฟิลด์จำเป็น (Required fields)
        if (!subject || !document_type || !sender_name) {
            return res.status(400).json({
                error: "subject, document_type and sender_name are required"
            });
        }

        // 2. ตรวจสอบความยาวตัวอักษร (Length Checks)
        if (subject.length > 255) return res.status(400).json({ error: "subject must not exceed 255 characters" });
        if (document_number && document_number.length > 100) return res.status(400).json({ error: "document_number must not exceed 100 characters" });
        if (sender_name.length > 200) return res.status(400).json({ error: "sender_name must not exceed 200 characters" });
        if (sender_department && sender_department.length > 200) return res.status(400).json({ error: "sender_department must not exceed 200 characters" });
        if (receiver_name && receiver_name.length > 200) return res.status(400).json({ error: "receiver_name must not exceed 200 characters" });

        // 3. ตรวจสอบรูปแบบวันที่ (YYYY-MM-DD)
        if (sent_date && !isValidDate(sent_date)) return res.status(400).json({ error: "sent_date must be in YYYY-MM-DD format" });
        if (receive_date && !isValidDate(receive_date)) return res.status(400).json({ error: "receive_date must be in YYYY-MM-DD format" });
        if (deadline && !isValidDate(deadline)) return res.status(400).json({ error: "deadline must be in YYYY-MM-DD format" });

        // 4. ล้างข้อมูลป้องกัน XSS (Sanitize HTML tags)
        const sanitizedSubject = sanitizeInput(subject);
        const sanitizedSenderName = sanitizeInput(sender_name);
        const sanitizedSenderDepartment = sanitizeInput(sender_department);
        const sanitizedReceiverName = sanitizeInput(receiver_name);
        const sanitizedRemarks = sanitizeInput(remarks);

        // ตรวจสอบ Status ตาม Workflow V3
        const allowedStatuses = ["Received", "Assigned", "Processing", "Completed"];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                error: "status must be one of: Received, Assigned, Processing, Completed"
            });
        }

        // 4.1 ตรวจเลขที่เอกสารซ้ำทั้งระบบ (ห้ามยืนยันเพื่อข้าม)
        const normalizedDocumentNumber =
            typeof document_number === "string"
                ? document_number.trim()
                : "";

        const documentNumberToSave =
            normalizedDocumentNumber || null;

        if (normalizedDocumentNumber) {
            const [duplicates] = await pool.query(
                `SELECT id, reference_no, document_number, subject, sender_name
         FROM documents
         WHERE TRIM(document_number) = ?
         ORDER BY id DESC
         LIMIT 5`,
                [normalizedDocumentNumber]
            );

            if (duplicates.length > 0) {
                return res.status(409).json({
                    error: "เลขที่เอกสารนี้มีอยู่ในระบบแล้ว",
                    code: "DUPLICATE_DOCUMENT_NUMBER",
                    similar: duplicates
                });
            }
        }



        // 5. กำหนดและแปลงผู้รับผิดชอบเอกสาร (Assignee) — ข้ามทั้งหมดสำหรับหนังสือราชการ
        let resolvedAssigneeId = (assignee_id && !isNaN(Number(assignee_id))) ? Number(assignee_id) : null;

        if (assignee_name !== undefined && !isOfficialDocument) {
            const name = typeof assignee_name === "string" ? assignee_name.trim() : "";
            if (!name || name.length > 150 || assignee_id != null) {
                return res.status(400).json({ error: "กรุณาระบุอีเมล ชื่อเต็ม หรือชื่อผู้ใช้ของผู้รับมอบหมาย" });
            }

            const [matches] = await pool.query(
                `SELECT DISTINCT u.id,
                    CASE WHEN u.email = ? THEN 2 WHEN u.username = ? THEN 1 ELSE 0 END AS match_rank
                 FROM users u
                 JOIN users_roles ur ON ur.user_id = u.id
                 JOIN roles r ON r.id = ur.role_id
                 WHERE u.is_active = 1 AND r.name IN (?)
                   AND (u.email = ? OR u.username = ? OR u.full_name = ?)
                 ORDER BY match_rank DESC, u.id
                 LIMIT 2`,
                [name, name, ASSIGNEE_ROLES, name, name, name]
            );
            if (matches.length === 0) {
                return res.status(400).json({ error: "ไม่พบผู้รับมอบหมายที่มีสิทธิ์ กรุณาตรวจอีเมล ชื่อเต็ม หรือชื่อผู้ใช้ใน DocuFlow" });
            }
            if (matches.length > 1 && matches[0].match_rank === matches[1].match_rank) {
                return res.status(400).json({ error: "พบผู้ใช้มากกว่าหนึ่งบัญชี กรุณากรอกอีเมลของผู้รับมอบหมาย" });
            }
            resolvedAssigneeId = matches[0].id;
        }

        // หากยังไม่ได้ระบุ assignee_id ให้ค้นหาจาก receiver_name อัตโนมัติจากฐานข้อมูล
        if (!resolvedAssigneeId && sanitizedReceiverName && !isOfficialDocument) {
            try {
                const [uRows] = await pool.query(
                    `SELECT id FROM users 
                     WHERE is_active = 1 
                       AND (username = ? OR email = ? OR full_name LIKE ?) 
                     ORDER BY id ASC LIMIT 1`,
                    [sanitizedReceiverName, sanitizedReceiverName, `%${sanitizedReceiverName}%`]
                );
                if (uRows.length > 0) {
                    resolvedAssigneeId = uRows[0].id;
                }
            } catch (errResolve) {
                console.warn("Auto-resolve assignee from receiver_name failed:", errResolve.message);
            }
        }

        // เมื่อ Admin หรือ Document Officer เป็นผู้เพิ่มเอกสาร และยังไม่มีผู้รับมอบหมาย
        // ให้กำหนดผู้รับมอบหมายไปยัง role บุคลากร/อาจารย์ (faculty_staff) โดยอัตโนมัติ
        // เพื่อให้เอกสารไปปรากฏบนหน้า Dashboard ของผู้รับมอบหมายทันที
        if (!resolvedAssigneeId && !isOfficialDocument && ["admin", "document_officer"].includes(req.userRole)) {
            try {
                const [facRows] = await pool.query(
                    `SELECT u.id
                    FROM users u
                    JOIN users_roles ur ON ur.user_id = u.id
                    JOIN roles r ON r.id = ur.role_id
                    WHERE r.name = ?
                    AND u.is_active = 1
                    ORDER BY u.id ASC
                    LIMIT 1`,
                    ["faculty_staff"]
                );
                if (facRows.length > 0) {
                    resolvedAssigneeId = facRows[0].id;
                }
            } catch (errFac) {
                console.warn("Fallback faculty_staff assignment failed:", errFac.message);
            }
        }

        // Logic สร้าง reference_no
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        const datePrefix = `DOC-${yyyy}${mm}${dd}-`;

        const [refRows] = await pool.query(
            "SELECT reference_no FROM documents WHERE reference_no LIKE ? ORDER BY reference_no DESC LIMIT 1",
            [`${datePrefix}%`]
        );

        let newRefNo = "";
        if (refRows.length > 0) {
            const lastRef = refRows[0].reference_no;
            const lastNum = parseInt(lastRef.split('-')[2], 10);
            if (!isNaN(lastNum)) {
                newRefNo = `${datePrefix}${String(lastNum + 1).padStart(4, '0')}`;
            } else {
                newRefNo = `${datePrefix}${(Math.floor(Math.random() * 9000) + 1000)}`;
            }
        } else {
            newRefNo = `${datePrefix}0001`;
        }

        const actor = extractServerActor(req);
        const connection = await pool.getConnection();
        let createdDoc = null;

        try {
            await connection.beginTransaction();

            const [result] = await connection.query(
                `
                INSERT INTO documents (
                    reference_no, document_number, subject, document_type,
                    sender_name, sender_department, sender_contact, receiver_name,
                    sent_date, receive_date, deadline, remarks,
                    receiving_channel, status, file_key, owner_id, assignee_id,
                    is_official, review_state
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `,
                [
                    reference_no || newRefNo,
                    documentNumberToSave,
                    sanitizedSubject,
                    document_type,
                    sanitizedSenderName,
                    sanitizedSenderDepartment || null,
                    sender_contact || null,
                    sanitizedReceiverName || null,
                    sent_date || null,
                    receive_date || null,
                    deadline || null,
                    sanitizedRemarks || null,
                    receiving_channel,
                    status,
                    null,
                    req.userId,
                    resolvedAssigneeId,
                    isOfficialDocument ? 1 : 0,
                    isOfficialDocument ? "SCREENING" : null
                ]
            );

            const newDocId = result.insertId;

            // หากมีการกำหนดผู้รับผิดชอบ (อาจารย์) ให้บันทึกประวัติการมอบหมายใน document_assignments
            if (resolvedAssigneeId) {
                await connection.query(
                    `INSERT INTO document_assignments
                        (document_id, assigned_by_user_id, assigned_by_username, previous_assignee_id, new_assignee_id, action_type, remarks)
                     VALUES (?, ?, ?, NULL, ?, 'ASSIGN', ?)`,
                    [
                        newDocId,
                        String(req.userId),
                        actor.actorUsername,
                        String(resolvedAssigneeId),
                        sanitizedRemarks || "มอบหมายให้อาจารย์เมื่อลงทะเบียนเอกสาร"
                    ]
                );
            }

            // บันทึก Audit Trail สำหรับการสร้างเอกสารใหม่ (Task 4, 5, 6, 7)
            await recordAuditEvent({
                documentId: newDocId,
                actorUserId: actor.actorUserId,
                actorUsername: actor.actorUsername,
                actorRole: actor.actorRole,
                eventType: AUDIT_EVENTS.DOCUMENT_CREATE,
                beforeState: null,
                afterState: {
                    reference_no: reference_no || newRefNo,
                    document_number: documentNumberToSave,
                    subject: sanitizedSubject,
                    document_type: document_type,
                    sender_name: sanitizedSenderName,
                    receiving_channel: receiving_channel,
                    status: status,
                    assignee_id: resolvedAssigneeId,
                    is_official: isOfficialDocument,
                    review_state: isOfficialDocument ? "SCREENING" : null
                },
                details: {
                    remarks: sanitizedRemarks || null,
                    assigned_to_user_id: resolvedAssigneeId
                },
                ipAddress: actor.ipAddress,
                connection
            });

            if (isOfficialDocument) {
                await recordAuditEvent({
                    documentId: newDocId,
                    actorUserId: actor.actorUserId,
                    actorUsername: actor.actorUsername,
                    actorRole: actor.actorRole,
                    eventType: AUDIT_EVENTS.SCREENING_REQUESTED,
                    beforeState: null,
                    afterState: { review_state: "SCREENING" },
                    details: { reference_no: reference_no || newRefNo },
                    ipAddress: actor.ipAddress,
                    connection
                });
            }

            await connection.commit();

            const [rows] = await pool.query(
                `SELECT d.*,
                        assignee.username AS assignee_username,
                        assignee.full_name AS assignee_full_name,
                        owner.username AS owner_username,
                        owner.full_name AS owner_full_name
                 FROM documents d
                 LEFT JOIN users assignee ON assignee.id = d.assignee_id
                 LEFT JOIN users owner ON owner.id = d.owner_id
                 WHERE d.id = ?`,
                [newDocId]
            );
            createdDoc = rows[0];
        } catch (txError) {
            await connection.rollback();
            throw txError;
        } finally {
            connection.release();
        }

        res.status(201).json(createdDoc);

    } catch (error) {
        console.error(error);

        if (error.code === "ER_DUP_ENTRY") {
            const errorMessage = String(error.message || "");

            if (errorMessage.includes("uq_documents_document_number")) {
                return res.status(409).json({
                    error: "เลขที่เอกสารนี้มีอยู่ในระบบแล้ว",
                    code: "DUPLICATE_DOCUMENT_NUMBER"
                });
            }

            return res.status(409).json({
                error: "เลขอ้างอิงเอกสารนี้มีอยู่ในระบบแล้ว",
                code: "DUPLICATE_REFERENCE_NUMBER"
            });
        }

        return res.status(500).json({
            error: "เกิดข้อผิดพลาดในการลงทะเบียนเอกสาร"
        });
    }
});

// ============================================================================
// [V3] WORKFLOW STATUS MANAGEMENT APIS
// ============================================================================
// V3 Workflow Constants
const V3_STATUSES = ["Received", "Assigned", "Processing", "Completed"];

const V3_STATUS_LABELS = {
    Received: "ได้รับเอกสารแล้ว",
    Assigned: "มอบหมายแล้ว",
    Processing: "กำลังดำเนินการ",
    Completed: "ดำเนินการเสร็จสิ้นแล้ว"
};

const V3_WORKFLOW_TRANSITIONS = {
    Received: ["Assigned"],
    Assigned: ["Processing"],
    Processing: ["Completed"],
    Completed: [] // Terminal state
};

// GET /api/workflow/config - เรียกดูการตั้งค่า Workflow สถานะเอกสาร V3
app.get("/api/workflow/config", (req, res) => {
    res.json({
        version: "V3",
        statuses: [
            { key: "Received", label: "ได้รับเอกสารแล้ว", step: 1, color: "teal", description: "ได้รับเอกสารเข้าสู่ระบบเรียบร้อยแล้ว" },
            { key: "Assigned", label: "มอบหมายแล้ว", step: 2, color: "orange", description: "มอบหมายเอกสารให้ผู้รับผิดชอบดำเนินการ" },
            { key: "Processing", label: "กำลังดำเนินการ", step: 3, color: "blue", description: "ผู้รับผิดชอบกำลังดำเนินการกับเอกสาร" },
            { key: "Completed", label: "ดำเนินการเสร็จสิ้นแล้ว", step: 4, color: "green", description: "ดำเนินการตามเอกสารเสร็จสิ้นสมบูรณ์แล้ว" }
        ],
        transitions: V3_WORKFLOW_TRANSITIONS,
        permissions: {
            staff: { can_change_status: true, rule: "เปลี่ยนสถานะตามลำดับ Workflow ทีละขั้นตอน" },
            admin: { can_change_status: true, rule: "เปลี่ยนสถานะตาม Workflow หรือปรับปรุงแก้ไขตามความเหมาะสม" }
        }
    });
});

// GET /api/documents/:id/status-history - ดึงประวัติการเปลี่ยนสถานะของเอกสาร (Audit Log)
app.get(
    "/api/documents/:id/status-history",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        try {
            const { id } = req.params;

            const [docRows] = await pool.query("SELECT * FROM documents WHERE id = ?", [id]);
            if (docRows.length === 0) {
                return res.status(404).json({ error: "ไม่พบข้อมูลเอกสารในระบบ" });
            }
            if (!(await checkDocumentAccess(req, docRows[0], "read")).allowed) return res.status(403).json({ error: "Forbidden" });

            const [logs] = await pool.query(
                `SELECT l.id, l.document_id, l.old_status, l.new_status,
                    l.changed_by,
                    COALESCE(u.full_name, l.changed_by) AS actor_name,
                    u.full_name AS actor_full_name,
                    l.changed_by_user_id, l.remarks, l.changed_at
             FROM document_status_logs l
             LEFT JOIN users u ON (
                 (l.changed_by_user_id IS NOT NULL AND u.id = l.changed_by_user_id)
                 OR (u.username COLLATE utf8mb4_unicode_ci = l.changed_by COLLATE utf8mb4_unicode_ci)
             )
             WHERE l.document_id = ?
             ORDER BY l.changed_at ASC, l.id ASC`,
                [id]
            );

            res.json({
                document_id: id,
                reference_no: docRows[0].reference_no,
                current_status: docRows[0].status,
                history: logs
            });
        } catch (error) {
            console.error("Fetch status history error:", error);
            res.status(500).json({ error: "ไม่สามารถดึงข้อมูลประวัติการเปลี่ยนสถานะเอกสารได้" });
        }
    });

// PUT /api/documents/:id/status - เปลี่ยนสถานะเอกสารตาม Workflow V3 พร้อมตรวจสอบสิทธิ์และเงื่อนไข (เชื่อมต่อ Audit Trail)
app.put("/api/documents/:id/status", requireCognitoAuth, loadUserRole, requireAction("status"), async (req, res) => {
    try {
        const { id } = req.params;
        const { status: newStatus, remarks } = req.body;

        // 1. ดึงข้อมูลตัวตนและสิทธิ์จาก Server Authentication เท่านั้น (Task 5)
        const actor = extractServerActor(req);
        const userId = actor.actorUserId;
        const username = actor.actorUsername;
        const role = actor.actorRole;
        const sanitizedRemarks = sanitizeInput(remarks || "");

        // 2. สิทธิ์ระดับ Role ตรวจแล้วโดย requireAction("status")

        // 3. ตรวจสอบค่าสถานะใหม่ที่ส่งมา
        if (!newStatus) {
            return res.status(400).json({
                error: "กรุณาระบุสถานะใหม่ที่ต้องการเปลี่ยน (status is required)"
            });
        }

        if (!V3_STATUSES.includes(newStatus)) {
            return res.status(400).json({
                error: `สถานะ "${newStatus}" ไม่ถูกต้อง สถานะที่อนุญาตใน V3 ได้แก่: ${V3_STATUSES.join(", ")}`
            });
        }

        // 4-7. ล็อกแถวก่อน แล้วตรวจทุกอย่างใน transaction เดียว (กัน 2 คำขอผ่านการตรวจพร้อมกัน)
        const connection = await pool.getConnection();
        let auditRecord = null;
        try {
            await connection.beginTransaction();

            const [docRows] = await connection.query(
                "SELECT * FROM documents WHERE id = ? FOR UPDATE", [id]
            );
            if (docRows.length === 0) {
                await connection.rollback();
                return sendError(res, 404, "DOCUMENT_NOT_FOUND", "ไม่พบเอกสารที่ระบุในระบบ (Document not found)");
            }

            const doc = docRows[0];
            const oldStatus = doc.status || "Received";

            if (!(await checkDocumentAccess(req, doc, "status", connection)).allowed) {
                await connection.rollback();
                return sendError(res, 403, "FORBIDDEN", "Forbidden");
            }

            // ผู้แพ้ race หรือ retry จะมาเจอตรงนี้ -> 409 และไม่เขียนอะไรเพิ่ม
            if (oldStatus === newStatus) {
                await connection.rollback();
                const label = V3_STATUS_LABELS[oldStatus] || oldStatus;
                return sendError(res, 409, "ALREADY_IN_STATUS",
                    `เอกสารอยู่ในสถานะ "${label}" (${oldStatus}) อยู่แล้ว (อาจมีผู้อื่นดำเนินการไปก่อน)`);
            }

            const isAdmin = role === "admin";
            const allowedNextStatuses = V3_WORKFLOW_TRANSITIONS[oldStatus] || [];
            const isStandardWorkflowStep = allowedNextStatuses.includes(newStatus);

            if (!isAdmin && !isStandardWorkflowStep) {
                await connection.rollback();
                if (oldStatus === "Completed") {
                    return sendError(res, 400, "INVALID_TRANSITION",
                        `เอกสารนี้อยู่ในสถานะ "ดำเนินการเสร็จสิ้นแล้ว" (Completed) ซึ่งเป็นสถานะสิ้นสุดของ Workflow ไม่สามารถเปลี่ยนสถานะต่อไปได้อีก`);
                }
                const allowedLabels = allowedNextStatuses.map(s => `"${V3_STATUS_LABELS[s] || s}" (${s})`).join(", ") || "ไม่มี";
                return sendError(res, 400, "INVALID_TRANSITION",
                    `ไม่สามารถเปลี่ยนสถานะจาก "${V3_STATUS_LABELS[oldStatus] || oldStatus}" ไปเป็น "${V3_STATUS_LABELS[newStatus] || newStatus}" ได้ สำหรับบทบาทของคุณสามารถเลื่อนสถานะไปข้างหน้าได้อย่างเดียว (สถานะถัดไปที่อนุญาตคือ: ${allowedLabels})`);
            }

            const [updateResult] = await connection.query(
                `UPDATE documents SET status = ? WHERE id = ?`,
                [newStatus, id]
            );
            if (updateResult.affectedRows === 0) {
                throw new Error("เกิดข้อผิดพลาดในการอัปเดตสถานะเอกสารในฐานข้อมูล");
            }

            await connection.query(
                `INSERT INTO document_status_logs (document_id, old_status, new_status, changed_by, changed_by_user_id, remarks, changed_at)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                [id, oldStatus, newStatus, username, userId, sanitizedRemarks || null]
            );

            auditRecord = await recordAuditEvent({
                documentId: id,
                actorUserId: actor.actorUserId,
                actorUsername: actor.actorUsername,
                actorRole: actor.actorRole,
                eventType: AUDIT_EVENTS.STATUS_CHANGE,
                beforeState: { status: oldStatus },
                afterState: { status: newStatus },
                details: {
                    remarks: sanitizedRemarks || null,
                    old_status_label: V3_STATUS_LABELS[oldStatus] || oldStatus,
                    new_status_label: V3_STATUS_LABELS[newStatus] || newStatus,
                    is_admin_override: isAdmin && !isStandardWorkflowStep
                },
                ipAddress: actor.ipAddress,
                connection
            });

            await connection.commit();
        } catch (txError) {
            await connection.rollback();
            throw txError;
        } finally {
            connection.release();
        }

        // 8. ดึงข้อมูลเอกสารและประวัติล่าสุดส่งกลับไปให้ Frontend
        const [updatedRows] = await pool.query(
            `SELECT d.*,
                    assignee.username AS assignee_username,
                    assignee.full_name AS assignee_full_name,
                    owner.username AS owner_username,
                    owner.full_name AS owner_full_name
             FROM documents d
             LEFT JOIN users assignee ON assignee.id = d.assignee_id
             LEFT JOIN users owner ON owner.id = d.owner_id
             WHERE d.id = ?`,
            [id]
        );
        const [historyRows] = await pool.query(
            `SELECT id, old_status, new_status, changed_by, remarks, changed_at
             FROM document_status_logs
             WHERE document_id = ?
             ORDER BY changed_at DESC LIMIT 1`,
            [id]
        );

        res.json({
            ok: true,
            message: `เปลี่ยนสถานะเอกสารเป็น "${V3_STATUS_LABELS[newStatus] || newStatus}" สำเร็จเรียบร้อย`,
            data: updatedRows[0],
            status_log: historyRows[0] || null,
            audit: auditRecord
        });

    } catch (error) {
        console.error("Update document status error:", error);
        res.status(500).json({ error: "Unable to update document status" });
    }
});

// ผู้มอบหมาย: ตรวจด้วย requireAction("assign") + canAccessDocument(..., "assign")
const ASSIGNEE_ROLES = ["faculty_staff", "responsible_person"];   // รับมอบหมายได้

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

// POST /api/documents/:id/assign - มอบหมายเอกสารให้ผู้รับผิดชอบ
app.post("/api/documents/:id/assign", requireCognitoAuth, loadUserRole, requireAction("assign"), async (req, res) => {
    // ตัวตนและ role มาจาก token + ฐานข้อมูล (loadUserRole) เท่านั้น ไม่เชื่อค่าจาก Frontend
    const actorId = req.userId;
    const actorRole = req.userRole;
    const actorUsername = req.auth.username || String(req.auth.sub);

    // ดึงชื่อเต็มของผู้มอบหมาย (Assigned By) จากฐานข้อมูลจริง เพื่อแสดงใน Audit Trail
    let actorFullName = req.dbUsername || actorUsername;
    try {
        const [actorRows] = await pool.query(
            "SELECT full_name, username FROM users WHERE id = ? LIMIT 1",
            [actorId]
        );
        if (actorRows.length) {
            actorFullName = actorRows[0].full_name || actorRows[0].username || actorFullName;
        }
    } catch (e) {
        console.warn("Lookup assigner name failed:", e.message);
    }

    const documentId = Number(req.params.id);
    const assigneeId = Number(req.body?.assignee_id);
    if (!Number.isInteger(documentId) || documentId <= 0) {
        return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง" });
    }
    if (!Number.isInteger(assigneeId) || assigneeId <= 0) {
        return res.status(400).json({ error: "กรุณาเลือกผู้รับมอบหมาย" });
    }
    const remarks = sanitizeInput(req.body?.remarks || "");

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // ล็อกแถวเอกสาร กันสองคนมอบหมายพร้อมกัน
        const [docRows] = await connection.query(
            "SELECT * FROM documents WHERE id = ? FOR UPDATE", [documentId]
        );
        if (docRows.length === 0) throw new HttpError(404, "ไม่พบเอกสารที่ระบุในระบบ");

        const doc = docRows[0];
        if (!(await checkDocumentAccess(req, doc, "assign", connection)).allowed) {
            throw new HttpError(403, "คุณไม่มีสิทธิ์มอบหมายเอกสารนี้");
        }
        // #79 หนังสือราชการ: ต้อง DIRECTED และมอบหมายให้ผู้รับที่หัวหน้าสั่งการเท่านั้น (ไม่งั้น 409)
        const officialDistribution = await assertOfficialDistribution(connection, doc, assigneeId);
        const oldStatus = doc.status || "Received";
        if (Object.hasOwn(req.body || {}, "expected_assignee_id") &&
            String(doc.assignee_id ?? "") !== String(req.body.expected_assignee_id ?? "")) {
            throw new HttpError(409, "ผู้รับมอบหมายเปลี่ยนแล้ว กรุณาเปิดรายละเอียดอีกครั้ง");
        }
        if (doc.assignee_id != null && Number(doc.assignee_id) === assigneeId) {
            throw new HttpError(409, "เอกสารนี้มอบหมายให้ผู้รับคนนี้อยู่แล้ว");
        }

        // ตรวจผู้รับ: มีอยู่จริง + ใช้งานได้ + บทบาทเหมาะสม
        const [aRows] = await connection.query(
            `SELECT u.id, u.username, u.full_name, u.is_active, r.name AS role
             FROM users u
             JOIN users_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE u.id = ?
             ORDER BY (r.name COLLATE utf8mb4_general_ci IN (?)) DESC LIMIT 1`,
            [assigneeId, ASSIGNEE_ROLES]
        );
        if (aRows.length === 0) {
            throw new HttpError(404, "ไม่พบผู้รับมอบหมาย หรือผู้รับยังไม่มีบทบาทในระบบ");
        }
        const assignee = aRows[0];
        if (!assignee.is_active) {
            throw new HttpError(422, "บัญชีผู้รับมอบหมายถูกปิดใช้งาน");
        }
        if (!ASSIGNEE_ROLES.includes(String(assignee.role).trim().toLowerCase())) {
            throw new HttpError(422, "ผู้รับมอบหมายมีบทบาทไม่เหมาะสมกับการรับผิดชอบเอกสาร");
        }

        const newStatus = oldStatus === "Received" ? "Assigned" : oldStatus;
        const isReassignment = doc.assignee_id != null;
        const assignmentAction = isReassignment ? "REASSIGN" : "ASSIGN";

        // ไม่แตะ owner_id เพื่อไม่ให้ผู้รับได้สิทธิ์เกินกว่าที่กำหนด
        await connection.query(
            "UPDATE documents SET assignee_id = ?, status = ? WHERE id = ?",
            [assigneeId, newStatus, documentId]
        );

        await connection.query(
            `INSERT INTO document_assignments
                (document_id, assigned_by_user_id, assigned_by_username, previous_assignee_id, new_assignee_id, action_type, remarks)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                documentId,
                String(actorId),
                actorUsername,
                doc.assignee_id != null ? String(doc.assignee_id) : null,
                String(assigneeId),
                assignmentAction,
                remarks || null
            ]
        );

        if (newStatus !== oldStatus) {
            await connection.query(
                `INSERT INTO document_status_logs (document_id, old_status, new_status, changed_by, changed_by_user_id, remarks, changed_at)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                [documentId, oldStatus, newStatus, actorUsername, String(actorId), remarks || "มอบหมายเอกสาร"]
            );
        }

        const auditRecord = await recordAuditEvent({
            documentId,
            actorUserId: String(req.auth.sub),
            actorUsername,
            actorRole,
            eventType: isReassignment ? AUDIT_EVENTS.REASSIGN : AUDIT_EVENTS.ASSIGN,
            beforeState: { assignee_id: doc.assignee_id, status: oldStatus },
            afterState: { assignee_id: assigneeId, status: newStatus },
            details: {
                // ผู้มอบหมาย (Assigned By) - ดึงจากข้อมูลผู้ใช้จริงฝั่ง Server
                assigned_by_id: actorId,
                assigned_by_username: actorUsername,
                assigned_by_name: actorFullName,
                // ผู้ถูกมอบหมาย (Assigned To) - ดึงจากฐานข้อมูลจริง ไม่ใช่ค่าที่ Frontend ส่งมา
                assigned_to_id: assigneeId,
                assigned_to_username: assignee.username,
                assigned_to_name: assignee.full_name || assignee.username,
                assignee_name: assignee.full_name || assignee.username,   // คงไว้เพื่อ Backward Compatibility
                previous_assignee_id: doc.assignee_id || null,
                new_assignee_id: assigneeId,
                action_type: assignmentAction,
                remarks: remarks || null
            },
            ipAddress: req.ip,
            connection
        });

        if (officialDistribution.distribute) {
            await completeOfficialDistribution(connection, {
                document: doc,
                headReview: officialDistribution.headReview,
                assigneeId,
                actionType: assignmentAction,
                actor: extractServerActor(req),
                audit: { AUDIT_EVENTS, recordAuditEvent }
            });
        }

        await connection.commit();

        const [rows] = await pool.query(
            `SELECT d.*,
                    u.username AS assignee_username,
                    u.full_name AS assignee_full_name,
                    owner.username AS owner_username,
                    owner.full_name AS owner_full_name
             FROM documents d
             LEFT JOIN users u ON u.id = d.assignee_id
             LEFT JOIN users owner ON owner.id = d.owner_id
             WHERE d.id = ?`,
            [documentId]
        );
        res.json({
            ok: true,
            message: `มอบหมายเอกสารให้ ${assignee.full_name || assignee.username} เรียบร้อยแล้ว`,
            data: rows[0],
            audit: auditRecord
        });
    } catch (error) {
        try { await connection.rollback(); } catch (rollbackError) {
            console.error("Assign rollback failed:", rollbackError);
        }
        if (error instanceof HeadReviewError) {
            return sendHeadReviewError(res, error);
        }
        if (error instanceof HttpError) {
            return res.status(error.status).json({ error: error.message });
        }
        console.error("Assign document error:", error);
        res.status(500).json({ error: "เกิดข้อผิดพลาดในการมอบหมายเอกสาร" });
    } finally {
        connection.release();
    }
});

// GET /api/assignees - รายชื่อผู้ที่รับมอบหมายได้ (สำหรับ dropdown) เฉพาะผู้มีสิทธิ์มอบหมาย
// #79 หัวหน้าสาขาใช้รายชื่อเดียวกันเลือกผู้รับตอนสั่งการ (canPerformAction "head_review")
function requireAssignOrHeadReview(req, res, next) {
    const roles = req.userRoles || [req.userRole];
    if (canPerformAction(roles, "assign") || canPerformAction(roles, "head_review")) return next();
    return res.status(403).json({ error: "Forbidden", code: "FORBIDDEN" });
}

app.get("/api/assignees", requireCognitoAuth, loadUserRole, requireAssignOrHeadReview, async (req, res) => {
    try {
        const roles = req.userRoles || [req.userRole];
        const privilegedAssigner = roles.some(r => ["admin", "document_officer", "branch_head"].includes(r));
        if (req.query.document_id || !privilegedAssigner) {
            const [[doc]] = await pool.query("SELECT * FROM documents WHERE id = ?", [String(req.query.document_id || "")]);
            const allowed = doc && (
                (await checkDocumentAccess(req, doc, "assign")).allowed ||
                canAccessDocument({ roles, userId: req.userId, document: doc, action: "head_review" })
            );
            if (!allowed) {
                return res.status(403).json({ error: "คุณไม่มีสิทธิ์มอบหมายเอกสารนี้" });
            }
        }
        const [rows] = await pool.query(
            `SELECT DISTINCT u.id, u.username, u.full_name, r.name AS role
             FROM users u
             JOIN users_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
             WHERE u.is_active = 1 AND r.name COLLATE utf8mb4_general_ci IN (?)
             ORDER BY u.username`,
            [ASSIGNEE_ROLES]
        );
        res.json({ data: rows, total: rows.length });
    } catch (error) {
        console.error("Fetch assignees error:", error);
        res.status(500).json({ error: "ไม่สามารถดึงรายชื่อผู้รับมอบหมายได้" });
    }
});

// GET /api/forward-recipients - รายชื่อผู้ใช้ที่รับเอกสารส่งต่อได้
app.get(
    "/api/forward-recipients",
    requireCognitoAuth,
    loadUserRole,
    requireAction("forward"),
    async (req, res) => {
        try {
            const [rows] = await pool.query(
                `SELECT DISTINCT u.id, u.username, u.full_name
                 FROM users u
                 JOIN users_roles ur ON ur.user_id = u.id
                 JOIN roles r ON r.id = ur.role_id
                 WHERE u.is_active = 1
                   AND r.name COLLATE utf8mb4_general_ci IN (?)
                 ORDER BY u.username`,
                [ASSIGNEE_ROLES]
            );

            return res.json({ data: rows, total: rows.length });
        } catch (error) {
            console.error("Fetch forwarding recipients error:", error);
            return res.status(500).json({
                error: "ไม่สามารถดึงรายชื่อผู้รับส่งต่อได้"
            });
        }
    }
);


// GET /api/documents/:id/assignments - ประวัติการมอบหมายของเอกสาร
app.get("/api/documents/:id/assignments", requireCognitoAuth, loadUserRole, async (req, res) => {
    const documentId = Number(req.params.id);
    if (!Number.isInteger(documentId) || documentId <= 0) {
        return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง" });
    }

    try {
        const [docRows] = await pool.query(
            "SELECT * FROM documents WHERE id = ?",
            [documentId]
        );
        if (docRows.length === 0) {
            return res.status(404).json({ error: "ไม่พบเอกสารที่ระบุในระบบ" });
        }

        const doc = docRows[0];
        const canViewDocument = (await checkDocumentAccess(req, doc, "read")).allowed;
        if (!canViewDocument) {
            return res.status(403).json({ error: "คุณไม่มีสิทธิ์ดูประวัติการมอบหมายของเอกสารนี้" });
        }

        const [rows] = await pool.query(
            `SELECT a.id, a.assigned_by_user_id, a.assigned_by_username,
                    a.previous_assignee_id, a.new_assignee_id, a.action_type, a.remarks, a.assigned_at,
                    pu.username AS previous_assignee_name,
                    pu.full_name AS previous_assignee_full_name,
                    nu.username AS new_assignee_name,
                    nu.full_name AS new_assignee_full_name
             FROM document_assignments a
             LEFT JOIN users pu ON (a.previous_assignee_id REGEXP '^[0-9]+$' AND pu.id = CAST(a.previous_assignee_id AS UNSIGNED))
             LEFT JOIN users nu ON (a.new_assignee_id REGEXP '^[0-9]+$' AND nu.id = CAST(a.new_assignee_id AS UNSIGNED))
             WHERE a.document_id = ?
             ORDER BY a.assigned_at ASC, a.id ASC`,
            [documentId]
        );

        res.json({
            ok: true,
            document_id: documentId,
            reference_no: doc.reference_no,
            current_assignee_id: doc.assignee_id,
            history: rows
        });
    } catch (error) {
        console.error("Fetch assignment history error:", error);
        res.status(500).json({ error: "ไม่สามารถดึงประวัติการมอบหมายได้" });
    }
});

// POST /api/documents/:id/forward - ส่งต่อเอกสาร (Task 1, 4, 5, 6, 7)
app.post("/api/documents/:id/forward", requireCognitoAuth, loadUserRole, requireAction("forward"), async (req, res) => {
    try {
        const { id } = req.params;
        const { new_assignee_id, new_assignee_name, receiver_name, remarks, reason, expected_assignee_id } = req.body || {};

        const actor = extractServerActor(req);

        if (!new_assignee_id && !receiver_name) {
            return res.status(400).json({
                error: "กรุณาระบุผู้รับส่งต่อ (new_assignee_id หรือ receiver_name is required)"
            });
        }

        const sanitizedNewAssigneeId = new_assignee_id ? String(new_assignee_id).trim() : null;
        const sanitizedAssigneeName = sanitizeInput(new_assignee_name || "");
        const sanitizedReceiverName = sanitizeInput(receiver_name || "");
        if (
            sanitizedNewAssigneeId &&
            !/^[1-9]\d*$/.test(sanitizedNewAssigneeId)
        ) {
            return res.status(400).json({
                error: "รหัสผู้รับส่งต่อไม่ถูกต้อง"
            });
        }

        const sanitizedRemarks = sanitizeInput(remarks || "");
        const sanitizedReason = sanitizeInput(reason || "");

        const connection = await pool.getConnection();
        let auditRecord = null;
        let updatedDoc = null;

        try {
            await connection.beginTransaction();

            const [docRows] = await connection.query("SELECT * FROM documents WHERE id = ? FOR UPDATE", [id]);
            if (docRows.length === 0) {
                await connection.rollback();
                return res.status(404).json({ error: "ไม่พบเอกสารที่ระบุในระบบ" });
            }

            const doc = docRows[0];
            // client บอกว่าตอนกดเห็นผู้ถือเป็นใคร ถ้าไม่ตรง = มีคนชิงส่งต่อไปก่อนแล้ว -> 409
            // (ต้องเช็กก่อน checkDocumentAccess ไม่งั้นผู้แพ้จะได้ 403 แทน)
            if (
                expected_assignee_id != null &&
                String(doc.assignee_id ?? "") !== String(expected_assignee_id).trim()
            ) {
                await connection.rollback();
                return sendError(res, 409, "DOCUMENT_CONFLICT",
                    "เอกสารถูกดำเนินการโดยผู้อื่นแล้ว กรุณารีเฟรชแล้วลองใหม่");
            }
            if (!(await checkDocumentAccess(req, doc, "forward", connection)).allowed) {
                await connection.rollback();
                return res.status(403).json({ error: "Forbidden" });
            }
            if (
                sanitizedNewAssigneeId &&
                doc.assignee_id != null &&
                String(doc.assignee_id) === sanitizedNewAssigneeId
            ) {
                await connection.rollback();
                return res.status(409).json({
                    error: "เอกสารนี้ส่งต่อให้ผู้รับคนนี้อยู่แล้ว"
                });
            }

            const forwardableStatuses = ["Received", "Assigned", "Processing"];
            const currentStatus = String(doc.status || "Received");

            if (!forwardableStatuses.includes(currentStatus)) {
                await connection.rollback();
                return res.status(409).json({
                    error: `ไม่สามารถส่งต่อเอกสารในสถานะ ${currentStatus} ได้`
                });
            }

            // #79 หนังสือราชการ: กติกาเดียวกับ /assign (ส่งต่อตาม receiver_name อย่างเดียวไม่นับเป็นผู้รับที่สั่งการ)
            let officialDistribution;
            try {
                officialDistribution = await assertOfficialDistribution(connection, doc, sanitizedNewAssigneeId);
            } catch (gateError) {
                await connection.rollback();
                if (gateError instanceof HeadReviewError) return sendHeadReviewError(res, gateError);
                throw gateError;
            }

            // ชื่อผู้ถูกมอบหมาย (Assigned To) จะถูกดึงจากฐานข้อมูลจริง (ไม่พึ่งค่าที่ Frontend ส่งมา)
            let targetAssigneeUsername = null;
            let targetAssigneeFullName = null;
            if (sanitizedNewAssigneeId) {
                const [targetRows] = await connection.query(
                    `SELECT u.id, u.username, u.full_name FROM users u JOIN users_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
                     WHERE u.id=? AND u.is_active=1 AND r.name COLLATE utf8mb4_general_ci IN (?)`, [sanitizedNewAssigneeId, ASSIGNEE_ROLES]
                );
                if (!targetRows.length) { await connection.rollback(); return res.status(400).json({ error: "Invalid assignee" }); }
                targetAssigneeUsername = targetRows[0].username;
                targetAssigneeFullName = targetRows[0].full_name || targetRows[0].username;
            }

            // ดึงชื่อเต็มของผู้ส่งต่อ/ผู้มอบหมาย (Assigned By) จากฐานข้อมูลจริง
            let forwarderFullName = actor.actorUsername;
            try {
                const [fwdRows] = await connection.query(
                    "SELECT full_name, username FROM users WHERE id = ? LIMIT 1",
                    [actor.actorUserId]
                );
                if (fwdRows.length) {
                    forwarderFullName = fwdRows[0].full_name || fwdRows[0].username || forwarderFullName;
                }
            } catch (e) {
                console.warn("Lookup forwarder name failed:", e.message);
            }

            const newStatus = sanitizedNewAssigneeId && currentStatus === "Received"
                ? "Assigned"
                : currentStatus;

            // บันทึกผู้รับผิดชอบและสถานะใน transaction เดียวกัน
            await connection.query(
                `UPDATE documents 
                 SET assignee_id = COALESCE(?, assignee_id),
                     receiver_name = COALESCE(?, receiver_name),
                     status = ?
                 WHERE id = ?`,
                [sanitizedNewAssigneeId, sanitizedReceiverName || null, newStatus, id]
            );

            // บันทึกลงตาราง document_assignments
            await connection.query(
                `INSERT INTO document_assignments 
                    (document_id, assigned_by_user_id, assigned_by_username, previous_assignee_id, new_assignee_id, action_type, remarks)
                 VALUES (?, ?, ?, ?, ?, 'FORWARD', ?)`,
                [
                    id,
                    actor.actorUserId,
                    actor.actorUsername,
                    doc.assignee_id ? String(doc.assignee_id) : null,
                    sanitizedNewAssigneeId || sanitizedReceiverName,
                    sanitizedRemarks || sanitizedReason || null
                ]
            );

            // บันทึก Audit Trail ส่วนกลาง (Task 2, 3, 4, 6)
            auditRecord = await recordAuditEvent({
                documentId: id,
                actorUserId: actor.actorUserId,
                actorUsername: actor.actorUsername,
                actorRole: actor.actorRole,
                eventType: AUDIT_EVENTS.FORWARD,
                beforeState: {
                    owner_id: doc.owner_id,
                    assignee_id: doc.assignee_id,
                    receiver_name: doc.receiver_name,
                    status: doc.status
                },
                afterState: {
                    owner_id: doc.owner_id,
                    assignee_id: sanitizedNewAssigneeId || doc.assignee_id,
                    receiver_name: sanitizedReceiverName || doc.receiver_name,
                    status: newStatus
                },
                details: {
                    // ผู้ส่งต่อ/ผู้มอบหมาย (Assigned By) - ดึงจากข้อมูลผู้ใช้จริงฝั่ง Server
                    assigned_by_id: actor.actorUserId,
                    assigned_by_username: actor.actorUsername,
                    assigned_by_name: forwarderFullName,
                    // ผู้ถูกมอบหมาย (Assigned To) - ดึงจากฐานข้อมูลจริง (ถ้าส่งต่อให้บุคคล)
                    assigned_to_id: sanitizedNewAssigneeId || null,
                    assigned_to_username: targetAssigneeUsername,
                    assigned_to_name: targetAssigneeFullName || sanitizedReceiverName || sanitizedAssigneeName || null,
                    new_assignee_name: targetAssigneeFullName || sanitizedAssigneeName || null,   // คงไว้เพื่อ Backward Compatibility
                    previous_assignee_id: doc.assignee_id || null,
                    new_assignee_id: sanitizedNewAssigneeId || null,
                    receiver_name: sanitizedReceiverName || null,
                    reason: sanitizedReason || null,
                    remarks: sanitizedRemarks || null
                },
                ipAddress: actor.ipAddress,
                connection
            });

            if (officialDistribution.distribute) {
                await completeOfficialDistribution(connection, {
                    document: doc,
                    headReview: officialDistribution.headReview,
                    assigneeId: Number(sanitizedNewAssigneeId),
                    actionType: "FORWARD",
                    actor,
                    audit: { AUDIT_EVENTS, recordAuditEvent }
                });
            }

            await connection.commit();

            const [rows] = await pool.query(
                `SELECT d.*,
                        assignee.username AS assignee_username,
                        assignee.full_name AS assignee_full_name,
                        owner.username AS owner_username,
                        owner.full_name AS owner_full_name
                 FROM documents d
                 LEFT JOIN users assignee ON assignee.id = d.assignee_id
                 LEFT JOIN users owner ON owner.id = d.owner_id
                 WHERE d.id = ?`,
                [id]
            );
            updatedDoc = rows[0];

        } catch (txErr) {
            await connection.rollback();
            throw txErr;
        } finally {
            connection.release();
        }

        res.json({
            ok: true,
            message: `ส่งต่อเอกสารเรียบร้อยแล้ว`,
            data: updatedDoc,
            audit: auditRecord
        });

    } catch (error) {
        console.error("Forward document error:", error);
        res.status(500).json({ error: "Unable to forward document" });
    }
});

// DELETE /api/documents/:id - ลบรายการเอกสาร (เฉพาะบทบาท admin เท่านั้น) เชื่อมต่อไปยังฐานข้อมูลและ S3
app.delete("/api/documents/:id", requireCognitoAuth, loadUserRole, requireAction("delete"), async (req, res) => {
    try {
        const { id } = req.params;
        const actor = extractServerActor(req);

        // 1. สิทธิ์ลบ (เฉพาะ Admin) ตรวจแล้วโดย requireAction("delete")

        const docId = Number(id);
        if (!Number.isInteger(docId) || docId <= 0) {
            return res.status(400).json({ error: "รหัสเอกสารไม่ถูกต้อง" });
        }

        const connection = await pool.getConnection();
        let targetDoc = null;

        try {
            await connection.beginTransaction();

            // ค้นหาเอกสารก่อนลบ
            const [docRows] = await connection.query(
                "SELECT id, reference_no, document_number, subject, file_key, assignee_id FROM documents WHERE id = ? FOR UPDATE",
                [docId]
            );

            if (docRows.length === 0) {
                await connection.rollback();
                return res.status(404).json({ error: "ไม่พบเอกสารที่ต้องการลบในระบบ" });
            }

            targetDoc = docRows[0];

            // ลบข้อมูลที่เกี่ยวข้องในตารางลูก (Child tables)
            if (!(await checkDocumentAccess(req, targetDoc, "delete", connection)).allowed) {
                await connection.rollback();
                return res.status(403).json({ error: "คุณไม่มีสิทธิ์ลบเอกสารนี้" });
            }
            await connection.query("DELETE FROM document_files WHERE document_id = ?", [docId]);
            await connection.query("DELETE FROM document_assignments WHERE document_id = ?", [docId]);
            await connection.query("DELETE FROM document_status_logs WHERE document_id = ?", [docId]);
            // ไม่ลบ document_audit_trails ตรง ๆ เพราะมี trigger ป้องกันการลบ (immutable)
            // แถว audit ของเอกสารนี้จะถูกลบตาม FK ON DELETE CASCADE เมื่อลบ documents ด้านล่าง
            // ข้อควรรู้: MySQL ไม่เรียก trigger กับแถวที่ถูกลบผ่าน CASCADE ประวัติของเอกสารที่ถูกลบจึงหายไปด้วย

            // ลบเอกสารจากตาราง documents
            const [deleteResult] = await connection.query("DELETE FROM documents WHERE id = ?", [docId]);
            if (deleteResult.affectedRows === 0) {
                throw new Error("เกิดข้อผิดพลาดในการลบเอกสารออกจากฐานข้อมูล");
            }

            await connection.commit();
        } catch (txErr) {
            await connection.rollback();
            throw txErr;
        } finally {
            connection.release();
        }

        // ลบไฟล์แนบออกจาก S3 (ถ้ามี)
        if (targetDoc && targetDoc.file_key) {
            try {
                await deleteS3Object(targetDoc.file_key);
            } catch (s3Err) {
                console.warn("Delete S3 file warning:", s3Err.message);
            }
        }

        const docIdentifier = targetDoc.document_number || targetDoc.reference_no || `#${docId}`;
        res.json({
            ok: true,
            message: `ลบเอกสาร "${docIdentifier}" ออกจากระบบเรียบร้อยแล้ว`,
            deleted_id: docId
        });

    } catch (error) {
        console.error("Delete document error:", error);
        res.status(500).json({ error: "เกิดข้อผิดพลาดในการลบเอกสารออกจากระบบ" });
    }
});

// GET /api/documents/:id/audit-trail - ตรวจสอบประวัติ Audit Trail ของเอกสารตาม Role/Permission Matrix (Task 8)
app.get("/api/documents/:id/audit-trail", requireCognitoAuth, loadUserRole, async (req, res) => {
    try {
        const { id } = req.params;
        const [docRows] = await pool.query("SELECT * FROM documents WHERE id = ?", [id]);
        if (docRows.length === 0) {
            return res.status(404).json({ error: "ไม่พบเอกสารที่ระบุในระบบ" });
        }

        const doc = docRows[0];

        // ตรวจสอบสิทธิ์การเข้าถึงประวัติตาม Role/Permission Matrix (Task 8)
        const access = await checkDocumentAccess(req, doc, "read");

        if (!access.allowed) {
            return res.status(403).json({
                error: access.reason || "คุณไม่มีสิทธิ์เข้าถึงประวัติ Audit Trail ของเอกสารนี้"
            });
        }

        const auditList = await getAuditTrailByDocumentId(id, {
            eventType: req.query.event_type,
            startDate: req.query.from_date,
            endDate: req.query.to_date
        });

        res.json({
            ok: true,
            document_id: id,
            reference_no: doc.reference_no,
            subject: doc.subject,
            current_status: doc.status,
            total: auditList.length,
            history: auditList
        });

    } catch (error) {
        console.error("Fetch audit trail error:", error);
        res.status(500).json({ error: "Unable to fetch audit trail" });
    }
});

// GET /api/audit-trails - เรียกดู Audit Trail รวมทั้งระบบ สำหรับผู้ดูแลระบบ (Admin) หรือ ผู้บริหาร (Executive) (Task 8)
app.get("/api/audit-trails", requireCognitoAuth, loadUserRole, async (req, res) => {
    try {
        const roles = (req.userRoles || [req.userRole])
            .map(role => String(role || "").trim().toLowerCase());

        // System-wide audit is available to Admin, Document Officer, and Executive.
        if (!roles.some(role => ["admin", "document_officer", "executive"].includes(role))) {
            return res.status(403).json({
                error: "คุณไม่มีสิทธิ์เข้าถึงประวัติการตรวจสอบทั้งระบบ (ต้องการสิทธิ์ Admin, Document Officer หรือ Executive เท่านั้น)"
            });
        }

        const result = await queryAuditTrails({
            page: req.query.page,
            limit: req.query.limit,
            documentId: req.query.document_id,
            eventType: req.query.event_type,
            actorUserId: req.query.actor_id,
            startDate: req.query.from_date,
            endDate: req.query.to_date
        });

        res.json({
            ok: true,
            ...result
        });

    } catch (error) {
        console.error("Query audit trails error:", error);
        res.status(500).json({ error: "Unable to query audit trails" });
    }
});

// ป้องกันผู้ใช้ทั่วไปแก้ไขหรือลบประวัติ Audit Trail (Task 9 - Immutability & Tamper Protection)
app.all(["/api/documents/:id/audit-trail", "/api/audit-trails"], (req, res, next) => {
    if (["PUT", "PATCH", "DELETE", "POST"].includes(req.method)) {
        return res.status(405).json({
            error: "Method Not Allowed: ประวัติ Audit Trail ได้รับการคุ้มครองความถูกต้องและไม่สามารถแก้ไขหรือลบได้ (Immutable & Append-Only Record)"
        });
    }
    next();
});

// Get document types
app.get("/api/document-types", async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT DISTINCT document_type
            FROM documents
            WHERE document_type IS NOT NULL
              AND document_type <> ''
            ORDER BY document_type
        `);

        const data = rows.map(row => row.document_type);

        res.json({
            data: data
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            error: "Failed to fetch document types"
        });
    }
});

// GET receiving channels
app.get("/api/receiving-channels", async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT code, name FROM channels ORDER BY name, code"
        );
        res.json({ data: rows });
    } catch (error) {
        console.error("Failed to fetch receiving channels:", error);
        res.status(500).json({
            error: "Failed to fetch receiving channels"
        });
    }
});

// รองรับไฟล์: PDF, DOCX, JPG/JPEG, PNG, XLSX, PPTX
//เพิ่มตรวจ role ของผู้ใช้ก่อนอนุญาตให้สร้าง upload URL
app.get(
    "/api/documents/:id/upload-url",
    requireCognitoAuth,
    loadUserRole,
    requireAction("upload"),
    async (req, res) => {
        try {
            const { id } = req.params;
            const { fileName, contentType, fileSize } = req.query;

            if (!fileName) {
                return res.status(400).json({
                    error: "fileName is required"
                });
            }

            // ตรวจสอบเอกสารว่ามีอยู่จริงไหมก่อน
            const [docRows] = await pool.query("SELECT * FROM documents WHERE id = ?", [id]);
            if (docRows.length === 0) {
                return res.status(404).json({ error: "Document not found" });
            }

            const access = await checkDocumentAccess(req, docRows[0], "upload");
            if (!access.allowed) {
                return res.status(403).json({ error: access.reason || "Permission Denied: ไม่มีสิทธิ์อัปโหลดไฟล์" });
            }

            // รายการประเภทไฟล์ที่ระบบรองรับ (Upload: PDF, DOCX, JPG/JPEG, PNG, XLSX, PPTX)
            const allowedTypes = {
                ".pdf": "application/pdf",
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                // backwards compatibility
                ".doc": "application/msword",
                ".xls": "application/vnd.ms-excel",
                ".ppt": "application/vnd.ms-powerpoint"
            };

            const extension = path.extname(fileName).toLowerCase();
            const requestedSize = Number(fileSize);
            if (!Number.isInteger(requestedSize) || requestedSize <= 0 || requestedSize > 10 * 1024 * 1024) {
                return res.status(400).json({ error: "File size must be between 1 byte and 10 MB" });
            }

            if (!allowedTypes[extension]) {
                return res.status(400).json({
                    error: "Unsupported file type. Allowed: PDF, DOCX, JPG/JPEG, PNG, XLSX, PPTX"
                });
            }

            // จัดการ Content Type ให้ถูกต้อง (หากเบราว์เซอร์ส่ง generic มา ให้ใช้ค่าที่ถูกต้องตาม extension)
            const expectedType = allowedTypes[extension];
            if (contentType && !["application/octet-stream", "application/x-zip-compressed", expectedType].includes(contentType)) {
                return res.status(400).json({ error: "File MIME type does not match its extension" });
            }
            const finalContentType = expectedType;

            // Prevent path traversal
            if (fileName.includes("/") || fileName.includes("\\")) {
                return res.status(400).json({
                    error: "Invalid file name"
                });
            }

            // Remove control characters but keep Thai characters
            const safeFileName = fileName
                .replace(/[\u0000-\u001F\u007F]/g, "")
                .trim();

            if (!safeFileName) {
                return res.status(400).json({
                    error: "Invalid file name"
                });
            }

            // Check document exists
            const [rows] = await pool.query(
                "SELECT * FROM documents WHERE id = ?",
                [id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    error: "Document not found"
                });
            }

            // Create unique file key
            const fileKey = `documents/${id}/${Date.now()}-${safeFileName}`;

            // Generate presigned upload URL
            // Generate presigned upload URL
            const uploadUrl = await createUploadUrl(
                fileKey,
                finalContentType
            );

            // ส่ง URL ให้ Frontend เพียงครั้งเดียว
            // ยังไม่บันทึก Metadata เพราะผู้ใช้ยังไม่ได้ Upload ไฟล์จริง
            return res.json({
                document_id: id,
                file_name: safeFileName,
                file_size: requestedSize,
                mime_type: finalContentType,
                upload_url: uploadUrl,
                file_key: fileKey
            });

        } catch (error) {
            console.error(error);
            res.status(500).json({
                error: "Failed to create upload URL"
            });
        }
    });

// Endpoint สำหรับ Direct Upload ไฟล์ขึ้น S3 ผ่าน Backend โดยตรง (Bypass Browser CORS 100%)

app.post(
    "/api/documents/:id/upload-direct",
    requireCognitoAuth,
    loadUserRole,
    requireAction("upload"),
    express.raw({ type: "*/*", limit: "10mb" }),
    async (req, res) => {

        try {
            const { id } = req.params;
            const fileName = req.query.fileName || req.headers["x-filename"] || `file-${Date.now()}`;
            const contentType = req.query.contentType || req.headers["content-type"] || "application/octet-stream";

            const [docRows] = await pool.query("SELECT * FROM documents WHERE id = ?", [id]);
            if (docRows.length === 0) {
                return res.status(404).json({ error: "Document not found" });
            }

            if (!(await checkDocumentAccess(req, docRows[0], "upload")).allowed) return res.status(403).json({ error: "Forbidden" });
            if (!Buffer.isBuffer(req.body) || req.body.length === 0 || req.body.length > 10 * 1024 * 1024) return res.status(400).json({ error: "Invalid file size" });

            const safeFileName = decodeURIComponent(fileName).replace(/[\u0000-\u001F\u007F]/g, "").trim();
            if (!safeFileName || /[\\/]/.test(safeFileName)) return res.status(400).json({ error: "Invalid file name" });
            const finalContentType = getMimeTypeByExtension(safeFileName);

            if (
                finalContentType === "application/octet-stream" ||
                (contentType !== finalContentType &&
                    contentType !== "application/octet-stream")
            ) {
                return res.status(400).json({
                    error: "Unsupported or mismatched file type"
                });
            }

            // คำนวณ Hash ก่อนอัปโหลดขึ้น S3
            const fileHash = calculateFileHash(req.body);

            // ตรวจไฟล์ซ้ำกับเอกสารอื่น
            const duplicateFile = await findDuplicateFileHash(fileHash, id);

            if (duplicateFile) {
                return res.status(409).json({
                    error: "ไฟล์นี้มีเนื้อหาซ้ำกับเอกสารอื่นในระบบ",
                    code: "DUPLICATE_FILE_CONTENT",
                    duplicate_document_id: duplicateFile.document_id,
                    duplicate_document_number: duplicateFile.document_number,
                    duplicate_file_name: duplicateFile.file_name
                });
            }

            const fileKey = `documents/${id}/${Date.now()}-${safeFileName}`;

            try {
                await uploadObjectBuffer(fileKey, req.body, finalContentType);
            } catch (s3Err) {
                console.warn("Direct upload S3 warning (saving to local storage fallback):", s3Err.message);
                const localDir = path.join(__dirname, "uploads", String(id));
                if (!fs.existsSync(localDir)) {
                    fs.mkdirSync(localDir, { recursive: true });
                }
                fs.writeFileSync(path.join(localDir, safeFileName), req.body);
            }

            await pool.query("UPDATE documents SET file_key = ? WHERE id = ?", [fileKey, id]);

            const [existingFiles] = await pool.query(
                "SELECT id FROM document_files WHERE document_id = ?",
                [id]
            );

            if (existingFiles.length > 0) {
                await pool.query(
                    `UPDATE document_files
         SET file_name = ?,
             file_path = ?,
             file_size = ?,
             mime_type = ?,
             file_hash = ?,
             uploaded_at = CURRENT_TIMESTAMP
         WHERE document_id = ?`,
                    [
                        safeFileName,
                        fileKey,
                        req.body.length,
                        finalContentType,
                        fileHash,
                        id
                    ]
                );
            } else {
                await pool.query(
                    `INSERT INTO document_files
         (document_id, file_name, file_path, file_size, mime_type, file_hash, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                    [
                        id,
                        safeFileName,
                        fileKey,
                        req.body.length,
                        finalContentType,
                        fileHash
                    ]
                );
            }

            res.json({
                ok: true,
                document_id: id,
                file_key: fileKey,
                file_name: safeFileName,
                file_size: req.body.length
            });
        } catch (error) {
            console.error("Direct upload error:", error);
            res.status(500).json({ error: "Failed to upload file" });
        }
    });

// Endpoint สำหรับบันทึก/ยืนยัน Metadata ไฟล์หลังการ Upload สำเร็จ
app.post(
    "/api/documents/:id/file-metadata",
    requireCognitoAuth,
    loadUserRole,
    requireAction("upload"),
    async (req, res) => {
        try {
            const { id } = req.params;
            const { fileName, fileSize, mimeType, fileKey } = req.body;

            if (!fileName) {
                return res.status(400).json({ error: "fileName is required" });
            }

            const [docRows] = await pool.query("SELECT * FROM documents WHERE id = ?", [id]);
            if (docRows.length === 0) {
                return res.status(404).json({ error: "Document not found" });
            }

            // [เพิ่มใหม่] ตรวจสอบสิทธิ์ก่อนยอมให้บันทึก Metadata ไฟล์
            const access = await checkDocumentAccess(req, docRows[0], "upload");
            if (!access.allowed) {
                return res.status(403).json({ error: access.reason || "Permission Denied" });
            }

            const safeFileName = fileName.replace(/[\u0000-\u001F\u007F]/g, "").trim();
            const finalKey = fileKey;

            if (
                !finalKey ||
                !finalKey.startsWith(`documents/${id}/`)
            ) {
                return res.status(400).json({
                    error: "Invalid file key"
                });
            }
            const finalMime = mimeType || getMimeTypeByExtension(safeFileName);
            const parsedSize = fileSize ? Number(fileSize) : null;

            if (!Number.isInteger(parsedSize) || parsedSize <= 0 || parsedSize > 10 * 1024 * 1024 || finalMime !== getMimeTypeByExtension(safeFileName)) return res.status(400).json({ error: "Invalid file metadata" });
            const storedObject = await getObjectMetadata(finalKey);
            if (storedObject.ContentLength !== parsedSize || (storedObject.ContentType && storedObject.ContentType !== finalMime)) return res.status(400).json({ error: "Uploaded file metadata does not match" });
            // อ่านเนื้อหาไฟล์จาก S3 เพื่อคำนวณ Hash จริงที่ Backend
            const s3File = await getObjectBuffer(finalKey);

            if (!s3File || !Buffer.isBuffer(s3File.buffer)) {
                return res.status(500).json({
                    error: "Unable to verify uploaded file content"
                });
            }

            const fileHash = calculateFileHash(s3File.buffer);

            // ตรวจไฟล์ซ้ำกับเอกสารอื่น
            const duplicateFile = await findDuplicateFileHash(fileHash, id);

            if (duplicateFile) {
                return res.status(409).json({
                    error: "ไฟล์นี้มีเนื้อหาซ้ำกับเอกสารอื่นในระบบ",
                    code: "DUPLICATE_FILE_CONTENT",
                    duplicate_document_id: duplicateFile.document_id,
                    duplicate_document_number: duplicateFile.document_number,
                    duplicate_file_name: duplicateFile.file_name
                });
            }

            // Update or Insert into document_files
            const [existingFiles] = await pool.query(
                "SELECT id FROM document_files WHERE document_id = ?",
                [id]
            );

            if (existingFiles.length > 0) {
                await pool.query(
                    `UPDATE document_files
         SET file_name = ?,
             file_path = ?,
             file_size = ?,
             mime_type = ?,
             file_hash = ?,
             uploaded_at = CURRENT_TIMESTAMP
         WHERE document_id = ?`,
                    [
                        safeFileName,
                        finalKey,
                        parsedSize,
                        finalMime,
                        fileHash,
                        id
                    ]
                );
            } else {
                await pool.query(
                    `INSERT INTO document_files
         (document_id, file_name, file_path, file_size, mime_type, file_hash, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
                    [
                        id,
                        safeFileName,
                        finalKey,
                        parsedSize,
                        finalMime,
                        fileHash
                    ]
                );
            }

            // Update documents หลังตรวจสอบไฟล์ผ่านแล้ว
            await pool.query(
                "UPDATE documents SET file_key = ? WHERE id = ?",
                [finalKey, id]
            );

            res.json({
                ok: true,
                document_id: id,
                file_name: safeFileName,
                file_key: finalKey,
                file_size: parsedSize,
                mime_type: finalMime
            });

        } catch (error) {
            console.error("Save metadata error:", error);
            res.status(500).json({ error: "Failed to save file metadata" });
        }
    });

// Create S3 preview URL พร้อมตรวจสอบสิทธิ์
// เฉพาะ PDF, JPG/JPEG และ PNG สามารถแสดงตัวอย่างได้
// สำหรับ DOCX, XLSX, PPTX จะส่ง metadata กลับเพื่อให้แสดงปุ่มดาวน์โหลด
app.get(
    "/api/documents/:id/preview-url",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");
        try {
            const { id } = req.params;

            const [rows] = await pool.query(
                `
            SELECT 
                d.*,
                f.file_name,
                f.file_size,
                f.mime_type
            FROM documents d
            LEFT JOIN document_files f ON d.id = f.document_id
            WHERE d.id = ?
            `,
                [id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    error: "Document not found"
                });
            }

            const doc = rows[0];
            const fileKey = doc.file_key;

            const access = await checkDocumentAccess(req, doc, "read");
            if (!access.allowed) return res.status(403).json({ error: "Forbidden" });

            if (!fileKey) {
                return res.status(404).json({
                    error: "Document file not found"
                });
            }

            // ตรวจสอบสิทธิ์การเข้าถึง
            const finalFileName = doc.file_name || extractFileNameFromKey(fileKey);
            const ext = finalFileName ? path.extname(finalFileName).toLowerCase() : "";
            const canPreview = PREVIEWABLE_EXTENSIONS.includes(ext);
            const resolvedMime = doc.mime_type || getMimeTypeByExtension(finalFileName);

            let previewUrl = null;
            let downloadUrl = null;
            let delivery = "presigned_url";
            try {
                if (canPreview) {
                    previewUrl = await createDownloadUrl(fileKey, {
                        disposition: "inline",
                        fileName: finalFileName,
                        contentType: resolvedMime,
                        expiresIn: 300
                    });
                }
                downloadUrl = await createDownloadUrl(fileKey, {
                    disposition: "attachment",
                    fileName: finalFileName,
                    contentType: resolvedMime,
                    expiresIn: 300
                });
            } catch (s3Err) {
                console.warn("createDownloadUrl in preview-url endpoint fallback:", s3Err.message);
                previewUrl = `/api/documents/${id}/preview-file`;
                downloadUrl = `/api/documents/${id}/download-file`;
                delivery = "authenticated_fallback";
            }

            await auditDocumentFileAccess(req, id, "preview_and_download_urls", delivery);

            res.json({
                document_id: id,
                file_name: finalFileName,
                file_size: doc.file_size,
                mime_type: resolvedMime,
                file_extension: ext,
                can_preview: canPreview,
                preview_url: previewUrl,
                download_url: downloadUrl
            });

        } catch (error) {
            console.error(error);
            res.status(500).json({
                error: "Failed to generate preview URL"
            });
        }
    }
);

// Helper ฟังก์ชันดึง Buffer ของไฟล์จริงจาก S3 โดยตรง (ลบ Fallback ที่นำภาพหรือไฟล์อื่นมาแสดงแทนออกทั้งหมด)
async function getDocumentFileBuffer(doc) {
    if (!doc.file_key) return null;
    const finalFileName = doc.file_name || extractFileNameFromKey(doc.file_key) || "document";

    try {
        const s3Data = await getObjectBuffer(doc.file_key);
        return {
            buffer: s3Data.buffer,
            mime: doc.mime_type || s3Data.contentType || getMimeTypeByExtension(finalFileName),
            fileName: finalFileName
        };
    } catch (error) {
        console.error(`S3 getObjectBuffer error for key "${doc.file_key}":`, error.name, error.message);
        return null;
    }
}

// Endpoint สตรีมไฟล์สำหรับ Preview (Inline)
app.get("/api/documents/:id/view-file", requireCognitoAuth, loadUserRole, async (req, res) => {
    try {
        const { id } = req.params;

        const [rows] = await pool.query(
            `
            SELECT 
                d.*,
                f.file_name,
                f.file_size,
                f.mime_type
            FROM documents d
            LEFT JOIN document_files f ON d.id = f.document_id
            WHERE d.id = ?
            `,
            [id]
        );

        if (rows.length === 0) {
            return res.status(404).send("Document or file not found");
        }

        const doc = rows[0];
        const access = await checkDocumentAccess(req, doc, "read");
        if (!access.allowed) {
            return res.status(403).send("Forbidden");
        }
        if (!doc.file_key) return res.status(404).send("Document or file not found");

        const fileData = await getDocumentFileBuffer(doc);
        if (!fileData) {
            return res.status(404).send("File content not found");
        }

        const safeAsciiName = fileData.fileName.replace(/[^\x20-\x7E]/g, "_");
        const encodedName = encodeURIComponent(fileData.fileName);

        res.setHeader("Content-Type", fileData.mime);
        res.setHeader("Content-Disposition", `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`);
        res.setHeader("Content-Length", fileData.buffer.length);
        res.send(fileData.buffer);

    } catch (error) {
        console.error("View file error:", error);
        res.status(500).send("Error previewing file");
    }
});

// Direct S3 download with document read authorization
app.get(
    "/api/documents/:id/download-file",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        try {
            const { id } = req.params;

            const [rows] = await pool.query(
                `SELECT d.owner_id, d.assignee_id, d.file_key,
                        f.id AS file_metadata_id, f.file_name, f.file_size, f.mime_type
                 FROM documents d
                 LEFT JOIN document_files f ON d.id = f.document_id
                 WHERE d.id = ?`,
                [id]
            );

            if (rows.length === 0) {
                return res.status(404).json({ error: "Document or file not found" });
            }

            const doc = rows[0];
            const access = await checkDocumentAccess(req, doc, "read");
            if (!access.allowed) return res.status(403).json({ error: "Forbidden" });
            if (!doc.file_metadata_id || !doc.file_key) {
                return res.status(404).json({ error: "Document or file not found" });
            }

            const rawFileName = doc.file_name || extractFileNameFromKey(doc.file_key) || "document";
            const fileName = rawFileName
                .replace(/[\u0000-\u001F\u007F]/g, "")
                .replace(/[\\/""]/g, "_")
                .trim() || "document";
            const safeAsciiName = fileName.replace(/[^\x20-\x7E]/g, "_");
            const encodedName = encodeURIComponent(fileName)
                .replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
            const resolvedMime = /^[\w.+-]+\/[\w.+-]+$/.test(doc.mime_type || "")
                ? doc.mime_type
                : getMimeTypeByExtension(fileName);
            const file = await getS3Object(doc.file_key);

            if (!file.Body || typeof file.Body.pipe !== "function") {
                return res.status(502).json({ error: "File content is unavailable" });
            }

            const contentLength = Number.isSafeInteger(file.ContentLength)
                ? file.ContentLength
                : doc.file_size != null && String(doc.file_size).trim() !== "" &&
                    Number.isSafeInteger(Number(doc.file_size))
                    ? Number(doc.file_size)
                    : null;

            const clearDownloadHeaders = () => {
                res.removeHeader("Content-Type");
                res.removeHeader("Content-Disposition");
                res.removeHeader("Content-Length");
                res.removeHeader("X-Content-Type-Options");
            };
            const handleStreamError = error => {
                console.error("Download stream failed:", error.name || "Error");
                if (res.headersSent || res.destroyed) {
                    if (!res.destroyed) res.destroy();
                    return;
                }
                clearDownloadHeaders();
                res.status(500).json({ error: "Failed to download document" });
            };

            file.Body.once("error", handleStreamError);
            res.setHeader("Content-Type", resolvedMime);
            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`
            );
            res.setHeader("X-Content-Type-Options", "nosniff");
            if (contentLength != null) {
                res.setHeader("Content-Length", String(contentLength));
            }
            file.Body.pipe(res);
        } catch (error) {
            const isMissingS3Object =
                error.name === "NoSuchKey" ||
                error.name === "NotFound" ||
                error.Code === "NoSuchKey" ||
                error.$metadata?.httpStatusCode === 404;
            console.error(
                "Download file retrieval failed:",
                error.name || "Error",
                error.$metadata?.httpStatusCode || ""
            );

            if (res.headersSent || res.destroyed) {
                if (!res.destroyed) res.destroy();
            } else {
                res.status(isMissingS3Object ? 404 : 500).json({
                    error: isMissingS3Object
                        ? "Document or file not found"
                        : "Failed to download document"
                });
            }
        }
    });

app.get(
    "/api/documents/:id/preview-file",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        try {
            const { id } = req.params;

            const [rows] = await pool.query(
                `SELECT d.*, f.file_name, f.file_size, f.mime_type
                 FROM documents d
                 LEFT JOIN document_files f ON d.id = f.document_id
                 WHERE d.id = ?`,
                [id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    error: "Document or file not found"
                });
            }

            const doc = rows[0];

            const access = await checkDocumentAccess(req, doc, "read");
            if (!access.allowed) return res.status(403).json({ error: "Forbidden" });
            if (!doc.file_key) return res.status(404).json({ error: "Document or file not found" });

            const fileName =
                doc.file_name ||
                extractFileNameFromKey(doc.file_key) ||
                "document";

            const ext = path.extname(fileName).toLowerCase();

            if (!PREVIEWABLE_EXTENSIONS.includes(ext)) {
                return res.status(415).json({
                    error: "This file type cannot be previewed"
                });
            }

            const mimeType = doc.mime_type || getMimeTypeByExtension(fileName);

            // ตรวจสอบไฟล์ในไดเรกทอรีภายในเครื่องก่อน (Local Mock Fallback สำหรับ Test Dataset)
            const possibleLocalPaths = [
                path.join(__dirname, "../documents", fileName),
                path.join(__dirname, "../frontend/data", fileName),
                path.join(__dirname, "uploads", fileName),
                path.join(__dirname, "uploads", String(id), fileName),
                path.join(__dirname, "uploads", String(id), path.basename(doc.file_key || "")),
                path.join(__dirname, "../documents", path.basename(doc.file_key || "")),
                path.join(__dirname, "../frontend/data", path.basename(doc.file_key || ""))
            ];
            const foundLocal = possibleLocalPaths.find(p => fs.existsSync(p));

            if (foundLocal) {
                const stat = fs.statSync(foundLocal);
                res.setHeader("Content-Type", mimeType);
                res.setHeader(
                    "Content-Disposition",
                    `inline; filename="${fileName.replace(/[^\x20-\x7E]/g, "_")}"`
                );
                res.setHeader("X-Content-Type-Options", "nosniff");
                res.setHeader("Content-Length", stat.size);
                return fs.createReadStream(foundLocal).pipe(res);
            }

            const file = await getS3Object(doc.file_key);

            res.setHeader("Content-Type", mimeType);
            res.setHeader(
                "Content-Disposition",
                `inline; filename="${fileName.replace(/[^\x20-\x7E]/g, "_")}"`
            );
            res.setHeader("X-Content-Type-Options", "nosniff");

            if (file.ContentLength != null) {
                res.setHeader("Content-Length", file.ContentLength);
            }

            if (!file.Body) {
                return res.status(502).json({
                    error: "File content is unavailable"
                });
            }

            file.Body.on("error", (error) => {
                console.error("Preview stream error:", error);
                if (!res.headersSent) {
                    res.status(500).end("Failed to stream preview");
                } else {
                    res.destroy(error);
                }
            });

            file.Body.pipe(res);
        } catch (error) {
            console.error("Preview file error:", error.name, error.message);

            if (!res.headersSent) {
                if (error.name === "NoSuchKey" || error.Code === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
                    return res.status(404).json({
                        error: "ไม่พบไฟล์นี้ในระบบจัดเก็บ S3 Storage (NoSuchKey)"
                    });
                }
                res.status(500).json({
                    error: "Failed to preview document"
                });
            } else {
                res.destroy(error);
            }
        }
    }
);

// Create S3 download URL พร้อมตรวจสอบสิทธิ์
app.get(
    "/api/documents/:id/download-url",
    requireCognitoAuth,
    loadUserRole,
    async (req, res) => {
        res.setHeader("Cache-Control", "private, no-store");

        try {
            const { id } = req.params;

            // Get document
            const [rows] = await pool.query(
                `
            SELECT 
                d.*,
                f.file_name,
                f.file_size,
                f.mime_type
            FROM documents d
            LEFT JOIN document_files f ON d.id = f.document_id
            WHERE d.id = ?
            `,
                [id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    error: "Document not found"
                });
            }

            const doc = rows[0];
            const fileKey = doc.file_key;

            const access = await checkDocumentAccess(req, doc, "read");
            if (!access.allowed) return res.status(403).json({ error: "Forbidden" });

            // Check file exists in database
            if (!fileKey) {
                return res.status(404).json({
                    error: "Document file not found"
                });
            }

            const finalFileName = doc.file_name || extractFileNameFromKey(fileKey);
            const resolvedMime = doc.mime_type || getMimeTypeByExtension(finalFileName);
            let downloadUrl = null;
            let delivery = "presigned_url";
            try {
                downloadUrl = await createDownloadUrl(fileKey, {
                    disposition: "attachment",
                    fileName: finalFileName,
                    contentType: resolvedMime,
                    expiresIn: 300
                });
            } catch (s3Err) {
                console.warn("createDownloadUrl in download-url endpoint fallback:", s3Err.message);
                downloadUrl = `/api/documents/${id}/download-file`;
                delivery = "authenticated_fallback";
            }

            await auditDocumentFileAccess(req, id, "download_url", delivery);

            res.json({
                document_id: id,
                file_name: finalFileName,
                file_size: doc.file_size,
                mime_type: resolvedMime,
                download_url: downloadUrl,
                expires_in: 300
            });

        } catch (error) {
            console.error(error);
            res.status(500).json({
                error: "Failed to create download URL"
            });
        }
    });

// Share Link (ADR #72): สร้าง/ดู/ยกเลิกต้อง login; /api/shared/:token อ่านอย่างเดียว + rate limit
app.use(createShareLinkRouter({
    pool,
    requireAuth: requireCognitoAuth,
    loadUserRole,
    checkDocumentAccess,
    s3: require("./s3"),
    audit: { AUDIT_EVENTS, recordAuditEvent, extractServerActor }
}));

// #79 ขั้นหัวหน้าสาขา: คิว, สั่งการ/ส่งกลับ, ส่งใหม่, ตัวเลขบน navbar (docs/api-v7.md)
app.use(createHeadReviewRouter({
    pool,
    requireAuth: requireCognitoAuth,
    loadUserRole,
    requireAction,
    canAccessDocument,
    assigneeRoles: ASSIGNEE_ROLES,
    audit: { AUDIT_EVENTS, recordAuditEvent, extractServerActor }
}));

// ดักจับกรณีส่ง Request เกิน 1MB
app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ error: "Payload too large" });
    }
    console.error("Server error:", err.message);
    res.status(500).json({ error: "Internal server error" });
});

// Start local server if run directly
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`DocuFlow Server is running on port ${PORT}`);
    });
}

module.exports = app;

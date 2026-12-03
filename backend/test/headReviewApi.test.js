// ทดสอบ #79 ขั้นหัวหน้าสาขา (docs/api-v7.md)
// 1) Unit: helper ล้วน + RBAC ของ branch_head — รันทุกครั้งใน npm test
// 2) Integration: HTTP จริง (Express + Cognito test verifier) กับ MySQL จริง
//    ครอบคลุมทั้งสองเส้นทาง (เอกสารทั่วไป / หนังสือราชการ), กติกา 409, ส่งกลับ-ส่งใหม่ และกดซ้ำพร้อมกัน
//    ต้องตั้ง MIGRATION_TEST_DB_URL ฯลฯ (ดู test/mysqlTestTarget.js) ไม่ตั้ง = skip
//    test สร้าง DB ชื่อ headreview_test_* ของตัวเอง แล้วลบทิ้งตอนจบ
process.env.SESSION_SECRET ||= "test-only-session-secret";

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const mysql = require("mysql2/promise");

const { installCognitoTestVerifier } = require("./cognitoTestFixtures");
const { tokenFor } = installCognitoTestVerifier();
const {
    mapCognitoGroupsToRoles, canAccessDocument, canPerformAction, resolvePrimaryRole, cognitoGroupForRole
} = require("../documentAuthorization");
const { parseIsOfficial, splitHeadReview } = require("../headReview");
const { getTestMysqlConfig } = require("./mysqlTestTarget");

// ---------------------------------------------------------------------------
// Unit
// ---------------------------------------------------------------------------
describe("#79 unit: branch_head RBAC และ helper", () => {
    test("Cognito group BranchHead → branch_head และกลับกัน", () => {
        assert.deepEqual(mapCognitoGroupsToRoles(["BranchHead"]), ["branch_head"]);
        assert.deepEqual(mapCognitoGroupsToRoles(["branch_head", "Staff/Instructor"]), ["branch_head", "faculty_staff"]);
        assert.equal(cognitoGroupForRole("branch_head"), "BranchHead");
        assert.equal(resolvePrimaryRole(["faculty_staff", "branch_head"]), "branch_head");
        assert.equal(resolvePrimaryRole(["branch_head", "admin"]), "admin");
    });

    test("head_review เฉพาะ branch_head และ admin (officer/executive ไม่ได้) และ submit_head/resubmit เฉพาะ responsible/admin", () => {
        assert.equal(canPerformAction(["branch_head"], "head_review"), true);
        assert.equal(canPerformAction(["admin"], "head_review"), true);
        for (const role of ["document_officer", "executive", "faculty_staff", "responsible_person"]) {
            assert.equal(canPerformAction([role], "head_review"), false, role);
        }
        for (const action of ["submit_head", "resubmit"]) {
            for (const role of ["responsible_person", "admin"]) assert.equal(canPerformAction([role], action), true, role);
            for (const role of ["document_officer", "branch_head", "faculty_staff", "executive"]) {
                assert.equal(canPerformAction([role], action), false, `${role} ${action}`);
            }
        }
        assert.equal(canPerformAction(["branch_head"], "assign"), false);
    });

    test("branch_head อ่านหนังสือราชการได้ทุกฉบับ แต่เอกสารทั่วไปเห็นเฉพาะที่ตัวเองเป็นผู้รับ", () => {
        const official = { id: 1, is_official: 1, assignee_id: null };
        const normal = { id: 2, is_official: 0, assignee_id: 9 };
        const read = document => canAccessDocument({ roles: ["branch_head"], userId: 7, document, action: "read" });
        assert.equal(read(official), true);
        assert.equal(read(normal), false);
        assert.equal(read({ ...normal, assignee_id: 7 }), true);
        assert.equal(canAccessDocument({ roles: ["branch_head"], userId: 7, document: official, action: "head_review" }), true);
        assert.equal(canAccessDocument({ roles: ["branch_head"], userId: 7, document: normal, action: "head_review" }), false);
    });

    test("หนังสือราชการก่อนแจกจ่าย: ผู้รับผิดชอบเรื่องอ่าน/แจกจ่าย หัวหน้ายังไม่เห็น SCREENING และสารบรรณแจกจ่ายไม่ได้", () => {
        const doc = { id: 1, is_official: 1, review_state: "SCREENING", assignee_id: null, status: "Received" };
        const can = (role, action, document = doc) => canAccessDocument({ roles: [role], userId: 7, document, action });
        assert.equal(can("responsible_person", "read"), true);
        assert.equal(can("branch_head", "read"), false);
        assert.equal(can("branch_head", "read", { ...doc, review_state: "PENDING" }), true);
        assert.equal(can("faculty_staff", "read"), false);
        const directed = { ...doc, review_state: "DIRECTED" };
        for (const action of ["assign", "forward"]) {
            assert.equal(can("responsible_person", action, directed), true);
            assert.equal(can("admin", action, directed), true);
            assert.equal(can("document_officer", action, directed), false);
            assert.equal(can("document_officer", action, { ...doc, review_state: "DONE" }), true);
            assert.equal(can("responsible_person", action, { ...doc, review_state: "DONE" }), false);
        }
        // เอกสารทั่วไปไม่เปลี่ยน
        assert.equal(can("responsible_person", "read", { ...doc, is_official: 0, review_state: null }), false);
    });

    test("parseIsOfficial รับ boolean / 1,0 / 'true','false' และปฏิเสธค่าอื่น", () => {
        for (const v of [true, 1, "1", "true"]) assert.deepEqual(parseIsOfficial(v), { value: true });
        for (const v of [undefined, null, "", false, 0, "0", "false"]) assert.deepEqual(parseIsOfficial(v), { value: false });
        for (const v of ["yes", 2, {}, []]) assert.ok(parseIsOfficial(v).error);
    });

    test("splitHeadReview คืน object ครบทุก key หรือ null ถ้ายังไม่เคยพิจารณา", () => {
        const empty = splitHeadReview({ id: 5, head_review_id: null, head_review_note: null });
        assert.equal(empty.headReview, null);
        assert.equal("head_review_id" in empty.row, false);
        const { row, headReview } = splitHeadReview({
            id: 5, head_review_id: "12", head_review_decision: "DIRECTED", head_review_assignee_id: "31",
            head_review_assignee_name: "อ.ผู้รับ", head_review_note: "ด่วน", head_review_reason: null,
            head_review_head_name: "หัวหน้า", head_review_created_at: "2026-11-22T03:00:00.000Z"
        });
        assert.deepEqual(row, { id: 5 });
        assert.deepEqual(headReview, {
            id: 12, decision: "DIRECTED", assignee_id: 31, assignee_name: "อ.ผู้รับ", note: "ด่วน",
            reason: null, head_name: "หัวหน้า", created_at: "2026-11-22T03:00:00.000Z"
        });
    });
});

// ---------------------------------------------------------------------------
// Integration (MySQL จริง)
// ---------------------------------------------------------------------------
const mysqlConfig = getTestMysqlConfig();
const skip = mysqlConfig ? false : "Set MIGRATION_TEST_DB_URL to run MySQL integration tests";
const DB_NAME = `headreview_test_${Date.now()}`;

// cognito_sub = sub-<key>, username = <key>@test.invalid
const PEOPLE = {
    officer: { role: "document_officer", name: "เจ้าหน้าที่สารบรรณ" },
    som: { role: "responsible_person", name: "ผู้รับผิดชอบเรื่อง" },
    head: { role: "branch_head", name: "อ.ฐาปนา (หัวหน้าสาขา)" },
    profA: { role: "faculty_staff", name: "อ.ผู้รับ A" },
    profB: { role: "faculty_staff", name: "อ.ผู้รับ B" },
    admin: { role: "admin", name: "ผู้ดูแลระบบ" },
    executive: { role: "executive", name: "ผู้บริหาร" }
};

describe("#79 integration: ขั้นหัวหน้าสาขา (MySQL จริง)", { skip, concurrency: false }, () => {
    let admin;
    let testPool;
    let server;
    let baseUrl;
    const ids = {};

    before(async () => {
        admin = await mysql.createConnection(mysqlConfig);
        await admin.query(`CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
        testPool = mysql.createPool({ ...mysqlConfig, database: DB_NAME, connectionLimit: 10 });

        const { runMigration } = require("../migrate");
        await runMigration(testPool, () => {});

        for (const [key, person] of Object.entries(PEOPLE)) {
            const [result] = await testPool.query(
                `INSERT INTO users (username, full_name, password, role, cognito_sub, is_active)
                 VALUES (?, ?, 'COGNITO_AUTH', ?, ?, 1)`,
                [`${key}@test.invalid`, person.name, person.role, `sub-${key}`]
            );
            ids[key] = result.insertId;
            await testPool.query(
                "INSERT INTO users_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = ?",
                [result.insertId, person.role]
            );
        }

        // ให้ทุก route ใช้ DB ทดสอบ (pool ของ ../db เป็น singleton ที่ server.js require)
        const appPool = require("../db");
        appPool.query = (...args) => testPool.query(...args);
        appPool.execute = (...args) => testPool.execute(...args);
        appPool.getConnection = () => testPool.getConnection();

        const app = require("../server");
        server = app.listen(0, "127.0.0.1");
        await once(server, "listening");
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (testPool) await testPool.end();
        if (admin) {
            await admin.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
            await admin.end();
        }
    });

    async function api(who, method, path, body) {
        const headers = { Authorization: `Bearer ${tokenFor({ sub: `sub-${who}`, username: `${who}@test.invalid` })}` };
        if (body !== undefined) headers["Content-Type"] = "application/json";
        const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null };
    }

    let docCounter = 0;
    async function register(extra = {}) {
        docCounter += 1;
        const res = await api("officer", "POST", "/api/documents", {
            subject: `เอกสารทดสอบ #79 (${docCounter})`,
            document_type: "เอกสารขออนุมัติ",
            sender_name: "คณะวิทยาศาสตร์",
            receiving_channel: "EMAIL",
            receive_date: "2026-11-20",
            ...extra
        });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body;
    }

    const submitHead = (who, docId, note) => api(who, "POST", `/api/documents/${docId}/submit-head`, { note });
    // ลงทะเบียนหนังสือราชการแล้วให้ผู้รับผิดชอบเรื่องส่งถึงหัวหน้า (PENDING)
    async function registerPending() {
        const doc = await register({ is_official: true });
        const sent = await submitHead("som", doc.id);
        assert.equal(sent.status, 200, JSON.stringify(sent.body));
        return doc;
    }

    const directTo = (who, docId, assignee, note = "ดำเนินการให้ทันวันศุกร์") =>
        api(who, "POST", `/api/documents/${docId}/head-review`, { decision: "DIRECTED", assignee_id: assignee, note });
    const queueIds = async (state = "PENDING") =>
        (await api("head", "GET", `/api/head/reviews?state=${state}`)).body.data.map(d => d.id);
    const auditEvents = async docId =>
        (await testPool.query("SELECT event_type FROM document_audit_trails WHERE document_id = ? ORDER BY id", [docId]))[0]
            .map(r => r.event_type);
    const countRows = async (table, docId) =>
        Number((await testPool.query(`SELECT COUNT(*) AS c FROM ${table} WHERE document_id = ?`, [docId]))[0][0].c);

    // -------------------- เส้นทางที่ 1: เอกสารทั่วไป --------------------
    test("เอกสารทั่วไปไม่เข้าคิวหัวหน้า และมอบหมายได้ทันทีแบบเดิม", async () => {
        const doc = await register();
        assert.equal(doc.is_official, 0);
        assert.equal(doc.review_state, null);

        assert.equal((await queueIds()).includes(doc.id), false);
        const counts = await api("head", "GET", "/api/me/pending-counts");
        assert.equal(counts.body.head_pending, 0);

        // หัวหน้าสั่งการเอกสารทั่วไปไม่ได้
        const review = await directTo("head", doc.id, ids.profA);
        assert.equal(review.status, 409);
        assert.equal(review.body.code, "INVALID_REVIEW_STATE");
        assert.equal(review.body.review_state, null);
        // หัวหน้าเปิดเอกสารทั่วไปที่ไม่ได้เป็นผู้รับไม่ได้
        assert.equal((await api("head", "GET", `/api/documents/${doc.id}`)).status, 403);

        // ลงทะเบียนแล้วถูก fallback ไปที่ faculty_staff คนแรก (profA) → ส่งต่อ / มอบหมายใหม่ได้ทันที
        assert.equal(doc.assignee_id, ids.profA);
        const assign = await api("officer", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profB });
        assert.equal(assign.status, 200, JSON.stringify(assign.body));
        assert.equal(assign.body.data.review_state, null);

        const events = await auditEvents(doc.id);
        assert.deepEqual(events, ["DOCUMENT_CREATE", "REASSIGN"]);
    });

    // -------------------- เส้นทางที่ 2: หนังสือราชการ ครบวงจร --------------------
    test("หนังสือราชการ: SCREENING → PENDING → RETURNED → resubmit → DIRECTED → แจกจ่าย → DONE พร้อมประวัติครบ", async () => {
        const doc = await register({ is_official: true });
        assert.equal(doc.is_official, 1);
        assert.equal(doc.review_state, "SCREENING");
        assert.equal(doc.assignee_id, null, "ต้องไม่สร้าง assignment");
        assert.equal(doc.status, "Received");
        assert.equal(await countRows("document_assignments", doc.id), 0);
        const referenceNo = doc.reference_no;

        // อยู่กับผู้รับผิดชอบเรื่องก่อน: หัวหน้ายังไม่เห็น และข้ามขั้นไม่ได้
        assert.equal((await queueIds()).includes(doc.id), false);
        assert.equal((await api("head", "GET", `/api/documents/${doc.id}`)).status, 403);
        assert.equal((await api("head", "PUT", `/api/documents/${doc.id}/pin`)).status, 403);
        assert.equal((await api("head", "GET", "/api/documents")).body.data.some(d => d.id === doc.id), false);
        assert.equal((await directTo("head", doc.id, ids.profA)).body.code, "INVALID_REVIEW_STATE");
        const somList = (await api("som", "GET", "/api/documents")).body.data;
        assert.equal(somList.find(d => d.id === doc.id)?.review_state, "SCREENING");
        assert.ok((await api("som", "GET", "/api/me/pending-counts")).body.to_submit >= 1);
        const forSom = await api("som", "GET", `/api/documents/${doc.id}`);
        assert.equal(forSom.status, 200);
        assert.equal(forSom.body.permissions.submit_head, true);
        assert.equal(forSom.body.permissions.distribute, false);
        const forOfficer = (await api("officer", "GET", `/api/documents/${doc.id}`)).body.permissions;
        assert.equal(forOfficer.submit_head, false);
        for (const who of ["officer", "head", "profA", "executive"]) {
            assert.equal((await submitHead(who, doc.id)).status, 403, who);
        }
        const early0 = await api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA });
        assert.equal(early0.body.code, "HEAD_REVIEW_REQUIRED");
        assert.equal(early0.body.review_state, "SCREENING");
        // ส่งพร้อมกันสำเร็จครั้งเดียว
        const submits = await Promise.all(["som", "admin", "som"].map(who => submitHead(who, doc.id, "ตรวจแล้ว")));
        assert.deepEqual(submits.map(r => r.status).sort(), [200, 409, 409]);

        // คิวหัวหน้า + ตัวเลข navbar
        const queue = await api("head", "GET", "/api/head/reviews");
        assert.equal(queue.status, 200);
        const row = queue.body.data.find(d => d.id === doc.id);
        assert.ok(row, "ต้องอยู่ในคิว PENDING");
        assert.equal(row.review_state, "PENDING");
        assert.equal(row.head_review, null);
        assert.ok(row.submitted_at);
        // รายชื่อผู้รับสำหรับ dropdown ของหน้า head-reviews (เฉพาะผู้รับมอบหมายได้)
        assert.ok(Array.isArray(queue.body.recipients));
        assert.ok(queue.body.recipients.some(u => u.id === ids.profA));
        assert.equal(queue.body.recipients.some(u => u.id === ids.officer || u.id === ids.head), false);
        assert.equal((await api("head", "GET", "/api/me/pending-counts")).body.head_pending >= 1, true);

        // หัวหน้าเปิดอ่านรายละเอียดได้ และเห็นสิทธิ์ head_review
        const detailForHead = await api("head", "GET", `/api/documents/${doc.id}`);
        assert.equal(detailForHead.status, 200);
        assert.equal(detailForHead.body.permissions.head_review, true);

        // แจกจ่ายก่อนหัวหน้าสั่ง → 409 (ผู้รับผิดชอบเรื่องและ admin; ทั้ง assign และ forward)
        for (const who of ["som", "admin"]) {
            const early = await api(who, "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA });
            assert.equal(early.status, 409, who);
            assert.equal(early.body.code, "HEAD_REVIEW_REQUIRED");
            assert.equal(early.body.review_state, "PENDING");
        }
        const earlyForward = await api("som", "POST", `/api/documents/${doc.id}/forward`, { new_assignee_id: ids.profA });
        assert.equal(earlyForward.status, 409);
        assert.equal(earlyForward.body.code, "HEAD_REVIEW_REQUIRED");

        assert.equal((await api("officer", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA })).status, 403);

        // ส่งกลับต้องมีเหตุผล
        const noReason = await api("head", "POST", `/api/documents/${doc.id}/head-review`, { decision: "RETURNED", reason: "  " });
        assert.equal(noReason.status, 400);
        assert.equal(noReason.body.code, "INVALID_DECISION");

        const returned = await api("head", "POST", `/api/documents/${doc.id}/head-review`,
            { decision: "RETURNED", reason: "แนบเอกสารประกอบไม่ครบ" });
        assert.equal(returned.status, 201, JSON.stringify(returned.body));
        assert.equal(returned.body.review_state, "RETURNED");
        assert.equal(returned.body.head_review.decision, "RETURNED");
        assert.equal(returned.body.head_review.reason, "แนบเอกสารประกอบไม่ครบ");
        assert.equal(returned.body.head_review.assignee_id, null);
        assert.equal(returned.body.head_review.head_name, PEOPLE.head.name);

        // ส่งกลับแล้วยังแจกจ่ายไม่ได้ และสั่งการซ้ำไม่ได้จนกว่าจะส่งใหม่
        const whileReturned = await api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA });
        assert.equal(whileReturned.status, 409);
        assert.equal(whileReturned.body.review_state, "RETURNED");
        assert.equal((await directTo("head", doc.id, ids.profA)).body.code, "INVALID_REVIEW_STATE");

        const somCounts = await api("som", "GET", "/api/me/pending-counts");
        assert.ok(somCounts.body.returned >= 1);
        assert.deepEqual(Object.keys(somCounts.body).sort(), ["head_pending", "inbox_new", "returned", "to_distribute", "to_submit"]);
        assert.equal(somCounts.body.head_pending, 0, "ผู้รับผิดชอบเรื่องไม่ใช่หัวหน้า");

        // ส่งใหม่ต้องบอกว่าแก้อะไร
        const noNote = await api("som", "POST", `/api/documents/${doc.id}/resubmit`, {});
        assert.equal(noNote.status, 400);
        assert.equal(noNote.body.code, "INVALID_NOTE");

        const resubmit = await api("som", "POST", `/api/documents/${doc.id}/resubmit`, { note: "แนบเอกสารประกอบเพิ่มแล้ว" });
        assert.equal(resubmit.status, 200, JSON.stringify(resubmit.body));
        assert.deepEqual(resubmit.body, { document_id: doc.id, reference_no: referenceNo, review_state: "PENDING" });
        assert.ok((await queueIds()).includes(doc.id));

        // หัวหน้าสั่งการ: ต้องเลือกผู้รับที่รับมอบหมายได้จริง
        assert.equal((await api("head", "POST", `/api/documents/${doc.id}/head-review`, { decision: "DIRECTED" })).body.code, "INVALID_DECISION");
        const badAssignee = await directTo("head", doc.id, ids.officer);
        assert.equal(badAssignee.status, 400);
        assert.equal(badAssignee.body.code, "INVALID_ASSIGNEE");

        const directed = await directTo("head", doc.id, ids.profA);
        assert.equal(directed.status, 201, JSON.stringify(directed.body));
        assert.equal(directed.body.review_state, "DIRECTED");
        assert.deepEqual(Object.keys(directed.body.head_review).sort(),
            ["assignee_id", "assignee_name", "created_at", "decision", "head_name", "id", "note", "reason"]);
        assert.equal(directed.body.head_review.assignee_id, ids.profA);
        assert.equal(directed.body.head_review.assignee_name, PEOPLE.profA.name);
        assert.equal(directed.body.head_review.note, "ดำเนินการให้ทันวันศุกร์");
        assert.equal((await queueIds()).includes(doc.id), false);
        assert.ok((await queueIds("DIRECTED")).includes(doc.id));
        assert.ok((await api("som", "GET", "/api/me/pending-counts")).body.to_distribute >= 1);

        // list ของผู้รับผิดชอบเรื่องเห็น head_review ล่าสุด
        const list = await api("som", "GET", "/api/documents");
        const listed = list.body.data.find(d => d.id === doc.id);
        assert.equal(listed.review_state, "DIRECTED");
        assert.equal(listed.head_review.assignee_id, ids.profA);
        assert.equal("head_review_id" in listed, false);

        // แจกจ่ายให้คนอื่น → 409 (assign และ forward)
        const wrong = await api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profB });
        assert.equal(wrong.status, 409);
        assert.equal(wrong.body.code, "HEAD_REVIEW_ASSIGNEE_MISMATCH");
        assert.equal(wrong.body.directed_assignee_id, ids.profA);
        const wrongForward = await api("som", "POST", `/api/documents/${doc.id}/forward`, { new_assignee_id: ids.profB });
        assert.equal(wrongForward.status, 409);
        assert.equal(wrongForward.body.code, "HEAD_REVIEW_ASSIGNEE_MISMATCH");
        const byName = await api("som", "POST", `/api/documents/${doc.id}/forward`, { receiver_name: "ภาควิชา" });
        assert.equal(byName.status, 409, "ส่งต่อแบบระบุชื่ออย่างเดียวไม่นับเป็นผู้รับที่สั่งการ");
        assert.equal(await countRows("document_assignments", doc.id), 0);

        // สารบรรณแจกจ่ายเองไม่ได้ แม้ตรงผู้รับ
        assert.equal((await api("officer", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA })).status, 403);
        assert.equal((await api("som", "GET", `/api/documents/${doc.id}`)).body.permissions.distribute, true);

        // แจกจ่ายให้ผู้รับที่หัวหน้าเลือก → DONE
        const ok = await api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA });
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal(ok.body.data.review_state, "DONE");
        assert.equal(ok.body.data.assignee_id, ids.profA);
        assert.equal(ok.body.data.reference_no, referenceNo, "เลขอ้างอิงเดิมตลอด");

        // ผู้รับเห็นเอกสารใหม่พร้อมคำสั่งการ
        assert.ok((await api("profA", "GET", "/api/me/pending-counts")).body.inbox_new >= 1);
        const forProf = await api("profA", "GET", `/api/documents/${doc.id}`);
        assert.equal(forProf.status, 200);
        assert.equal(forProf.body.is_new, true);
        assert.equal(forProf.body.head_review.note, "ดำเนินการให้ทันวันศุกร์");
        assert.equal(forProf.body.review_state, "DONE");

        // หลัง DONE เอกสารทำงานแบบเดิม: ผู้รับส่งต่อได้
        const later = await api("profA", "POST", `/api/documents/${doc.id}/forward`, { new_assignee_id: ids.profB });
        assert.equal(later.status, 200, JSON.stringify(later.body));

        // ประวัติครบในเอกสารเดิม
        assert.deepEqual(await auditEvents(doc.id), [
            "DOCUMENT_CREATE", "SCREENING_REQUESTED", "HEAD_REVIEW_REQUESTED", "HEAD_RETURNED", "RESUBMITTED",
            "HEAD_DIRECTED", "ASSIGN", "DISTRIBUTED", "FORWARD"
        ]);
        assert.equal(await countRows("document_head_reviews", doc.id), 2);
        const trail = await api("head", "GET", `/api/documents/${doc.id}/audit-trail`);
        assert.equal(trail.status, 200);
        const resubmitted = trail.body.history.find(h => h.event_type === "RESUBMITTED");
        const details = typeof resubmitted.details === "string" ? JSON.parse(resubmitted.details) : resubmitted.details;
        assert.equal(details.note, "แนบเอกสารประกอบเพิ่มแล้ว");
        assert.equal(details.returned_reason, "แนบเอกสารประกอบไม่ครบ");
        assert.equal(details.reference_no, referenceNo);
    });

    test("ลงทะเบียนหนังสือราชการพร้อมระบุผู้รับ หรือ is_official ผิดรูปแบบ → 400", async () => {
        const withAssignee = await api("officer", "POST", "/api/documents", {
            subject: "x", document_type: "เอกสารขออนุมัติ", sender_name: "y", receiving_channel: "EMAIL",
            is_official: true, assignee_id: ids.profA
        });
        assert.equal(withAssignee.status, 400);
        assert.equal(withAssignee.body.code, "HEAD_REVIEW_REQUIRED");
        const invalid = await api("officer", "POST", "/api/documents", {
            subject: "x", document_type: "เอกสารขออนุมัติ", sender_name: "y", receiving_channel: "EMAIL", is_official: "yes"
        });
        assert.equal(invalid.status, 400);
        assert.equal(invalid.body.code, "INVALID_IS_OFFICIAL");
    });

    // -------------------- สิทธิ์ --------------------
    test("สิทธิ์: สั่งการได้เฉพาะ branch_head/admin, ส่งใหม่เฉพาะ responsible/admin, คิวเฉพาะ branch_head/admin", async () => {
        const doc = await registerPending();
        // executive ดูได้อย่างเดียว
        for (const who of ["officer", "som", "executive", "profA"]) {
            const res = await directTo(who, doc.id, ids.profA);
            assert.equal(res.status, 403, who);
            assert.equal(res.body.code, "FORBIDDEN");
        }
        assert.equal((await api("head", "POST", `/api/documents/${doc.id}/resubmit`, { note: "x" })).status, 403);
        assert.equal((await api("profA", "GET", "/api/head/reviews")).status, 403);
        assert.equal((await api("officer", "GET", "/api/head/reviews")).status, 403);
        assert.equal((await api("admin", "GET", "/api/head/reviews")).status, 200);
        assert.equal((await api("head", "GET", "/api/head/reviews?state=WHATEVER")).body.code, "INVALID_QUERY");
        assert.equal((await api("head", "POST", "/api/documents/999999/head-review",
            { decision: "RETURNED", reason: "x" })).body.code, "DOCUMENT_NOT_FOUND");
        // หัวหน้าเลือกผู้รับจากรายชื่อเดียวกับสารบรรณได้
        const assignees = await api("head", "GET", "/api/assignees");
        assert.equal(assignees.status, 200);
        assert.ok(assignees.body.data.some(u => u.id === ids.profA));
        // resubmit เอกสารที่ไม่ได้ถูกส่งกลับ → 409
        const notReturned = await api("som", "POST", `/api/documents/${doc.id}/resubmit`, { note: "x" });
        assert.equal(notReturned.status, 409);
        assert.equal(notReturned.body.code, "INVALID_REVIEW_STATE");
    });

    test("admin มีสิทธิ์ทุกอย่าง: ลงทะเบียนหนังสือราชการ สั่งการแทนหัวหน้า แล้วแจกจ่ายได้ (ยังต้องตามขั้นตอน)", async () => {
        const reg = await api("admin", "POST", "/api/documents", {
            subject: "admin ลงทะเบียน", document_type: "เอกสารขออนุมัติ", sender_name: "y",
            receiving_channel: "EMAIL", is_official: true
        });
        assert.equal(reg.status, 201, JSON.stringify(reg.body));
        assert.equal(reg.body.review_state, "SCREENING");
        const docId = reg.body.id;
        assert.equal((await submitHead("admin", docId)).status, 200);
        // admin เองก็แจกจ่ายก่อนสั่งการไม่ได้
        assert.equal((await api("admin", "POST", `/api/documents/${docId}/assign`, { assignee_id: ids.profA })).status, 409);
        assert.ok((await api("admin", "GET", "/api/me/pending-counts")).body.head_pending >= 1);
        const directed = await directTo("admin", docId, ids.profA);
        assert.equal(directed.status, 201, JSON.stringify(directed.body));
        assert.equal(directed.body.head_review.head_name, PEOPLE.admin.name);
        const done = await api("admin", "POST", `/api/documents/${docId}/assign`, { assignee_id: ids.profA });
        assert.equal(done.status, 200, JSON.stringify(done.body));
        assert.equal(done.body.data.review_state, "DONE");
        // executive ดูได้แต่ทำอะไรไม่ได้
        assert.equal((await api("executive", "GET", `/api/documents/${docId}`)).status, 200);
        assert.equal((await api("executive", "POST", "/api/documents", { subject: "x" })).status, 403);
        assert.equal((await api("executive", "POST", `/api/documents/${docId}/forward`, { new_assignee_id: ids.profB })).status, 403);
    });

    test("ส่งต่อ/มอบหมายให้คนอื่นแล้ว ผู้รับเดิมยังเห็นเอกสารในรายการ (อ่านอย่างเดียว)", async () => {
        const doc = await register({ assignee_id: ids.profA });
        const forward = await api("profA", "POST", `/api/documents/${doc.id}/forward`, { new_assignee_id: ids.profB });
        assert.equal(forward.status, 200, JSON.stringify(forward.body));

        for (const query of ["", "?sort=priority", "?sort=due"]) {
            const list = await api("profA", "GET", `/api/documents${query}`);
            assert.equal(list.status, 200);
            const row = list.body.data.find(d => d.id === doc.id);
            assert.ok(row, `profA list${query} ต้องยังเห็นเอกสาร`);
            assert.equal(row.viewer_forwarded, true, "ผู้รับเดิม: อยู่แท็บ 'ส่งต่อแล้ว'");
        }
        const forB = (await api("profB", "GET", "/api/documents")).body.data.find(d => d.id === doc.id);
        assert.equal(forB.viewer_forwarded, false, "ผู้รับปัจจุบัน: อยู่รายการหลัก");
        const detail = await api("profA", "GET", `/api/documents/${doc.id}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.permissions.forward, false);
    });

    // -------------------- กดซ้ำ / พร้อมกัน --------------------
    test("กดสั่งการพร้อมกัน 6 ครั้ง (ต่างคำตัดสิน) สำเร็จครั้งเดียว ไม่เกิดแถวซ้ำ", async () => {
        const doc = await registerPending();
        const results = await Promise.all([
            directTo("head", doc.id, ids.profA), directTo("head", doc.id, ids.profB), directTo("head", doc.id, ids.profA),
            api("head", "POST", `/api/documents/${doc.id}/head-review`, { decision: "RETURNED", reason: "a" }),
            api("head", "POST", `/api/documents/${doc.id}/head-review`, { decision: "RETURNED", reason: "b" }),
            directTo("head", doc.id, ids.profA)
        ]);
        const statuses = results.map(r => r.status).sort();
        assert.deepEqual(statuses, [201, 409, 409, 409, 409, 409]);
        for (const r of results.filter(x => x.status === 409)) assert.equal(r.body.code, "INVALID_REVIEW_STATE");
        assert.equal(await countRows("document_head_reviews", doc.id), 1);
        const events = await auditEvents(doc.id);
        assert.equal(events.filter(e => e === "HEAD_DIRECTED" || e === "HEAD_RETURNED").length, 1);
    });

    test("ส่งใหม่พร้อมกัน และแจกจ่ายพร้อมกัน (2 คน) สำเร็จครั้งเดียว", async () => {
        const doc = await registerPending();
        await api("head", "POST", `/api/documents/${doc.id}/head-review`, { decision: "RETURNED", reason: "ไม่ครบ" });

        const resubmits = await Promise.all(Array.from({ length: 5 }, (_, i) =>
            api(i % 2 ? "admin" : "som", "POST", `/api/documents/${doc.id}/resubmit`, { note: `แก้แล้ว ${i}` })));
        assert.deepEqual(resubmits.map(r => r.status).sort(), [200, 409, 409, 409, 409]);
        assert.equal((await auditEvents(doc.id)).filter(e => e === "RESUBMITTED").length, 1);

        assert.equal((await directTo("head", doc.id, ids.profA)).status, 201);
        const distributes = await Promise.all([
            api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA }),
            api("admin", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA }),
            api("som", "POST", `/api/documents/${doc.id}/forward`, { new_assignee_id: ids.profA }),
            api("som", "POST", `/api/documents/${doc.id}/assign`, { assignee_id: ids.profA })
        ]);
        // คนที่ช้ากว่า: admin ได้ 409; ผู้รับผิดชอบเรื่องหมดสิทธิ์แจกจ่ายหลัง DONE จึงได้ 403
        assert.equal(distributes.filter(r => r.status === 200).length, 1);
        assert.ok(distributes.every(r => [200, 403, 409].includes(r.status)), distributes.map(r => r.status).join(","));
        assert.equal(await countRows("document_assignments", doc.id), 1);
        assert.equal((await auditEvents(doc.id)).filter(e => e === "DISTRIBUTED").length, 1);
        const [[state]] = await testPool.query("SELECT review_state, assignee_id FROM documents WHERE id = ?", [doc.id]);
        assert.deepEqual(state, { review_state: "DONE", assignee_id: ids.profA });
    });
});

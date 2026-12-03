// End-to-end ตรวจ #79 ขั้นหัวหน้าสาขา กับ server ที่รันจริงบน localhost และฐานข้อมูลจริง (เช่น RDS ผ่าน tunnel)
//
// วิธีใช้ (RDS ผ่าน tunnel ของ scripts/connect-rds-tunnel.ps1 ที่ localhost:13306):
//   DB_HOST=127.0.0.1 DB_PORT=13306 node test/e2e-head-review.js
//
// - เปิด server.js จริงใน process นี้ที่ http://127.0.0.1:<port> ต่อฐานข้อมูลตาม backend/.env
//   (Cognito จริงต้องใช้รหัสผ่านผู้ใช้ จึงใช้ test verifier แบบเดียวกับ integration test แทน)
// - สร้างผู้ใช้ทดสอบชั่วคราว (e2e.v7hr.*@example.com) และเอกสารทดสอบ แล้วลบทิ้งทั้งหมดตอนจบ
//   (document_head_reviews / document_audit_trails ถูกลบตาม FK CASCADE เมื่อลบ documents)
// - ตัวเลข pending-counts ตรวจเป็นส่วนต่าง (ก่อน/หลัง) เพราะ DB จริงอาจมีเอกสารอื่นอยู่แล้ว
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env"), quiet: true });

const { once } = require("node:events");
const { installCognitoTestVerifier } = require("./cognitoTestFixtures");
const { tokenFor } = installCognitoTestVerifier();
const pool = require("../db");

let BASE;
const PREFIX = "e2e.v7hr.";
const USERS = {
    officer: "document_officer",
    som: "responsible_person",
    admin: "admin",
    head: "branch_head",
    profA: "faculty_staff",
    profB: "faculty_staff"
};

const users = {};
const createdDocIds = new Set();
let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) passed += 1; else failed += 1;
    console.log(`${condition ? "PASS" : "FAIL"}  ${name}${condition || !detail ? "" : "  -> " + detail}`);
    return condition;
}

const brief = res => `${res.status} ${JSON.stringify(res.body).slice(0, 200)}`;

async function call(who, method, urlPath, body) {
    const headers = {};
    if (who) headers.Authorization = `Bearer ${users[who].token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${BASE}${urlPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, body: data };
}

async function setupUsers() {
    for (const [key, role] of Object.entries(USERS)) {
        const username = `${PREFIX}${key}@example.com`;
        const sub = `${PREFIX}sub-${key}`;
        await pool.query("DELETE ur FROM users_roles ur JOIN users u ON u.id = ur.user_id WHERE u.username = ?", [username]);
        await pool.query("DELETE FROM users WHERE username = ?", [username]);
        const [ins] = await pool.query(
            "INSERT INTO users (username, password, role, cognito_sub, is_active, full_name) VALUES (?, 'COGNITO_AUTH', ?, ?, 1, ?)",
            [username, role, sub, `E2E ${key}`]
        );
        await pool.query("INSERT INTO users_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = ?", [ins.insertId, role]);
        users[key] = {
            id: ins.insertId,
            token: tokenFor({ sub, username })
        };
    }
}

async function cleanup() {
    for (const id of createdDocIds) {
        for (const table of ["document_files", "document_assignments", "document_status_logs", "document_pins"]) {
            await pool.query(`DELETE FROM ${table} WHERE document_id = ?`, [id]).catch(() => {});
        }
        await pool.query("DELETE FROM documents WHERE id = ?", [id]).catch(e => console.warn("cleanup document:", e.message));
    }
    const ids = Object.values(users).map(u => u.id);
    if (ids.length) {
        await pool.query("DELETE FROM users_roles WHERE user_id IN (?)", [ids]).catch(() => {});
        await pool.query("DELETE FROM users WHERE id IN (?)", [ids]).catch(e => console.warn("cleanup users:", e.message));
    }
    const [[left]] = await pool.query("SELECT COUNT(*) AS c FROM users WHERE username LIKE ?", [`${PREFIX}%`]);
    console.log(`\nCleanup: test documents ${createdDocIds.size} removed, leftover test users ${left.c}`);
}

async function register(extra = {}) {
    const res = await call("officer", "POST", "/api/documents", {
        subject: `E2E #79 ${Date.now()}`,
        document_type: "ขออนุมัติ",
        sender_name: "E2E Tester",
        receiving_channel: "PAPER",
        receive_date: new Date().toISOString().slice(0, 10),
        ...extra
    });
    if (res.body?.id) createdDocIds.add(res.body.id);
    return res;
}

const counts = who => call(who, "GET", "/api/me/pending-counts").then(r => r.body);
const queueIds = async state => ((await call("head", "GET", `/api/head/reviews?state=${state}`)).body?.data || []).map(d => d.id);
const events = async id => (await pool.query(
    "SELECT event_type FROM document_audit_trails WHERE document_id = ? ORDER BY id", [id]))[0].map(r => r.event_type);
const rowCount = async (table, id) =>
    Number((await pool.query(`SELECT COUNT(*) AS c FROM ${table} WHERE document_id = ?`, [id]))[0][0].c);

async function run() {
    const health = await fetch(`${BASE}/api/health`).then(r => r.json()).catch(() => null);
    if (!health) throw new Error(`Server ${BASE} not reachable`);
    console.log(`Server ${BASE} OK\n`);
    await setupUsers();

    const headBefore = await counts("head");
    const somBefore = await counts("som");

    // ---------- เส้นทางที่ 1: เอกสารทั่วไป ----------
    console.log("-- เอกสารทั่วไป --");
    const normal = await register({ assignee_id: users.profA.id });
    check("ลงทะเบียนเอกสารทั่วไป 201, review_state = null", normal.status === 201 && normal.body.review_state == null, brief(normal));
    check("เอกสารทั่วไปไม่เข้าคิวหัวหน้า", !(await queueIds("PENDING")).includes(normal.body.id));
    check("หัวหน้าสั่งการเอกสารทั่วไปไม่ได้ (409)",
        (await call("head", "POST", `/api/documents/${normal.body.id}/head-review`,
            { decision: "DIRECTED", assignee_id: users.profA.id })).status === 409);
    const normalAssign = await call("officer", "POST", `/api/documents/${normal.body.id}/assign`, { assignee_id: users.profB.id });
    check("เอกสารทั่วไปมอบหมายได้ทันที (200)", normalAssign.status === 200, brief(normalAssign));

    // ---------- เส้นทางที่ 2: หนังสือราชการ ----------
    console.log("\n-- หนังสือราชการ --");
    const official = await register({ is_official: true });
    const docId = official.body?.id;
    check("ลงทะเบียนหนังสือราชการ 201, SCREENING, ไม่มีผู้รับ",
        official.status === 201 && official.body.review_state === "SCREENING" && official.body.assignee_id == null, brief(official));
    if (!docId) throw new Error("ลงทะเบียนหนังสือราชการไม่สำเร็จ");
    const ref = official.body.reference_no;
    check("ไม่สร้าง assignment", (await rowCount("document_assignments", docId)) === 0);

    check("หัวหน้ายังไม่เห็นก่อนผู้รับผิดชอบเรื่องส่ง", !(await queueIds("PENDING")).includes(docId));
    check("สารบรรณส่งหัวหน้าเองไม่ได้ (403)", (await call("officer", "POST", `/api/documents/${docId}/submit-head`, {})).status === 403);
    const sent = await call("som", "POST", `/api/documents/${docId}/submit-head`, {});
    check("ผู้รับผิดชอบเรื่องส่งหัวหน้า (200, PENDING)", sent.status === 200 && sent.body.review_state === "PENDING", brief(sent));

    const queue = await call("head", "GET", "/api/head/reviews?state=PENDING");
    check("อยู่ในคิว PENDING ของหัวหน้า", queue.body?.data?.some(d => d.id === docId), brief(queue));
    check("คิวส่ง recipients ที่มีผู้รับทดสอบ", queue.body?.recipients?.some(u => u.id === users.profA.id));
    check("pending-counts หัวหน้า head_pending +1", (await counts("head")).head_pending === headBefore.head_pending + 1);

    const early = await call("som", "POST", `/api/documents/${docId}/assign`, { assignee_id: users.profA.id });
    check("Assign ก่อนหัวหน้าสั่ง → 409 HEAD_REVIEW_REQUIRED", early.status === 409 && early.body.code === "HEAD_REVIEW_REQUIRED", brief(early));

    check("ส่งกลับไม่มีเหตุผล → 400",
        (await call("head", "POST", `/api/documents/${docId}/head-review`, { decision: "RETURNED", reason: "" })).status === 400);
    const returned = await call("head", "POST", `/api/documents/${docId}/head-review`, { decision: "RETURNED", reason: "แนบเอกสารไม่ครบ" });
    check("หัวหน้าส่งกลับพร้อมเหตุผล (201)", returned.status === 201 && returned.body.review_state === "RETURNED", brief(returned));
    check("pending-counts ผู้รับผิดชอบเรื่อง returned +1", (await counts("som")).returned === somBefore.returned + 1);

    const detailReturned = await call("som", "GET", `/api/documents/${docId}`);
    check("รายละเอียดเอกสารให้สิทธิ์ resubmit และเห็นเหตุผล",
        detailReturned.body?.permissions?.resubmit === true && detailReturned.body?.head_review?.reason === "แนบเอกสารไม่ครบ",
        brief(detailReturned));

    const resubmit = await call("som", "POST", `/api/documents/${docId}/resubmit`, { note: "แนบเอกสารเพิ่มแล้ว" });
    check("ส่งใหม่ใช้เลขอ้างอิงเดิม", resubmit.status === 200 && resubmit.body.reference_no === ref, brief(resubmit));

    // กดซ้ำพร้อมกัน: หัวหน้าสั่งการ 4 ครั้ง
    const burst = await Promise.all([users.profA.id, users.profA.id, users.profB.id, users.profA.id].map(id =>
        call("head", "POST", `/api/documents/${docId}/head-review`, { decision: "DIRECTED", assignee_id: id, note: "ดำเนินการภายในศุกร์นี้" })));
    const ok = burst.filter(r => r.status === 201);
    check("สั่งการพร้อมกัน 4 ครั้ง สำเร็จ 1 ครั้ง ที่เหลือ 409",
        ok.length === 1 && burst.filter(r => r.status === 409).length === 3, burst.map(r => r.status).join(","));
    const directedTo = ok[0]?.body?.head_review?.assignee_id;
    const other = directedTo === users.profA.id ? users.profB.id : users.profA.id;
    check("document_head_reviews มี 2 แถว (ส่งกลับ + สั่งการ)", (await rowCount("document_head_reviews", docId)) === 2);
    check("pending-counts ผู้รับผิดชอบเรื่อง to_distribute +1", (await counts("som")).to_distribute === somBefore.to_distribute + 1);

    const wrong = await call("som", "POST", `/api/documents/${docId}/assign`, { assignee_id: other });
    check("Assign คนอื่น → 409 HEAD_REVIEW_ASSIGNEE_MISMATCH",
        wrong.status === 409 && wrong.body.code === "HEAD_REVIEW_ASSIGNEE_MISMATCH", brief(wrong));

    // 2 คนแจกจ่ายพร้อมกัน
    const distribute = await Promise.all([
        call("som", "POST", `/api/documents/${docId}/assign`, { assignee_id: directedTo }),
        call("admin", "POST", `/api/documents/${docId}/assign`, { assignee_id: directedTo })
    ]);
    check("แจกจ่ายพร้อมกัน 2 คน สำเร็จ 1 ครั้ง",
        distribute.filter(r => r.status === 200).length === 1 && distribute.filter(r => r.status !== 200 && [403, 409].includes(r.status)).length === 1,
        distribute.map(brief).join(" | "));
    check("ไม่มี assignment ซ้ำ", (await rowCount("document_assignments", docId)) === 1);

    const [[state]] = await pool.query("SELECT review_state, assignee_id, reference_no FROM documents WHERE id = ?", [docId]);
    check("สถานะสุดท้าย DONE, ผู้รับตรงคำสั่งการ, เลขอ้างอิงเดิม",
        state.review_state === "DONE" && state.assignee_id === directedTo && state.reference_no === ref, JSON.stringify(state));

    const trail = await events(docId);
    check("Audit ครบ", JSON.stringify(trail) === JSON.stringify([
        "DOCUMENT_CREATE", "SCREENING_REQUESTED", "HEAD_REVIEW_REQUESTED", "HEAD_RETURNED", "RESUBMITTED", "HEAD_DIRECTED", "ASSIGN", "DISTRIBUTED"
    ]), trail.join(","));

    const receiver = directedTo === users.profA.id ? "profA" : "profB";
    const forReceiver = await call(receiver, "GET", `/api/documents/${docId}`);
    check("ผู้รับเห็นเอกสารพร้อมหมายเหตุจากหัวหน้า",
        forReceiver.status === 200 && forReceiver.body.head_review?.note === "ดำเนินการภายในศุกร์นี้", brief(forReceiver));

    const headAfter = await counts("head");
    const somAfter = await counts("som");
    check("pending-counts กลับเท่าเดิมหลังแจกจ่าย",
        headAfter.head_pending === headBefore.head_pending &&
        somAfter.to_distribute === somBefore.to_distribute && somAfter.returned === somBefore.returned);
}

(async () => {
    let server;
    try {
        const app = require("../server");
        server = app.listen(0, "127.0.0.1");
        await once(server, "listening");
        BASE = `http://127.0.0.1:${server.address().port}`;
        await run();
    } catch (error) {
        failed += 1;
        console.error("ERROR:", error.message);
    } finally {
        await cleanup().catch(e => console.error("cleanup failed:", e.message));
        if (server) await new Promise(resolve => server.close(resolve));
        await pool.end();
        console.log(`\n${passed} passed, ${failed} failed`);
        process.exit(failed ? 1 : 0);
    }
})();

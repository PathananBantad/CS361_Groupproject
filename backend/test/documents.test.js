const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { Readable, PassThrough } = require("node:stream");

Object.assign(process.env, {
    SESSION_SECRET: "unit-test-session-secret",
    COGNITO_REGION: "us-east-1",
    COGNITO_USER_POOL_ID: "us-east-1_unitTestPool",
    COGNITO_APP_CLIENT_ID: "unit-test-client",
    TU_API_URL: "https://tu-api.test/verify",
    TU_API_KEY: "unit-test-key",
    DB_HOST: "localhost",
    DB_USER: "unit-test-user",
    DB_PASSWORD: "unit-test-password",
    DB_NAME: "unit_test",
    AWS_REGION: "us-east-1"
});

const pool = require("../db");
const { installCognitoTestVerifier } = require("./cognitoTestFixtures");
const { tokenFor } = installCognitoTestVerifier();
const s3 = require("../s3");
const validTestToken = tokenFor({ sub: "unit-test-cognito-sub", username: "unit-test-user" });
let s3ObjectFactory = async () => ({
    Body: Readable.from([]),
    ContentLength: 0
});
let observedS3Keys = [];

s3.getS3Object = async fileKey => {
    observedS3Keys.push(fileKey);
    return s3ObjectFactory(fileKey);
};
let observedUrlCalls = [];
let signedUrlFactory = async (fileKey, options) => `https://bucket.s3.test/${fileKey}?expires=${options.expiresIn}`;
s3.createDownloadUrl = async (fileKey, options) => {
    observedUrlCalls.push({ fileKey, options });
    return signedUrlFactory(fileKey, options);
};

const app = require("../server");
let server;
let baseUrl;
let currentRole = "faculty_staff";
let queryRows = [];
let previousAssigneeAccess = false;
let observedQueries = [];
let observedAuditRows = [];

before(async () => {
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
});

function installDatabaseMocks(t) {
    observedQueries = [];
    observedS3Keys = [];
    observedAuditRows = [];
    observedUrlCalls = [];
    t.mock.method(pool, "query", async (sql, params) => {
        observedQueries.push({ sql, params });
        if (sql.includes("AS previous_assignee")) {
            return [[{ previous_assignee: previousAssigneeAccess ? 1 : 0 }], []];
        }
        if (sql.includes("INSERT INTO document_audit_trails")) {
            observedAuditRows.push(params);
            return [{ insertId: observedAuditRows.length }, []];
        }
        return [queryRows, []];
    });
    t.mock.method(pool, "getConnection", async () => ({
        beginTransaction: async () => {},
        execute: async (sql) => {
            if (sql.includes("WHERE cognito_sub = ?")) {
                return [[{
                    id: 17,
                    username: "unit-test-user",
                    full_name: "Unit Test User",
                    cognito_sub: "unit-test-cognito-sub",
                    role: currentRole
                }], []];
            }
            if (sql.includes("FROM users_roles ur")) {
                return [[{ name: currentRole }], []];
            }
            throw new Error("Unexpected database statement in route test");
        },
        commit: async () => {},
        rollback: async () => {},
        release: () => {}
    }));
}

async function getDownload(t, { authorization } = {}) {
    installDatabaseMocks(t);
    const headers = authorization ? { Authorization: authorization } : {};
    const response = await fetch(`${baseUrl}/api/documents/44/download-file`, { headers });
    return {
        status: response.status,
        headers: response.headers,
        body: Buffer.from(await response.arrayBuffer())
    };
}

async function getFileUrl(t, path, { authorization = `Bearer ${validTestToken}` } = {}) {
    installDatabaseMocks(t);
    const response = await fetch(`${baseUrl}${path}`, { headers: { Authorization: authorization } });
    return { status: response.status, headers: response.headers, body: await response.json() };
}

async function getDocuments(t, { authorization, query = "" } = {}) {
    installDatabaseMocks(t);
    const headers = authorization ? { Authorization: authorization } : {};
    const response = await fetch(`${baseUrl}/api/documents${query}`, { headers });
    return {
        status: response.status,
        body: await response.json()
    };
}

test("GET /api/receiving-channels returns channels from the master table", async (t) => {
    queryRows = [
        { code: "EMAIL", name: "อีเมล" },
        { code: "PAPER", name: "เอกสารกระดาษ" }
    ];
    installDatabaseMocks(t);

    const response = await fetch(`${baseUrl}/api/receiving-channels`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.data, queryRows);
    assert.match(observedQueries[0].sql, /FROM channels/);
});

test("document list rejects unauthenticated access before querying private records", async (t) => {
    queryRows = [{
        reference_no: "PUBLIC-001",
        document_type: "Notice",
        receive_date: "2026-01-02",
        status: "Received",
        id: 101,
        subject: "private subject",
        sender_contact: "private contact",
        owner_id: 17,
        file_key: "private/key",
        owner_username: "private-user",
        nested: { private: true }
    }];

    const { status, body } = await getDocuments(t);
    assert.equal(status, 401);
    assert.equal(body.error, "Unauthorized");
    assert.deepEqual(observedQueries, []);
});

test("document SQL is not queried for unauthenticated requests", async (t) => {
    queryRows = [];

    const result = await getDocuments(t);
    assert.equal(result.status, 401);
    assert.deepEqual(observedQueries, []);
});

test("document filters are not evaluated before authentication", async (t) => {
    queryRows = [];

    const result = await getDocuments(t, {
        query: "?subject=private&sender_name=private&receiver_name=private&search=private&reference_no=PUBLIC&document_type=Notice&status=Received&from_date=2026-01-01"
    });
    assert.equal(result.status, 401);
    assert.deepEqual(observedQueries, []);
});

test("faculty_staff list SQL remains scoped to owned or assigned documents", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 17,
        reference_no: "STAFF-001",
        document_type: "Notice",
        receive_date: "2026-01-02",
        status: "Received",
        file_key: "private/key",
        file_name: "staff.pdf",
        file_size: 10,
        mime_type: "application/pdf"
    }];

    const { status, body } = await getDocuments(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 200);
    assert.match(observedQueries[0].sql, /d\.assignee_id = \? OR EXISTS/);
    assert.match(observedQueries[0].sql, /previous_assignee_id = \?/);
    // 2 ค่าแรกเป็นของคอลัมน์ viewer_forwarded, 3 ค่าถัดไปเป็นของ JOIN ดาว/แถวมอบหมาย (#77)
    // ตามด้วยเงื่อนไขสิทธิ์ current/previous assignee
    assert.deepEqual(observedQueries[0].params.slice(0, 2), [17, "17"]);
    assert.deepEqual(observedQueries[0].params.slice(2, 5), [17, 17, "17"]);
    assert.deepEqual(observedQueries[0].params.slice(5, 7), [17, "17"]);
    assert.equal(body.data[0].id, 17);
    assert.equal(body.data[0].file_name, "staff.pdf");
});

test("admin, executive, and document_officer retain system-wide list access", async (t) => {
    for (const role of ["admin", "executive", "document_officer"]) {
        currentRole = role;
        queryRows = [{ id: 22, reference_no: `${role}-001`, file_key: "existing/key" }];

        const { status, body } = await getDocuments(t, {
            authorization: `Bearer ${validTestToken}`
        });

        assert.equal(status, 200, `${role} should retain list access`);
        assert.doesNotMatch(observedQueries[0].sql, /d\.owner_id = \? OR d\.assignee_id = \?/);
        assert.equal(body.data[0].id, 22);
        assert.equal(body.data[0].file_key, "existing/key");
    }
});

test("invalid non-Guest authorization is rejected and does not query documents", async (t) => {
    queryRows = [{ reference_no: "SHOULD-NOT-RETURN" }];

    const { status, body } = await getDocuments(t, {
        authorization: "Bearer invalid-test-token"
    });

    assert.equal(status, 401);
    assert.equal(body.error, "Unauthorized");
    assert.deepEqual(observedQueries, []);
});

test("download-file rejects unauthenticated requests before querying the database", async (t) => {
    queryRows = [];

    const { status, body } = await getDownload(t);

    assert.equal(status, 401);
    assert.equal(JSON.parse(body.toString()).error, "Unauthorized");
    assert.deepEqual(observedQueries, []);
    assert.deepEqual(observedS3Keys, []);
});

test("preview-url authorizes before issuing 300-second preview/download URLs and records no URL in audit", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 44,
        owner_id: 17,
        assignee_id: 17,
        file_key: "documents/44/report.pdf",
        file_name: "report.pdf",
        file_size: 13,
        mime_type: "application/pdf"
    }];

    const { status, headers, body } = await getFileUrl(t, "/api/documents/44/preview-url");

    assert.equal(status, 200);
    assert.equal(headers.get("cache-control"), "private, no-store");
    assert.equal(body.can_preview, true);
    assert.equal(body.preview_url, "https://bucket.s3.test/documents/44/report.pdf?expires=300");
    assert.equal(body.download_url, "https://bucket.s3.test/documents/44/report.pdf?expires=300");
    assert.deepEqual(observedUrlCalls.map(({ options }) => options), [
        { disposition: "inline", fileName: "report.pdf", contentType: "application/pdf", expiresIn: 300 },
        { disposition: "attachment", fileName: "report.pdf", contentType: "application/pdf", expiresIn: 300 }
    ]);
    assert.equal(observedAuditRows.length, 1);
    assert.equal(observedAuditRows[0][4], "DOCUMENT_FILE_ACCESS");
    assert.deepEqual(JSON.parse(observedAuditRows[0][7]), {
        access_type: "preview_and_download_urls",
        delivery: "presigned_url"
    });
    assert.doesNotMatch(JSON.stringify(observedAuditRows), /https:\/\/|X-Amz|expires=300/);
});

test("download-url authorizes, returns a fresh no-store attachment URL, and audits no URL", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 44,
        owner_id: 17,
        assignee_id: 17,
        file_key: "documents/44/notes.docx",
        file_name: "notes.docx",
        file_size: 32,
        mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    }];

    const { status, headers, body } = await getFileUrl(t, "/api/documents/44/download-url");

    assert.equal(status, 200);
    assert.equal(headers.get("cache-control"), "private, no-store");
    assert.equal(body.download_url, "https://bucket.s3.test/documents/44/notes.docx?expires=300");
    assert.equal(body.expires_in, 300);
    assert.deepEqual(observedUrlCalls.map(({ options }) => options), [{
        disposition: "attachment",
        fileName: "notes.docx",
        contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        expiresIn: 300
    }]);
    assert.deepEqual(JSON.parse(observedAuditRows[0][7]), {
        access_type: "download_url",
        delivery: "presigned_url"
    });
    assert.doesNotMatch(JSON.stringify(observedAuditRows), /https:\/\/|X-Amz|expires=300/);
});

test("previous assignee can read a document through a fresh preview URL", async (t) => {
    currentRole = "faculty_staff";
    previousAssigneeAccess = true;
    queryRows = [{
        id: 44,
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/previous.pdf",
        file_name: "previous.pdf",
        file_size: 13,
        mime_type: "application/pdf"
    }];

    const { status, body } = await getFileUrl(t, "/api/documents/44/preview-url");

    assert.equal(status, 200);
    assert.equal(body.preview_url, "https://bucket.s3.test/documents/44/previous.pdf?expires=300");
    assert.ok(observedQueries.some(({ sql, params }) =>
        sql.includes("AS previous_assignee") && params[0] === "17" && params[1] === 44
    ));
    previousAssigneeAccess = false;
});

test("preview-url enables PDF, JPG, JPEG, and PNG previews", async (t) => {
    currentRole = "faculty_staff";
    const samples = [
        ["report.pdf", "application/pdf"],
        ["photo.jpg", "image/jpeg"],
        ["photo.jpeg", "image/jpeg"],
        ["scan.png", "image/png"]
    ];
    installDatabaseMocks(t);

    for (const [fileName, mimeType] of samples) {
        queryRows = [{
            id: 44,
            owner_id: 17,
            assignee_id: 17,
            file_key: `documents/44/${fileName}`,
            file_name: fileName,
            file_size: 13,
            mime_type: mimeType
        }];
        const response = await fetch(`${baseUrl}/api/documents/44/preview-url`, {
            headers: { Authorization: `Bearer ${validTestToken}` }
        });
        const body = await response.json();
        assert.equal(response.status, 200, fileName);
        assert.equal(body.can_preview, true, fileName);
        assert.ok(body.preview_url, fileName);
    }

    assert.deepEqual(observedUrlCalls.filter(call => call.options.disposition === "inline").map(call => call.options.contentType),
        samples.map(([, mimeType]) => mimeType));
});

test("preview-url denies unrelated faculty without signing or writing an access audit", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 44,
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/private.pdf",
        file_name: "private.pdf",
        file_size: 13,
        mime_type: "application/pdf"
    }];

    const { status } = await getFileUrl(t, "/api/documents/44/preview-url");

    assert.equal(status, 403);
    assert.deepEqual(observedUrlCalls, []);
    assert.deepEqual(observedAuditRows, []);
});

test("download-url denies unrelated faculty without signing or writing an access audit", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 44,
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/private.docx",
        file_name: "private.docx",
        file_size: 13,
        mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    }];

    const { status } = await getFileUrl(t, "/api/documents/44/download-url");

    assert.equal(status, 403);
    assert.deepEqual(observedUrlCalls, []);
    assert.deepEqual(observedAuditRows, []);
});

test("preview-url uses the authenticated stream fallback and audits only the delivery mode", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        id: 44,
        owner_id: 17,
        assignee_id: 17,
        file_key: "documents/44/report.pdf",
        file_name: "report.pdf",
        file_size: 13,
        mime_type: "application/pdf"
    }];
    signedUrlFactory = async () => { throw new Error("test signing failure"); };

    const { status, body } = await getFileUrl(t, "/api/documents/44/preview-url");

    assert.equal(status, 200);
    assert.equal(body.preview_url, "/api/documents/44/preview-file");
    assert.equal(body.download_url, "/api/documents/44/download-file");
    assert.deepEqual(JSON.parse(observedAuditRows[0][7]), {
        access_type: "preview_and_download_urls",
        delivery: "authenticated_fallback"
    });
    assert.doesNotMatch(JSON.stringify(observedAuditRows), /test signing failure/);
    signedUrlFactory = async (fileKey, options) => `https://bucket.s3.test/${fileKey}?expires=${options.expiresIn}`;
});

test("download-file denies unrelated faculty_staff documents without reading S3", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/private.pdf",
        file_metadata_id: 4,
        file_name: "private.pdf",
        file_size: 10,
        mime_type: "application/pdf"
    }];

    const { status, body } = await getDownload(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 403);
    assert.deepEqual(JSON.parse(body.toString()), { error: "Forbidden" });
    assert.deepEqual(observedS3Keys, []);
});

test("download-file streams authorized S3 content with safe headers and minimal SQL projection", async (t) => {
    currentRole = "faculty_staff";
    queryRows = [{
        owner_id: 17,
        assignee_id: 17,
        file_key: "documents/44/report.pdf",
        file_metadata_id: 4,
        file_name: "report\".pdf",
        file_size: 13,
        mime_type: "application/pdf",
        subject: "must not be selected"
    }];
    s3ObjectFactory = async () => ({
        Body: Readable.from([Buffer.from("test file data")]),
        ContentLength: 14
    });

    const { status, headers, body } = await getDownload(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 200);
    assert.equal(body.toString(), "test file data");
    assert.equal(headers.get("content-type"), "application/pdf");
    assert.equal(headers.get("content-length"), "14");
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.match(headers.get("content-disposition"), /filename="report_.pdf"/);
    assert.deepEqual(observedS3Keys, ["documents/44/report.pdf"]);
    assert.match(observedQueries[0].sql, /d\.owner_id,\s*d\.assignee_id,\s*d\.file_key/);
    assert.match(observedQueries[0].sql, /f\.id AS file_metadata_id,\s*f\.file_name,\s*f\.file_size,\s*f\.mime_type/);
    assert.doesNotMatch(observedQueries[0].sql, /d\.\*/i);
    assert.doesNotMatch(observedQueries[0].sql, /subject/i);
});

test("download-file returns 404 when file metadata is absent", async (t) => {
    currentRole = "admin";
    queryRows = [{
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/report.pdf",
        file_metadata_id: null
    }];

    const { status, body } = await getDownload(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 404);
    assert.deepEqual(JSON.parse(body.toString()), { error: "Document or file not found" });
    assert.deepEqual(observedS3Keys, []);
});

test("download-file maps missing S3 objects to a safe 404 response", async (t) => {
    currentRole = "admin";
    queryRows = [{
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/missing.pdf",
        file_metadata_id: 4,
        file_name: "missing.pdf",
        file_size: 10,
        mime_type: "application/pdf"
    }];
    s3ObjectFactory = async () => {
        const error = new Error("internal S3 details");
        error.name = "NoSuchKey";
        throw error;
    };

    const { status, body } = await getDownload(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 404);
    assert.deepEqual(JSON.parse(body.toString()), { error: "Document or file not found" });
    assert.doesNotMatch(body.toString(), /internal S3 details/);
});

test("download-file handles S3 stream errors without exposing internal details", async (t) => {
    currentRole = "admin";
    queryRows = [{
        owner_id: 99,
        assignee_id: 88,
        file_key: "documents/44/error.pdf",
        file_metadata_id: 4,
        file_name: "error.pdf",
        file_size: 10,
        mime_type: "application/pdf"
    }];
    s3ObjectFactory = async () => {
        const body = new PassThrough();
        process.nextTick(() => {
            const error = new Error("internal stream details");
            error.name = "StreamError";
            body.destroy(error);
        });
        return { Body: body, ContentLength: 10 };
    };

    const { status, headers, body } = await getDownload(t, {
        authorization: `Bearer ${validTestToken}`
    });

    assert.equal(status, 500);
    assert.deepEqual(JSON.parse(body.toString()), { error: "Failed to download document" });
    assert.equal(headers.get("content-disposition"), null);
    assert.doesNotMatch(body.toString(), /internal stream details/);
});

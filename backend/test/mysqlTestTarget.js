// ตัวเลือก MySQL สำหรับ integration test (กติกาเดียวกับ migrationV7.test.js)
// ต้องตั้ง MIGRATION_TEST_DB_URL (mysql://user:pass@host:port), MIGRATION_TEST_DB_CA และ
// MIGRATION_TEST_DB_ISOLATED=I_HAVE_VERIFIED_THIS_IS_AN_ISOLATED_TEST_INSTANCE
// ไม่ตั้ง MIGRATION_TEST_DB_URL = คืน null (test ที่ใช้จะ skip; npm test ปกติไม่ต่อ DB)
// MIGRATION_TEST_DB_TLS_SERVERNAME (optional) ใช้เมื่อ cert ของ server ไม่ได้ออกให้ hostname ใน URL
// เช่น MySQL ใน Docker ที่ใช้ cert auto-generated
const fs = require("node:fs");
const path = require("node:path");

const ISOLATED_TARGET_ACK = "I_HAVE_VERIFIED_THIS_IS_AN_ISOLATED_TEST_INSTANCE";

function getTestMysqlConfig() {
    const rawUrl = process.env.MIGRATION_TEST_DB_URL;
    if (!rawUrl) return null;
    if (process.env.MIGRATION_TEST_DB_ISOLATED !== ISOLATED_TARGET_ACK) {
        throw new Error("MySQL integration tests require MIGRATION_TEST_DB_ISOLATED to confirm an isolated test instance");
    }

    let endpoint;
    try {
        endpoint = new URL(rawUrl);
    } catch {
        throw new Error("MIGRATION_TEST_DB_URL is not a valid mysql:// server URL");
    }
    if (endpoint.protocol !== "mysql:" || !endpoint.hostname || (endpoint.pathname && endpoint.pathname !== "/") || endpoint.search || endpoint.hash) {
        throw new Error("MIGRATION_TEST_DB_URL must be a server-only mysql:// URL without a database, query, or fragment");
    }
    if (/(^|[._-])(prod(?:uction)?|live|shared|primary|main)([._-]|$)/i.test(endpoint.hostname)) {
        throw new Error("MySQL integration tests refuse production or shared database hostnames");
    }

    const caPath = process.env.MIGRATION_TEST_DB_CA;
    if (!caPath || !fs.existsSync(caPath)) {
        throw new Error("Set MIGRATION_TEST_DB_CA to the trusted MySQL/RDS CA bundle file");
    }

    const port = Number(endpoint.port || 3306);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("MIGRATION_TEST_DB_URL has an invalid MySQL port");
    }

    const servername = process.env.MIGRATION_TEST_DB_TLS_SERVERNAME;
    return {
        host: endpoint.hostname,
        port,
        user: decodeURIComponent(endpoint.username),
        password: decodeURIComponent(endpoint.password),
        charset: "utf8mb4",
        ssl: {
            ca: fs.readFileSync(path.resolve(caPath)),
            minVersion: "TLSv1.2",
            rejectUnauthorized: true,
            ...(servername ? { servername, checkServerIdentity: (host, cert) => require("node:tls").checkServerIdentity(servername, cert) } : {})
        }
    };
}

module.exports = { getTestMysqlConfig, ISOLATED_TARGET_ACK };

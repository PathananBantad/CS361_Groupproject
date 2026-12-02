// ศูนย์รวมการตั้งค่าที่อ่านจาก Environment Variables
//
// แบ่งเป็น 2 กลุ่มชัดเจน:
//   1) PUBLIC  — ค่าระบุตัวตนสาธารณะ (Cognito User Pool ID, App Client ID, Origin ของเว็บ)
//                ไม่ใช่ความลับ (ฝั่ง Browser ก็เห็นค่าเหล่านี้) ตั้งผ่าน Environment ของแต่ละบัญชี
//   2) SECRET  — SESSION_SECRET, AUTH_JWT_SECRET, TU_API_KEY, COGNITO_CLIENT_SECRET, DB/AWS credentials
//                ต้องมาจาก Environment เท่านั้น ห้ามมีค่า fallback ในซอร์สโค้ด

function readList(value) {
    return String(value || "")
        .split(",")
        .map(item => item.trim())
        .filter(Boolean);
}

function readEnv(name) {
    const value = process.env[name];
    return typeof value === "string" ? value.replace(/^['"]|['"]$/g, "").trim() : "";
}

const isProduction = () => readEnv("NODE_ENV").toLowerCase() === "production";

// ---------- PUBLIC identifiers ----------
// ไม่มีค่าเริ่มต้นของ User Pool / App Client / Origin ที่ deploy จริง: ต้องมาจาก Environment ของแต่ละบัญชี
// (กันไม่ให้ระบบยอมรับ token จาก User Pool ของบัญชีเก่าโดยไม่ตั้งใจ)
const DEFAULT_REGION = "us-east-1";
// ค่าเริ่มต้นสำหรับ Local dev เท่านั้น — Origin จริงตั้งผ่าน CORS_ALLOWED_ORIGINS
const DEFAULT_CORS_ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
];

function getPublicCognitoConfig() {
    const userPoolId = readEnv("COGNITO_USER_POOL_ID");
    const appClientId = readEnv("COGNITO_APP_CLIENT_ID");
    const region = readEnv("COGNITO_REGION") ||
        (userPoolId.includes("_") ? userPoolId.split("_")[0] : "") ||
        readEnv("AWS_REGION") ||
        DEFAULT_REGION;

    const allowedUserPoolIds = [...new Set([userPoolId, ...readList(process.env.COGNITO_ALLOWED_USER_POOL_IDS)])].filter(Boolean);
    const allowedClientIds = [...new Set([appClientId, ...readList(process.env.COGNITO_ALLOWED_CLIENT_IDS)])].filter(Boolean);

    return {
        region,
        userPoolId,
        appClientId,
        allowedUserPoolIds,
        allowedClientIds,
        allowedIssuers: allowedUserPoolIds.map(poolId => {
            const poolRegion = poolId.split("_")[0] || region;
            return `https://cognito-idp.${poolRegion}.amazonaws.com/${poolId}`;
        })
    };
}

function getCorsAllowedOrigins() {
    const configured = readList(process.env.CORS_ALLOWED_ORIGINS);
    return (configured.length ? configured : DEFAULT_CORS_ALLOWED_ORIGINS)
        .map(origin => origin.replace(/\/+$/, "").toLowerCase());
}

// ---------- SECRETS (Environment เท่านั้น) ----------
const MIN_JWT_SECRET_LENGTH = 16;

// Secret สำหรับเซ็น HS256 fallback token: ใช้ AUTH_JWT_SECRET ถ้ามี (แนะนำ) ไม่งั้นใช้ SESSION_SECRET เดิม
function getAuthJwtSecret() {
    const secret = readEnv("AUTH_JWT_SECRET") || readEnv("SESSION_SECRET");
    return secret.length >= MIN_JWT_SECRET_LENGTH ? secret : null;
}

function getTuApiConfig() {
    return {
        url: readEnv("TU_API_URL") || "https://restapi.tu.ac.th/api/v1/auth/Ad/verify",
        apiKey: readEnv("TU_API_KEY") || readEnv("TU_APP_KEY") || null
    };
}

// โหมดข้ามการตรวจ TU API (ยอมรับอีเมล @dome.tu.ac.th โดยไม่ตรวจรหัสผ่าน) — ใช้ได้เฉพาะ Local dev เท่านั้น
function isTuDevBypassEnabled() {
    return !isProduction() && readEnv("TU_AUTH_DEV_BYPASS").toLowerCase() === "true";
}

function getFallbackTokenTtlSeconds() {
    const hours = Number(readEnv("AUTH_FALLBACK_TOKEN_TTL_HOURS") || 8);
    const safeHours = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24) : 8;
    return Math.round(safeHours * 3600);
}

const FALLBACK_TOKEN_ISSUER = "docuflow-auth-fallback";

module.exports = {
    isProduction,
    getPublicCognitoConfig,
    getCorsAllowedOrigins,
    getAuthJwtSecret,
    getTuApiConfig,
    isTuDevBypassEnabled,
    getFallbackTokenTtlSeconds,
    FALLBACK_TOKEN_ISSUER,
    MIN_JWT_SECRET_LENGTH
};

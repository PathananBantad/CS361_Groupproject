// เขียน frontend/js/env.js จาก Environment (เฉพาะค่าสาธารณะ ห้ามใส่ความลับ)
// ใช้: COGNITO_USER_POOL_ID, COGNITO_APP_CLIENT_ID, DOCUFLOW_API_URL, [COGNITO_REGION]
const fs = require("node:fs");
const path = require("node:path");

function buildFrontendEnv(environment) {
  const userPoolId = (environment.COGNITO_USER_POOL_ID || "").trim();
  const clientId = (environment.COGNITO_APP_CLIENT_ID || "").trim();
  const apiUrl = (environment.DOCUFLOW_API_URL || "").trim().replace(/\/+$/, "");
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d_[A-Za-z0-9]+$/.test(userPoolId)) throw new Error("COGNITO_USER_POOL_ID is missing or invalid.");
  if (!/^[a-z0-9]+$/.test(clientId)) throw new Error("COGNITO_APP_CLIENT_ID is missing or invalid.");
  if (!/^https:\/\/[a-z0-9.-]+$/.test(apiUrl)) throw new Error("DOCUFLOW_API_URL must be an HTTPS origin.");
  return {
    cognitoUserPoolId: userPoolId,
    cognitoAppClientId: clientId,
    cognitoRegion: (environment.COGNITO_REGION || "").trim() || userPoolId.split("_")[0],
    apiUrl
  };
}

if (require.main === module) {
  const target = path.resolve(process.argv[2] || path.join(__dirname, "../frontend/js/env.js"));
  const env = buildFrontendEnv(process.env);
  fs.writeFileSync(target,
    "// ค่าสาธารณะของบัญชี AWS ที่ deploy (ไม่ใช่ความลับ) — สร้างด้วย scripts/generate-frontend-env.js\n" +
    `window.DOCUFLOW_ENV = ${JSON.stringify(env, null, 4)};\n`);
  console.log(`Wrote ${target}`);
}

module.exports = { buildFrontendEnv };

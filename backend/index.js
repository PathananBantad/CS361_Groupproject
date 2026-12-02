const serverless = require("serverless-http");
const app = require("./server");

// ไฟล์เอกสารต้องส่งเป็น base64 มิฉะนั้น Lambda จะแปลงเป็น UTF-8 แล้วไฟล์เสีย
const serverlessHandler = serverless(app, {
    binary: ["application/pdf", "image/*", "application/msword", "application/vnd.*", "application/octet-stream"]
});

// รองรับ Cognito PostAuthentication Trigger ภายในฟังก์ชัน cs361-v2-documentflow-api ตัวเดิม
async function handleCognitoPostAuth(event) {
    console.log("PostAuthentication trigger started for user:", event.userName);
    const {
        CognitoIdentityProviderClient,
        AdminListGroupsForUserCommand,
        AdminAddUserToGroupCommand
    } = require("@aws-sdk/client-cognito-identity-provider");

    const userPoolId = event.userPoolId;
    const userName = event.userName;
    const userAttributes = event.request?.userAttributes || {};
    const email = (userAttributes.email || userName || "").toLowerCase().trim();

    try {
        const cognitoClient = new CognitoIdentityProviderClient({});
        // 1. ตรวจสอบว่า user มีกลุ่มอยู่แล้วหรือไม่
        const listRes = await cognitoClient.send(new AdminListGroupsForUserCommand({
            UserPoolId: userPoolId,
            Username: userName
        }));
        const currentGroups = listRes.Groups || [];

        // 2. ถ้ามีกลุ่มอยู่แล้ว (ไม่ว่าจะเป็น default หรือแอดมินตั้งให้) -> ข้ามทันที ห้ามใส่ซ้ำหรือ reset ทับ
        if (currentGroups.length > 0) {
            console.log(`User [${userName}] already has groups: ${currentGroups.map(g => g.GroupName).join(", ")}. Skipping.`);
            return event;
        }

        // 3. ผู้ใช้ใหม่ที่เข้าสู่ระบบ: กำหนดกลุ่มเริ่มต้นเป็น "Staff/Instructor" ใน Cognito
        const targetGroup = "Staff/Instructor";
        await cognitoClient.send(new AdminAddUserToGroupCommand({
            UserPoolId: userPoolId,
            Username: userName,
            GroupName: targetGroup
        }));
        console.log(`Successfully added user [${userName}] to group "${targetGroup}".`);
    } catch (err) {
        console.error("PostAuthentication trigger error:", err);
    }
    return event;
}

module.exports.handler = async (event, context) => {
    if (context) {
        context.callbackWaitsForEmptyEventLoop = false;
    }
    // หากถูกเรียกจาก Cognito Post Authentication Trigger
    if (event && event.triggerSource && event.triggerSource.startsWith("PostAuthentication_")) {
        return await handleCognitoPostAuth(event);
    }
    // งานดูแลระบบ: Migrate DB (เรียกได้เฉพาะผ่าน lambda:InvokeFunction ด้วย IAM — event จาก Function URL มี requestContext เสมอ)
    if (event && event.docuflowTask === "migrate" && !event.requestContext) {
        const { runMigration } = require("./migrate");
        const logs = [];
        await runMigration(require("./db"), message => {
            logs.push(String(message));
            console.log(message);
        });
        return { ok: true, logs };
    }
    // หากถูกเรียกจาก API Gateway / Function URL
    const response = await serverlessHandler(event, context);
    if (response) {
        if (response.headers) {
            delete response.headers['access-control-allow-origin'];
            delete response.headers['Access-Control-Allow-Origin'];
            delete response.headers['access-control-allow-credentials'];
            delete response.headers['Access-Control-Allow-Credentials'];
        }
        if (response.multiValueHeaders) {
            delete response.multiValueHeaders['access-control-allow-origin'];
            delete response.multiValueHeaders['Access-Control-Allow-Origin'];
            delete response.multiValueHeaders['access-control-allow-credentials'];
            delete response.multiValueHeaders['Access-Control-Allow-Credentials'];
        }
    }
    return response;
};

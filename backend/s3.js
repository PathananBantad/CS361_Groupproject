const {
    S3Client,
    GetObjectCommand,
    PutObjectCommand,
    HeadObjectCommand,
    DeleteObjectCommand
} = require("@aws-sdk/client-s3");

const {
    getSignedUrl
} = require("@aws-sdk/s3-request-presigner");

const path = require("path");

require("dotenv").config();

const bucketName = process.env.S3_BUCKET || process.env.AWS_S3_BUCKET || "";

const s3Region =
    process.env.AWS_S3_REGION ||
    process.env.AWS_REGION ||
    process.env.AWS_DEFAULT_REGION;

const envAccessKey = process.env.AWS_ACCESS_KEY_ID || process.env.aws_access_key_id;
const envSecretKey = process.env.AWS_SECRET_ACCESS_KEY || process.env.aws_secret_access_key;
const envSessionToken = process.env.AWS_SESSION_TOKEN || process.env.aws_session_token;
const s3 = new S3Client({
    ...(envAccessKey && envSecretKey ? {
        credentials: {
            accessKeyId: envAccessKey,
            secretAccessKey: envSecretKey,
            sessionToken: envSessionToken
        }
    } : {}),
    ...(s3Region ? { region: s3Region } : {})
});

const { timeAsync } = require("./performanceMetrics");
const originalSend = s3.send.bind(s3);
s3.send = (...args) => timeAsync("s3Ms", () => originalSend(...args));

function getConfiguredBucketName(config = process.env) {
    const configuredBucketName = config.S3_BUCKET || config.AWS_S3_BUCKET;
    if (!configuredBucketName) {
        throw new Error("S3 bucket configuration is missing.");
    }
    return configuredBucketName;
}

// Helper function to resolve MIME type by extension
function getMimeTypeByExtension(fileNameOrKey) {
    if (!fileNameOrKey) return "application/octet-stream";
    const ext = path.extname(fileNameOrKey).toLowerCase();
    const mimeMap = {
        ".pdf": "application/pdf",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".doc": "application/msword",
        ".xls": "application/vnd.ms-excel",
        ".ppt": "application/vnd.ms-powerpoint"
    };
    return mimeMap[ext] || "application/octet-stream";
}

// Create upload URL (PUT)
async function createUploadUrl(fileKey, contentType) {
    const finalContentType = contentType || getMimeTypeByExtension(fileKey);
    const configuredBucketName = getConfiguredBucketName();

    const command = new PutObjectCommand({
        Bucket: configuredBucketName,
        Key: fileKey,
        ContentType: finalContentType
    });

    return await getSignedUrl(s3, command, {
        expiresIn: 300
    });
}

// Read a file from S3 through the backend
async function getS3Object(fileKey) {
    if (!fileKey) {
        throw new Error("File key is required.");
    }

    const command = new GetObjectCommand({
        Bucket: getConfiguredBucketName(),
        Key: fileKey
    });

    return await s3.send(command);
}

async function getObjectMetadata(fileKey) {
    if (!fileKey) throw new Error("File key is required.");
    return s3.send(new HeadObjectCommand({ Bucket: getConfiguredBucketName(), Key: fileKey }));
}

// Create download or preview URL with proper ContentType and Disposition
async function createDownloadUrl(fileKey, options = {}) {
    const {
        disposition = "inline",
        fileName = null,
        contentType = null,
        expiresIn = 300
    } = options;
    // จำกัดอายุ URL ให้สั้นเสมอ (1 วินาที – 5 นาที)
    const ttl = Math.min(300, Math.max(1, Number(expiresIn) || 300));

    const resolvedContentType = contentType || getMimeTypeByExtension(fileName || fileKey);
    const configuredBucketName = getConfiguredBucketName();

    let originalName = fileName;
    if (!originalName) {
        const parts = fileKey.split("/");
        const lastPart = parts[parts.length - 1];
        const dashIdx = lastPart.indexOf("-");
        originalName = dashIdx !== -1 ? lastPart.substring(dashIdx + 1) : lastPart;
    }

    const safeAsciiName = originalName.replace(/[^\x20-\x7E]/g, "_");
    const encodedName = encodeURIComponent(originalName);

    // สำหรับ Bucket my-project-v1-2026:
    // เนื่องจาก AWS IAM Key โดน Quarantine บล็อก GetObject ผ่าน signed URL
    // แต่ตัว Bucket เป็น Public Read สามารถเข้าถึงผ่าน Public URL ได้ 100%
    if (configuredBucketName === "my-project-v1-2026") {
    throw new Error(
        "Public S3 download is disabled. Configure secure presigned URLs."
    );
}

    // กรณี Bucket ทั่วไปหรือบน Lambda ที่ใช้ IAM Role
    try {
        const contentDisposition = disposition === "attachment"
            ? `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`
            : `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`;

        const command = new GetObjectCommand({
            Bucket: configuredBucketName,
            Key: fileKey,
            ResponseContentType: resolvedContentType,
            ResponseContentDisposition: contentDisposition
        });

        return await getSignedUrl(s3, command, {
            expiresIn: ttl
        });
    } catch (e) {
    console.error("Failed to create S3 presigned download URL:", e);
    throw new Error("Unable to generate a secure download URL.");
    }
}

// Delete an object from S3
async function deleteS3Object(fileKey) {
    if (!fileKey) return;
    const configuredBucketName = getConfiguredBucketName();
    try {
        const command = new DeleteObjectCommand({
            Bucket: configuredBucketName,
            Key: fileKey
        });
        return await s3.send(command);
    } catch (err) {
        console.warn("Failed to delete S3 object:", fileKey, err.message);
    }
}

module.exports = {
    createUploadUrl,
    createDownloadUrl,
    getS3Object,
    getObjectMetadata,
    getMimeTypeByExtension,
    getObjectBuffer,
    uploadObjectBuffer,
    deleteS3Object,
    bucketName,
    s3Region,
    getConfiguredBucketName
};


// ดึง Buffer ของไฟล์จาก S3
async function getObjectBuffer(fileKey) {
    const configuredBucketName = getConfiguredBucketName();
    const command = new GetObjectCommand({
        Bucket: configuredBucketName,
        Key: fileKey
    });

    const response = await s3.send(command);
    const byteArray = await response.Body.transformToByteArray();

    return {
        buffer: Buffer.from(byteArray),
        contentType:
            response.ContentType || getMimeTypeByExtension(fileKey),
        contentLength: response.ContentLength
    };
}

// อัปโหลด Buffer ไปยัง S3
async function uploadObjectBuffer(fileKey, buffer, contentType) {
    const configuredBucketName = getConfiguredBucketName();
    const command = new PutObjectCommand({
        Bucket: configuredBucketName,
        Key: fileKey,
        Body: buffer,
        ContentType: contentType || getMimeTypeByExtension(fileKey)
    });

    return await s3.send(command);
}

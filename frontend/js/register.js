/* =====================================================
   REGISTER DOCUMENT
   Electronic Mailbox & Document Flow System
===================================================== */

const registerForm = document.getElementById("registerForm");
const fileInput = document.getElementById("file");
const fileText = document.getElementById("fileText");
const uploadBox = document.querySelector(".upload-box");
const submitBtn = document.getElementById("submitBtn");
const submitText = document.getElementById("submitText");
const assigneeInput = document.getElementById("assigneeName");
const recipientInput = document.getElementById("recipient");
const receiveChannelInput = document.getElementById("receiveChannel");
const receiveChannelStatus = document.getElementById("receiveChannelStatus");
const paperRemarksHint = document.getElementById("paperRemarksHint");
const copyAssigneeButton = document.getElementById("copyAssigneeToRecipient");
const officialInput = document.getElementById("isOfficial");
const docNoInput = document.getElementById("docNo");
const assigneeField = document.getElementById("assigneeField");
const recipientField = document.getElementById("recipientField");

const senderSuggestionFields = {
    department: {
        input: document.getElementById("senderDept"),
        list: document.getElementById("senderDeptSuggestions"),
        clearButton: document.getElementById("clearSenderDeptSuggestions"),
        key: "sender-departments"
    },
    sender: {
        input: document.getElementById("senderName"),
        list: document.getElementById("senderNameSuggestions"),
        clearButton: document.getElementById("clearSenderNameSuggestions"),
        key: "sender-names"
    }
};
const SENDER_SUGGESTION_LIMIT = 10;

function senderSuggestionStorageKey(field) {
    try {
        const username = (localStorage.getItem("docuflow_user") || "").trim().toLowerCase();
        return username ? `docuflow:register-suggestions:${encodeURIComponent(username)}:${field.key}` : null;
    } catch (error) {
        console.warn("DocuFlow: could not read the signed-in user for sender suggestions", error);
        return null;
    }
}

function readSenderSuggestions(field) {
    const key = senderSuggestionStorageKey(field);
    if (!key) return [];

    try {
        const stored = localStorage.getItem(key);
        if (!stored) return [];
        const entries = JSON.parse(stored);
        if (!Array.isArray(entries)) throw new TypeError("Sender suggestions must be an array");
        return entries
            .filter(entry =>
                entry &&
                typeof entry.value === "string" &&
                entry.value.trim() &&
                Number.isInteger(entry.count) &&
                entry.count > 0 &&
                Number.isFinite(entry.lastUsedAt)
            )
            .sort((a, b) => b.count - a.count || b.lastUsedAt - a.lastUsedAt)
            .slice(0, SENDER_SUGGESTION_LIMIT);
    } catch (error) {
        console.warn("DocuFlow: could not read saved sender suggestions", error);
        try {
            localStorage.removeItem(key);
        } catch (removeError) {
            console.warn("DocuFlow: could not clear invalid sender suggestions", removeError);
        }
        return [];
    }
}

function renderSenderSuggestions(field, entries) {
    field.list.replaceChildren(...entries.map(entry => {
        const option = document.createElement("option");
        option.value = entry.value;
        return option;
    }));
    field.clearButton.hidden = entries.length === 0;
}

function rememberSenderSuggestion(field, value) {
    const normalized = value.trim();
    const key = senderSuggestionStorageKey(field);
    if (!normalized || !key) return;

    const entries = readSenderSuggestions(field);
    const comparisonValue = normalized.toLocaleLowerCase("th-TH");
    const existing = entries.find(entry =>
        entry.value.trim().toLocaleLowerCase("th-TH") === comparisonValue
    );
    if (existing) {
        existing.value = normalized;
        existing.count += 1;
        existing.lastUsedAt = Date.now();
    } else {
        entries.push({ value: normalized, count: 1, lastUsedAt: Date.now() });
    }
    entries.sort((a, b) => b.count - a.count || b.lastUsedAt - a.lastUsedAt);
    const limitedEntries = entries.slice(0, SENDER_SUGGESTION_LIMIT);

    try {
        localStorage.setItem(key, JSON.stringify(limitedEntries));
        renderSenderSuggestions(field, limitedEntries);
    } catch (error) {
        console.warn("DocuFlow: could not save sender suggestions", error);
    }
}

function clearSenderSuggestions(field) {
    const key = senderSuggestionStorageKey(field);
    if (!key) return;
    try {
        localStorage.removeItem(key);
        renderSenderSuggestions(field, []);
    } catch (error) {
        console.warn("DocuFlow: could not clear sender suggestions", error);
    }
}

for (const field of Object.values(senderSuggestionFields)) {
    renderSenderSuggestions(field, readSenderSuggestions(field));
    field.clearButton.addEventListener("click", () => {
        if (window.confirm("ล้างคำแนะนำที่จำไว้สำหรับช่องนี้หรือไม่?")) {
            clearSenderSuggestions(field);
        }
    });
}

const subjectInput = document.getElementById("subject");
const documentTypeInput = document.getElementById("documentType");
const documentTypeSuggestionHint = document.getElementById("documentTypeSuggestionHint");
let documentTypeManuallyEdited = false;
let lastSuggestedDocumentType = "";
function syncDocumentTypeSuggestion() {
    if (documentTypeManuallyEdited) return;

    const suggestion = window.DocuFlowSuggestDocumentType?.(subjectInput.value) || "";
    if (!suggestion) {
        if (lastSuggestedDocumentType && documentTypeInput.value === lastSuggestedDocumentType) {
            documentTypeInput.value = "";
        }
        lastSuggestedDocumentType = "";
        documentTypeSuggestionHint.hidden = true;
        return;
    }

    documentTypeInput.value = suggestion;
    lastSuggestedDocumentType = suggestion;
    const label = documentTypeInput.selectedOptions[0]?.textContent.trim() || suggestion;
    documentTypeSuggestionHint.textContent = `แนะนำอัตโนมัติ: ${label} (แก้ไขได้)`;
    documentTypeSuggestionHint.hidden = false;
}

subjectInput.addEventListener("input", syncDocumentTypeSuggestion);
documentTypeInput.addEventListener("change", () => {
    documentTypeManuallyEdited = true;
    lastSuggestedDocumentType = "";
    documentTypeSuggestionHint.hidden = true;
});
registerForm.addEventListener("reset", () => {
    setTimeout(() => {
        documentTypeManuallyEdited = false;
        lastSuggestedDocumentType = "";
        documentTypeSuggestionHint.hidden = true;
    }, 0);
});



function syncOfficialRegistrationUI() {
    const isOfficial = Boolean(officialInput?.checked);
    if (assigneeField) assigneeField.hidden = isOfficial;
    if (recipientField) recipientField.hidden = isOfficial;
    assigneeInput.required = !isOfficial;
    assigneeInput.disabled = isOfficial;
    recipientInput.required = !isOfficial;
    copyAssigneeButton.disabled = isOfficial || !assigneeInput.value.trim();
    submitText.textContent = isOfficial ? "ลงทะเบียนและส่งให้ผู้รับผิดชอบเรื่อง" : "ลงทะเบียนเอกสาร";
}

docNoInput?.addEventListener("input", () => {
    if (/^(?:ที่|อว)(?:\s|$)/u.test(docNoInput.value.trim())) officialInput.checked = true;
    syncOfficialRegistrationUI();
});
officialInput?.addEventListener("change", syncOfficialRegistrationUI);
registerForm.addEventListener("reset", () => setTimeout(syncOfficialRegistrationUI, 0));
syncOfficialRegistrationUI();

assigneeInput.addEventListener("input", () => {
    copyAssigneeButton.disabled = officialInput.checked || !assigneeInput.value.trim();
});
copyAssigneeButton.addEventListener("click", () => {
    recipientInput.value = assigneeInput.value.trim();
    recipientInput.dispatchEvent(new Event("input"));
});
registerForm.addEventListener("reset", () => {
    copyAssigneeButton.disabled = true;
});

// รายการนามสกุลไฟล์ที่ระบบรองรับ (PDF, DOCX, JPG/JPEG, PNG, XLSX, PPTX)
const ALLOWED_EXTENSIONS = [
    ".pdf",
    ".docx",
    ".jpg",
    ".jpeg",
    ".png",
    ".xlsx",
    ".pptx"
];

// รายการ MIME Types ที่รองรับ
const MIME_TYPE_MAP = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

// Helper เพื่อหา API Base URL
function getApiBaseUrl() {
    if (typeof window.resolveApiBaseUrl === "function") {
        return window.resolveApiBaseUrl();
    }
    const base = window.API_BASE_URL || "";
    return base.endsWith("/api") ? base : `${base}/api`;
}

let receivingChannelCodes = new Set();

function syncPaperRemarksHint() {
    paperRemarksHint.hidden = receiveChannelInput.value !== "PAPER";
}

receiveChannelInput.addEventListener("change", syncPaperRemarksHint);
registerForm.addEventListener("reset", () => setTimeout(syncPaperRemarksHint, 0));

async function loadReceivingChannels() {
    try {
        const response = await window.apiFetch(`${getApiBaseUrl()}/receiving-channels`, {
            cache: "no-store"
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || "Failed to fetch receiving channels");
        }
        if (!Array.isArray(result.data) || result.data.length === 0) {
            throw new Error("The receiving channels response is empty or invalid");
        }

        const channels = result.data.map(channel => {
            if (
                !channel ||
                typeof channel.code !== "string" ||
                !channel.code.trim() ||
                typeof channel.name !== "string" ||
                !channel.name.trim()
            ) {
                throw new Error("The receiving channels response contains an invalid entry");
            }
            return { code: channel.code, name: channel.name };
        });

        const options = [new Option("เลือกช่องทางรับเอกสาร...", "", true, true)];
        for (const channel of channels) {
            options.push(new Option(channel.name, channel.code));
        }
        receiveChannelInput.replaceChildren(...options);
        receivingChannelCodes = new Set(channels.map(channel => channel.code));
        receiveChannelInput.disabled = false;
        receiveChannelStatus.textContent = "";
        syncPaperRemarksHint();
    } catch (error) {
        console.error("Failed to load receiving channels:", error);
        receiveChannelInput.replaceChildren(new Option("โหลดช่องทางรับเอกสารไม่สำเร็จ", ""));
        receiveChannelInput.disabled = true;
        receiveChannelStatus.textContent = "โหลดช่องทางรับเอกสารไม่สำเร็จ กรุณารีเฟรชหน้า หรือติดต่อผู้ดูแลระบบ";
    }
}

loadReceivingChannels();


/* =====================================================
   VALIDATE FILE
===================================================== */
function validateSelectedFile(file) {
    if (!file) {
        return { valid: false, message: "กรุณาแนบไฟล์เอกสาร" };
    }

    const fileName = (file.name || "").trim();
    if (!fileName) {
        return { valid: false, message: "ไม่พบชื่อไฟล์ กรุณาเลือกไฟล์ใหม่" };
    }

    const ext = fileName.substring(fileName.lastIndexOf(".")).toLowerCase();

    // 1. ตรวจสอบนามสกุลไฟล์
    if (!ALLOWED_EXTENSIONS.includes(ext)) {
        return {
            valid: false,
            message: "ไม่รองรับประเภทไฟล์นี้\n\nระบบรองรับเฉพาะไฟล์ PDF, DOCX, JPG/JPEG, PNG, XLSX และ PPTX เท่านั้น"
        };
    }

    // 2. ตรวจสอบขนาดไฟล์
    if (file.size > MAX_FILE_SIZE) {
        return {
            valid: false,
            message: `ไฟล์มีขนาดเกินกำหนด (${(file.size / (1024 * 1024)).toFixed(2)} MB)\nระบบจำกัดขนาดไฟล์ไม่เกิน 10 MB`
        };
    }

    return { valid: true, extension: ext, resolvedMime: MIME_TYPE_MAP[ext] || file.type || "application/octet-stream" };
}

/* =====================================================
   FILE INPUT CHANGE
===================================================== */
const scanStatus = document.getElementById("documentScanStatus");
const scanFields = [
    "docNo", "subject", "senderDept", "senderName", "senderContact",
    "recipient", "sendDate", "deadline", "documentType"
].map(id => ({
    input: document.getElementById(id),
    hint: document.getElementById(`${id}ScanHint`)
}));
let activeScan;
let isSubmitting = false;

for (const { input, hint } of scanFields) {
    input.addEventListener("input", () => {
        hint.hidden = true;
            if (input === documentTypeInput) {
                lastSuggestedDocumentType = "";
                documentTypeSuggestionHint.hidden = true;
            }
    });
}

function resetDocumentScan() {
    activeScan?.abort();
    scanStatus.textContent = "";
    for (const { input, hint } of scanFields) {
        if (!hint.hidden) input.value = "";
        hint.hidden = true;
    }
}

registerForm.addEventListener("reset", resetDocumentScan);

fileInput.addEventListener("change", async () => {
    resetDocumentScan();
    const file = fileInput.files[0];
    fileText.textContent = "เลือกไฟล์ หรือลากไฟล์มาวางที่นี่...";
    if (!file) return;

    const validation = validateSelectedFile(file);
    if (!validation.valid) {
        fileInput.value = "";
        alert(validation.message);
        return;
    }

    const sizeInMb = (file.size / (1024 * 1024)).toFixed(2);
    fileText.textContent = `📎 ${file.name} (${sizeInMb} MB)`;
    if (![".pdf", ".jpg", ".jpeg", ".png"].includes(validation.extension)) {
        scanStatus.textContent = "แนบไฟล์ได้ กรุณากรอกข้อมูลเองสำหรับไฟล์ชนิดนี้";
        return;
    }

    activeScan = new AbortController();
    const { signal } = activeScan;
    scanStatus.textContent = "กำลังอ่านข้อมูลจากเอกสาร…";
    try {
        const { readDocumentFields } = await import("./register-document-scan.mjs");
        const fields = await readDocumentFields(file, validation.extension, signal);
        if (signal.aborted) return;

        const warnings = Array.isArray(fields.warnings) ? fields.warnings : [];
        let filled = 0;
        for (const { input, hint } of scanFields) {
            const value = fields[input.id];
            if (!value || input.value.trim()) continue;
            input.value = value;
            if (!input.value) continue;
            hint.hidden = false;
            if (input === docNoInput) {
                input.dispatchEvent(new Event("input", { bubbles: true }));
            }
            filled++;
        }
        if (warnings.length) {
            const message = warnings.includes("subject")
                ? "อ่านชื่อเรื่องไม่ครบ กรุณากรอกช่องเรื่องเองก่อนลงทะเบียน"
                : "อ่านข้อมูลบางช่องไม่ครบ กรุณาตรวจและกรอกเองก่อนลงทะเบียน";
            scanStatus.textContent = filled ? `กรอกข้อมูลให้แล้ว ${filled} ช่อง ${message}` : message;
        } else if (filled) {
            scanStatus.textContent = `กรอกข้อมูลให้แล้ว ${filled} ช่อง กรุณาตรวจสอบก่อนลงทะเบียน`;
        } else if (scanFields.some(({ input }) => fields[input.id])) {
            scanStatus.textContent = "ช่องที่พบข้อมูลมีค่าที่กรอกไว้แล้ว";
        } else {
            scanStatus.textContent = "ไม่พบข้อมูลสำหรับกรอกอัตโนมัติ กรุณากรอกเอง";
        }
    } catch (error) {
        if (!signal.aborted) {
            console.warn("DocuFlow: document scan failed", error);
            scanStatus.textContent = "อ่านข้อมูลจากไฟล์ไม่สำเร็จ ยังสามารถกรอกเองและลงทะเบียนได้";
        }
    }
});

/* =====================================================
   DRAG & DROP
===================================================== */
if (uploadBox) {
    ["dragenter", "dragover"].forEach(eventName => {
        uploadBox.addEventListener(eventName, (event) => {
            event.preventDefault();
            uploadBox.classList.add("dragging");
        });
    });

    ["dragleave", "drop"].forEach(eventName => {
        uploadBox.addEventListener(eventName, (event) => {
            event.preventDefault();
            uploadBox.classList.remove("dragging");
        });
    });

    uploadBox.addEventListener("drop", (event) => {
        const files = event.dataTransfer.files;
        if (files.length === 0) return;

        const selection = new DataTransfer();
        selection.items.add(files[0]);
        fileInput.files = selection.files;
        fileInput.dispatchEvent(new Event("change"));
    });
}

/* =====================================================
   REGISTER & VALIDATION
===================================================== */
registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!window.getDocuFlowAuthToken()) {
        window.location.replace("login.html");
        return;
    }

    const role = (localStorage.getItem("docuflow_role") || "").toLowerCase().trim();
    if (!["document_officer", "admin"].includes(role)) {
        window.location.replace(role ? "dashboard.html" : "login.html");
        return;
    }
    if (isSubmitting || submitBtn.disabled) return;

    const receiveChannel = receiveChannelInput.value;
    const documentType = document.getElementById("documentType").value;
    const docNo = document.getElementById("docNo").value.trim();
    const subject = document.getElementById("subject").value.trim();
    const senderDept = document.getElementById("senderDept").value.trim();
    const senderName = document.getElementById("senderName").value.trim();
    const senderContact = document.getElementById("senderContact").value.trim();
    const assigneeName = assigneeInput.value.trim();
    const recipient = document.getElementById("recipient").value.trim();
    const sendDate = document.getElementById("sendDate").value;
    const receiveDate = document.getElementById("receiveDate").value;
    const deadline = document.getElementById("deadline").value;
    const remarks = document.getElementById("remarks").value.trim();
    const isOfficial = Boolean(officialInput?.checked);

    // 1. ตรวจสอบไฟล์
    const file = fileInput.files[0];
    const fileValidation = validateSelectedFile(file);
    if (!fileValidation.valid) {
        alert(fileValidation.message);
        return;
    }

    // 2. ตรวจสอบช่องทางรับ
    if (!receivingChannelCodes.has(receiveChannel)) {
        alert("กรุณาเลือกช่องทางที่เจ้าหน้าที่ได้รับเอกสารจริง");
        return;
    }

    // 3. ตรวจสอบฟิลด์จำเป็น
    if (
        !receiveChannel ||
        !documentType ||
        !docNo ||
        !subject ||
        !senderDept ||
        !senderName ||
        !senderContact ||
        (!isOfficial && (!assigneeName || !recipient)) ||
        !sendDate ||
        !receiveDate
    ) {
        alert("กรุณากรอกข้อมูลที่จำเป็น (*) ให้ครบถ้วน");
        return;
    }

    // 4. แสดงสถานะกำลังบันทึก
    isSubmitting = true;
    submitBtn.disabled = true;
    officialInput.disabled = true;
    submitBtn.setAttribute("aria-busy", "true");
    submitBtn.style.opacity = "0.7";
    submitBtn.style.cursor = "not-allowed";
    submitText.textContent = "กำลังบันทึกข้อมูลและอัปโหลดไฟล์...";

    const apiBase = getApiBaseUrl();

    try {
        const payload = {
            document_number: docNo,
            subject: subject,
            document_type: documentType,
            sender_name: senderName,
            sender_department: senderDept,
            sender_contact: senderContact,
            ...(!isOfficial ? { receiver_name: recipient } : {}),
            sent_date: sendDate,
            receive_date: receiveDate,
            deadline: deadline || null,
            remarks: remarks || null,
            receiving_channel: receiveChannel,
            ...(!isOfficial ? { assignee_name: assigneeName } : {}),
            is_official: isOfficial
        };

        const token = window.getDocuFlowAuthToken();
        const docHeaders = {
            "Content-Type": "application/json"
        };
        if (token) {
            docHeaders["Authorization"] = `Bearer ${token}`;
        }

        // 1. บันทึกเอกสารเข้าฐานข้อมูล
        let response = await window.apiFetch(`${apiBase}/documents`, {
            method: "POST",
            headers: docHeaders,
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || "ไม่สามารถลงทะเบียนเอกสารได้ (สถานะ: " + response.status + ")");
        }

        const docData = await response.json();

        // 2. ดำเนินการอัปโหลดไฟล์ไปยัง S3
        if (file) {
            submitText.textContent = "กำลังอัปโหลดไฟล์เข้าสู่ระบบจัดเก็บ...";

            const contentType = fileValidation.resolvedMime;
            const uploadUrlEndpoint = `${apiBase}/documents/${docData.id}/upload-url?fileName=${encodeURIComponent(file.name)}&contentType=${encodeURIComponent(contentType)}&fileSize=${file.size}`;

            let uploadSuccess = false;
            let s3Data = null;

            try {
                const s3Headers = {};
                if (token) s3Headers["Authorization"] = `Bearer ${token}`;
                const s3UrlRes = await window.apiFetch(uploadUrlEndpoint, {
                    headers: s3Headers
                });

                if (s3UrlRes.ok) {
                    s3Data = await s3UrlRes.json();

                    // ทดลอง PUT ไฟล์ไปยัง S3 Presigned URL โดยตรง
                    const uploadRes = await fetch(s3Data.upload_url, {
                        method: "PUT",
                        headers: {
                            "Content-Type": contentType
                        },
                        body: file
                    });

                    if (uploadRes.ok) {
                        uploadSuccess = true;
                    }
                }
            } catch (presignedErr) {
                console.warn("Presigned S3 PUT failed, falling back to direct backend upload:", presignedErr);
            }

            // หาก S3 Presigned URL ไม่สำเร็จ (เช่น browser CORS บล็อก) ให้อัปโหลดผ่าน backend upload-direct
            if (!uploadSuccess) {
                submitText.textContent = "กำลังอัปโหลดไฟล์ผ่านช่องทางสำรอง...";
                const directUploadUrl = `${apiBase}/documents/${docData.id}/upload-direct?fileName=${encodeURIComponent(file.name)}&contentType=${encodeURIComponent(contentType)}`;
                const directHeaders = {
                    "Content-Type": contentType
                };
                if (token) directHeaders["Authorization"] = `Bearer ${token}`;

                const directRes = await window.apiFetch(directUploadUrl, {
                    method: "POST",
                    headers: directHeaders,
                    body: file
                });

                if (!directRes.ok) {
                    const directErr = await directRes.json().catch(() => ({}));
                    throw new Error(directErr.error || "เกิดข้อผิดพลาดในการอัปโหลดไฟล์ไปยังระบบจัดเก็บ S3");
                }
                uploadSuccess = true;
            }

            // 3. บันทึก/ยืนยัน Metadata ไฟล์ลงฐานข้อมูล (document_files)
            if (uploadSuccess && s3Data?.file_key) {
                try {
                    const metaHeaders = { "Content-Type": "application/json" };
                    if (token) metaHeaders["Authorization"] = `Bearer ${token}`;

                    await window.apiFetch(`${apiBase}/documents/${docData.id}/file-metadata`, {
                        method: "POST",
                        headers: metaHeaders,
                        body: JSON.stringify({
                            fileName: file.name,
                            fileSize: file.size,
                            mimeType: contentType,
                            fileKey: s3Data.file_key
                        })
                    });
                } catch (metaErr) {
                    console.warn("Metadata confirmation notice:", metaErr);
                }
            }
        }

        rememberSenderSuggestion(senderSuggestionFields.department, senderDept);
        rememberSenderSuggestion(senderSuggestionFields.sender, senderName);
        alert(`✓ ลงทะเบียนเอกสารสำเร็จ!\n\nเลขอ้างอิงระบบ: ${docData.reference_no}\nประเภทเอกสาร: ${docData.document_type}\nไฟล์แนบ: ${file ? file.name : '-'}${docData.review_state === "SCREENING" ? "\n\nส่งให้ผู้รับผิดชอบเรื่องแล้ว" : ""}`);

        // Reset แบบฟอร์ม
        registerForm.reset();
        fileText.textContent = "เลือกไฟล์ หรือลากไฟล์มาวางที่นี่...";
        setDefaultReceiveDate();

    } catch (error) {
        console.error("Error saving document:", error);
        alert(`เกิดข้อผิดพลาด: ${error.message}`);
    } finally {
        isSubmitting = false;
        submitBtn.disabled = false;
        officialInput.disabled = false;
        submitBtn.removeAttribute("aria-busy");
        submitBtn.style.opacity = "1";
        submitBtn.style.cursor = "pointer";
        syncOfficialRegistrationUI();
    }
});

// กำหนดวันที่รับเอกสารเริ่มต้นเป็นวันปัจจุบันโดยอัตโนมัติ เพื่อความสะดวกของผู้ใช้งาน
function setDefaultReceiveDate() {
    const receiveDateInput = document.getElementById("receiveDate");
    if (receiveDateInput && !receiveDateInput.value) {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Bangkok",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(new Date());
        const get = type => parts.find(part => part.type === type).value;
        receiveDateInput.value = `${get("year")}-${get("month")}-${get("day")}`;
    }
}

document.addEventListener("DOMContentLoaded", setDefaultReceiveDate);

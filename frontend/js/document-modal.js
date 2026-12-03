/* =====================================================
   DOCUMENT DETAILS & PREVIEW MODAL
   DocuFlow Electronic Mailbox & Document Flow System
   (โมดูลจัดการหน้าต่าง Popup แสดงรายละเอียดและตัวอย่างเอกสาร)
===================================================== */

(function (window) {
    // Modal DOM Elements (จะถูกผูกค่าเมื่อโหลดเทมเพลต document-modal.html เข้าสู่ DOM)
    let documentModal = null;
    let modalCloseBtn = null;
    let modalDocSubject = null;
    let modalTypeBadge = null;
    let modalRefNo = null;
    let modalStatusBadge = null;

    let modalDocNumber = null;
    let modalChannel = null;
    let modalSenderDept = null;
    let modalSenderName = null;
    let modalSenderContact = null;
    let modalReceiver = null;
    let modalSendDate = null;
    let modalReceiveDate = null;
    let modalDeadline = null;
    let modalRemarks = null;
    let pinButton = null;

    // V3 Workflow & Action Elements
    let workflowStepper = null;
    let stepperCurrentTag = null;
    let modalAlertBox = null;
    let modalAlertIcon = null;
    let modalAlertTitle = null;
    let modalAlertMessage = null;
    let modalAlertCloseBtn = null;

    let actionCurrentStatusBadge = null;
    let actionRoleHint = null;
    let actionCurrentRoleDisplay = null;
    let statusNextActionWrap = null;
    let statusRemarksInput = null;
    let btnNextStatus = null;
    let btnNextStatusText = null;
    let btnNextStatusSpinner = null;

    let adminOverrideWrap = null;
    let adminStatusSelect = null;
    let btnAdminApplyStatus = null;
    let statusDisabledMessage = null;
    let statusDisabledIcon = null;
    let statusDisabledText = null;
    let statusHistoryTimeline = null;

    let previewFileIcon = null;
    let previewFileName = null;
    let previewFileTypeTag = null;
    let previewFileSize = null;
    let previewViewport = null;
    let modalDownloadBtn = null;
    let modalOpenTabBtn = null;

    let currentActiveDoc = null;
    let openRequest = 0;
    let modalLoadPromise = null;

    // ผูกตัวแปร DOM Elements กับเทมเพลต HTML
    function bindModalDOMElements() {
        documentModal = document.getElementById("documentModal");
        modalCloseBtn = document.getElementById("modalCloseBtn");
        modalDocSubject = document.getElementById("modalDocSubject");
        modalTypeBadge = document.getElementById("modalTypeBadge");
        modalRefNo = document.getElementById("modalRefNo");
        modalStatusBadge = document.getElementById("modalStatusBadge");

        modalDocNumber = document.getElementById("modalDocNumber");
        modalChannel = document.getElementById("modalChannel");
        modalSenderDept = document.getElementById("modalSenderDept");
        modalSenderName = document.getElementById("modalSenderName");
        modalSenderContact = document.getElementById("modalSenderContact");
        modalReceiver = document.getElementById("modalReceiver");
        modalSendDate = document.getElementById("modalSendDate");
        modalReceiveDate = document.getElementById("modalReceiveDate");
        modalDeadline = document.getElementById("modalDeadline");
        modalRemarks = document.getElementById("modalRemarks");

        const detailsTitle = document.querySelector("#documentModal .modal-details-card .details-section-title");
        if (detailsTitle && !document.getElementById("modalPinButton")) {
            pinButton = document.createElement("button");
            pinButton.type = "button";
            pinButton.id = "modalPinButton";
            pinButton.className = "modal-pin-button";
            pinButton.addEventListener("click", toggleDocumentPin);
            detailsTitle.appendChild(pinButton);
        } else {
            pinButton = document.getElementById("modalPinButton");
        }

        // V3 Workflow DOM Elements
        workflowStepper = document.getElementById("workflowStepper");
        stepperCurrentTag = document.getElementById("stepperCurrentTag");
        modalAlertBox = document.getElementById("modalAlertBox");
        modalAlertIcon = document.getElementById("modalAlertIcon");
        modalAlertTitle = document.getElementById("modalAlertTitle");
        modalAlertMessage = document.getElementById("modalAlertMessage");
        modalAlertCloseBtn = document.getElementById("modalAlertCloseBtn");

        actionCurrentStatusBadge = document.getElementById("actionCurrentStatusBadge");
        actionRoleHint = document.getElementById("actionRoleHint");
        actionCurrentRoleDisplay = document.getElementById("actionCurrentRoleDisplay");
        statusNextActionWrap = document.getElementById("statusNextActionWrap");
        statusRemarksInput = document.getElementById("statusRemarksInput");
        btnNextStatus = document.getElementById("btnNextStatus");
        btnNextStatusText = document.getElementById("btnNextStatusText");
        btnNextStatusSpinner = document.getElementById("btnNextStatusSpinner");

        adminOverrideWrap = document.getElementById("adminOverrideWrap");
        adminStatusSelect = document.getElementById("adminStatusSelect");
        btnAdminApplyStatus = document.getElementById("btnAdminApplyStatus");
        statusDisabledMessage = document.getElementById("statusDisabledMessage");
        statusDisabledIcon = document.getElementById("statusDisabledIcon");
        statusDisabledText = document.getElementById("statusDisabledText");
        statusHistoryTimeline = document.getElementById("statusHistoryTimeline");

        previewFileIcon = document.getElementById("previewFileIcon");
        previewFileName = document.getElementById("previewFileName");
        previewFileTypeTag = document.getElementById("previewFileTypeTag");
        previewFileSize = document.getElementById("previewFileSize");
        previewViewport = document.getElementById("previewViewport");
        modalDownloadBtn = document.getElementById("modalDownloadBtn");
        modalOpenTabBtn = document.getElementById("modalOpenTabBtn");

        if (documentModal && !documentModal.dataset.eventsBound) {
            documentModal.dataset.eventsBound = "true";

            if (modalCloseBtn) {
                modalCloseBtn.addEventListener("click", () => {
                    documentModal.close();
                });
            }

            if (modalAlertCloseBtn) {
                modalAlertCloseBtn.addEventListener("click", () => {
                    hideAlert();
                });
            }

            // ปุ่มเปลี่ยนสถานะขั้นตอนถัดไป (Task 4)
            if (btnNextStatus) {
                btnNextStatus.addEventListener("click", () => {
                    const targetStatus = btnNextStatus.dataset.targetStatus;
                    const remarks = statusRemarksInput ? statusRemarksInput.value.trim() : "";
                    if (targetStatus) {
                        changeDocumentStatus(targetStatus, remarks);
                    }
                });
            }

            // ปุ่ม ปรับสถานะ
            if (btnAdminApplyStatus) {
                btnAdminApplyStatus.addEventListener("click", () => {
                    const targetStatus = adminStatusSelect ? adminStatusSelect.value : "";
                    const currentStatus = currentActiveDoc ? (currentActiveDoc.rawStatus || currentActiveDoc.status) : "";
                    const auth = getCurrentAuth();
                    const details = V3_STATUS_DETAILS[currentStatus] || {};

                    // สำหรับ Staff และ Document Officer: บังคับให้เลื่อนสถานะไปข้างหน้าได้ทีละขั้นตอนเท่านั้น
                    if (!auth.isAdmin) {
                        if (!details.nextStatus || targetStatus !== details.nextStatus) {
                            const nextLabel = details.nextStatus ? (V3_STATUS_DETAILS[details.nextStatus]?.label || details.nextStatus) : "ไม่มีขั้นตอนถัดไป";
                            showAlert(`สำหรับบทบาทของคุณ สามารถเลื่อนสถานะไปข้างหน้าได้ทีละขั้นตอนเท่านั้น (ขั้นตอนถัดไปคือ: ${nextLabel})`, "warning", "แจ้งเตือน");
                            return;
                        }
                    }

                    if (targetStatus && targetStatus === currentStatus) {
                        showAlert(`เอกสารนี้อยู่ในสถานะ "${details.label || currentStatus}" อยู่แล้ว กรุณาเลือกสถานะใหม่ที่ต้องการเปลี่ยน`, "warning", "แจ้งเตือน");
                        return;
                    }
                    const remarks = statusRemarksInput ? statusRemarksInput.value.trim() : "";
                    if (targetStatus) {
                        changeDocumentStatus(targetStatus, remarks);
                    }
                });
            }

            // ปิดเมื่อคลิกที่ Backdrop
            documentModal.addEventListener("click", (e) => {
                const rect = documentModal.getBoundingClientRect();
                const isInDialog = (
                    rect.top <= e.clientY &&
                    e.clientY <= rect.top + rect.height &&
                    rect.left <= e.clientX &&
                    e.clientX <= rect.left + rect.width
                );
                if (!isInDialog) {
                    documentModal.close();
                }
            });

            documentModal.addEventListener("close", () => {
                if (previewViewport) previewViewport.innerHTML = "";
                hideAlert();
                currentActiveDoc = null;
                openRequest++;
                document.getElementById("documentShareLinks")?.replaceChildren();
            });
        }
    }

    // โหลดไฟล์ HTML เทมเพลตของ Modal (document-modal.html)
    async function ensureModalLoaded() {
        if (documentModal) return true;
        if (modalLoadPromise) return modalLoadPromise;

        modalLoadPromise = (async () => {
            // 1. ตรวจสอบว่ามี element ในหน้าอยู่แล้วหรือไม่
            if (document.getElementById("documentModal")) {
                bindModalDOMElements();
                return true;
            }

            // 2. ลองดึงข้อมูลจากไฟล์ document-modal.html
            try {
                const res = await fetch("document-modal.html");
                if (res.ok) {
                    const html = await res.text();
                    const container = document.getElementById("documentModalContainer") || document.body;
                    if (container.id === "documentModalContainer") {
                        container.innerHTML = html;
                    } else {
                        const div = document.createElement("div");
                        div.id = "documentModalContainer";
                        div.innerHTML = html;
                        document.body.appendChild(div);
                    }
                    bindModalDOMElements();
                    return true;
                }
            } catch (err) {
                console.warn("Notice: Fetching document-modal.html notice:", err);
            }

            // 3. Fallback: กรณีเรียกไฟล์ผ่าน file:// หรือ offline
            injectFallbackModalHTML();
            bindModalDOMElements();
            return true;
        })();

        return modalLoadPromise;
    }

    function injectFallbackModalHTML() {
        if (document.getElementById("documentModal")) return;
        const container = document.getElementById("documentModalContainer") || document.body;
        const temp = document.createElement("div");
        temp.innerHTML = `
        <dialog id="documentModal" class="document-modal" aria-labelledby="modalDocSubject">
            <div class="modal-card">
                <header class="modal-header">
                    <div class="modal-header-text">
                        <div class="modal-top-meta">
                            <span class="modal-type-badge" id="modalTypeBadge">ประเภทเอกสาร</span>
                            <span class="modal-ref-no" id="modalRefNo">DOC-XXXXXXXX</span>
                            <span class="status-badge" id="modalStatusBadge">สถานะ</span>
                        </div>
                        <h2 id="modalDocSubject" class="modal-title">ชื่อเรื่องเอกสาร</h2>
                    </div>
                    <button type="button" class="modal-close-btn" id="modalCloseBtn" aria-label="ปิดหน้าต่าง">✕</button>
                </header>

                <!-- แถบแสดงสถานะตาม Workflow V3 -->
                <section class="workflow-stepper-wrap" aria-label="ขั้นตอนการดำเนินงานตาม Workflow">
                    <div class="stepper-header">
                        <span class="stepper-title">ขั้นตอนการดำเนินงานตาม Workflow (V3)</span>
                        <span class="workflow-current-tag" id="stepperCurrentTag">สถานะ: ได้รับเอกสารแล้ว</span>
                    </div>
                    <div class="workflow-steps" id="workflowStepper">
                        <div class="workflow-step active" data-step="Received">
                            <div class="step-circle"><span class="step-icon">📥</span></div>
                            <div class="step-labels"><strong>ได้รับเอกสารแล้ว</strong><small>Received</small></div>
                        </div>
                        <div class="step-connector"></div>
                        <div class="workflow-step" data-step="Assigned">
                            <div class="step-circle"><span class="step-icon">👤</span></div>
                            <div class="step-labels"><strong>มอบหมายแล้ว</strong><small>Assigned</small></div>
                        </div>
                        <div class="step-connector"></div>
                        <div class="workflow-step" data-step="Processing">
                            <div class="step-circle"><span class="step-icon">⚙️</span></div>
                            <div class="step-labels"><strong>กำลังดำเนินการ</strong><small>Processing</small></div>
                        </div>
                        <div class="step-connector"></div>
                        <div class="workflow-step" data-step="Completed">
                            <div class="step-circle"><span class="step-icon">✅</span></div>
                            <div class="step-labels"><strong>ดำเนินการเสร็จสิ้น</strong><small>Completed</small></div>
                        </div>
                    </div>
                </section>

                <!-- กล่องแจ้งเตือน (Task 8) -->
                <div id="modalAlertBox" class="modal-alert-box" hidden role="alert">
                    <span class="alert-icon" id="modalAlertIcon">⚠️</span>
                    <div class="alert-content">
                        <strong id="modalAlertTitle">แจ้งเตือน</strong>
                        <p id="modalAlertMessage">ข้อความแจ้งเตือน</p>
                    </div>
                    <button type="button" class="alert-close-btn" id="modalAlertCloseBtn" aria-label="ปิดการแจ้งเตือน">✕</button>
                </div>

                <div class="modal-body">
                    <div class="modal-left-col">
                        <!-- ส่วนจัดการสถานะ Workflow -->
                        <section class="modal-workflow-card">
                            <div class="details-section-title"><span aria-hidden="true">🔄</span> จัดการสถานะเอกสาร</div>
                            <div class="workflow-action-body">
                                <div class="current-status-display">
                                    <div class="status-summary-line">
                                        <span class="status-indicator-label">สถานะปัจจุบัน:</span>
                                        <span class="status-badge" id="actionCurrentStatusBadge">ได้รับเอกสารแล้ว</span>
                                    </div>
                                    <span class="role-permission-hint" id="actionRoleHint">ผู้ดำเนินการ: <strong id="actionCurrentRoleDisplay">เจ้าหน้าที่ (Staff)</strong></span>
                                </div>
                                <div class="status-change-controls" id="statusChangeControls">
                                    <div class="status-next-action" id="statusNextActionWrap">
                                        <label for="statusRemarksInput" class="status-input-label">บันทึกหมายเหตุการเปลี่ยนสถานะ (ทางเลือก):</label>
                                        <input type="text" id="statusRemarksInput" class="status-remarks-input" placeholder="ระบุเหตุผลหรือบันทึกช่วยจำ...">
                                        <div class="action-buttons-group">
                                            <button type="button" class="btn-workflow-primary" id="btnNextStatus">
                                                <span class="btn-spinner" id="btnNextStatusSpinner" hidden></span>
                                                <span id="btnNextStatusText">➡️ เลื่อนสถานะเป็นขั้นตอนถัดไป</span>
                                            </button>
                                            <div class="admin-override-wrap" id="adminOverrideWrap" hidden>
                                                <label class="admin-select-label">เลือกสถานะที่ต้องการเปลี่ยน:</label>
                                                <div class="admin-select-row">
                                                    <select id="adminStatusSelect" class="admin-status-dropdown">
                                                        <option value="Received">Received (ได้รับเอกสารแล้ว)</option>
                                                        <option value="Assigned">Assigned (มอบหมายแล้ว)</option>
                                                        <option value="Processing">Processing (กำลังดำเนินการ)</option>
                                                        <option value="Completed">Completed (ดำเนินการเสร็จสิ้น)</option>
                                                    </select>
                                                    <button type="button" class="btn-admin-apply" id="btnAdminApplyStatus">ปรับสถานะ</button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="status-disabled-message" id="statusDisabledMessage" hidden>
                                        <span class="disabled-icon" id="statusDisabledIcon">🔒</span>
                                        <span id="statusDisabledText">คุณไม่มีสิทธิ์ในการเปลี่ยนสถานะเอกสารนี้</span>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <!-- รายละเอียดเอกสาร -->
                        <section class="modal-details-card">
                            <div class="details-section-title"><span aria-hidden="true">📋</span> รายละเอียดเอกสาร</div>
                            <div class="modal-meta-grid">
                                <div class="meta-item"><span class="meta-label">เลขที่หนังสือ</span><span class="meta-value" id="modalDocNumber">-</span></div>
                                <div class="meta-item"><span class="meta-label">ช่องทางรับเอกสาร</span><span class="meta-value" id="modalChannel">-</span></div>
                                <div class="meta-item"><span class="meta-label">หน่วยงานผู้ส่ง</span><span class="meta-value" id="modalSenderDept">-</span></div>
                                <div class="meta-item"><span class="meta-label">ชื่อผู้ส่ง</span><span class="meta-value" id="modalSenderName">-</span></div>
                                <div class="meta-item"><span class="meta-label">ช่องทางติดต่อผู้ส่ง</span><span class="meta-value" id="modalSenderContact">-</span></div>
                                <div class="meta-item"><span class="meta-label">ผู้รับ</span><span class="meta-value" id="modalReceiver">-</span></div>
                                <div class="meta-item"><span class="meta-label">วันที่ส่ง (วันที่ระบุในหนังสือ)</span><span class="meta-value" id="modalSendDate">-</span></div>
                                <div class="meta-item"><span class="meta-label">วันที่รับ (วันที่หน่วยงานลงรับเอกสาร)</span><span class="meta-value" id="modalReceiveDate">-</span></div>
                                <div class="meta-item">
                                    <span class="meta-label">วันครบกำหนด (Deadline)</span>
                                    <div class="deadline-row">
                                        <span class="meta-value" id="modalDeadline">-</span>
                                        <button
                                            type="button"
                                            id="editDeadlineButton"
                                            class="edit-deadline-button"
                                            aria-label="แก้ไข Deadline"
                                            title="แก้ไข Deadline"
                                            hidden
                                        >
                                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                                <path d="M3 17.25V21h3.75L17.8 9.95l-3.75-3.75L3 17.25zm17.7-10.04a1 1 0 0 0 0-1.42l-2.49-2.49a1 1 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.99-1.67z"/>
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                                <div class="meta-item full-width" id="modalRemarksWrap"><span class="meta-label">หมายเหตุ</span><p class="meta-value remarks-box" id="modalRemarks">-</p></div>
                            </div>
                        </section>

                        <!-- ผู้รับผิดชอบเอกสาร -->
                        <section class="modal-details-card" id="assignSection">
                            <div class="details-section-title"><span aria-hidden="true">👤</span> ผู้รับผิดชอบเอกสาร</div>
                            <div class="meta-item"><span class="meta-label">ผู้รับผิดชอบปัจจุบัน</span><span class="meta-value" id="assignCurrent">-</span></div>
                        </section>

                        <!-- ประวัติการเปลี่ยนสถานะ (Task 6 & 7) -->
                        <section class="modal-history-card">
                            <div class="details-section-title"><span aria-hidden="true">⏱️</span> ประวัติการเปลี่ยนสถานะ (Workflow Audit Trail)</div>
                            <div class="history-timeline" id="statusHistoryTimeline"><div class="history-loading">กำลังโหลดประวัติการเปลี่ยนสถานะ...</div></div>
                        </section>
                        <div id="forwardSectionContainer"></div>
                    </div>

                    <!-- คอลัมน์ขวา: Preview & Download -->
                    <div class="modal-right-col">
                        <section class="modal-preview-card">
                            <div class="preview-header">
                                <div class="preview-file-summary">
                                    <div class="file-icon-box" id="previewFileIconBox"><span id="previewFileIcon">📄</span></div>
                                    <div class="preview-file-titles"><h3 id="previewFileName">ชื่อไฟล์เอกสาร</h3><div class="preview-file-sub"><span id="previewFileTypeTag" class="file-type-pill">PDF</span><span id="previewFileSize">-</span></div></div>
                                </div>
                                <div class="preview-actions">
                                    <button type="button" class="btn-preview-secondary" id="modalOpenTabBtn" title="เปิดดูเอกสารแบบเต็มหน้าต่างในแท็บใหม่" hidden><span>↗</span> เปิดแท็บใหม่</button>
                                    <button type="button" class="btn-download-primary" id="modalDownloadBtn"><span>↓</span> ดาวน์โหลดไฟล์</button>
                                </div>
                            </div>
                            <div class="preview-viewport" id="previewViewport"><div class="preview-loader" id="previewLoader"><div class="spinner"></div><p>กำลังเตรียมการแสดงตัวอย่างเอกสาร...</p></div></div>
                        </section>
                    </div>
                </div>
            </div>
        </dialog>`;
        if (container.id === "documentModalContainer") {
            container.appendChild(temp.firstElementChild);
        } else {
            container.appendChild(temp);
        }
    }

    // Helper หา API Base URL
    function getApiBaseUrl() {
        if (typeof window.resolveApiBaseUrl === "function") {
            return window.resolveApiBaseUrl();
        }
        const base = window.API_BASE_URL || "";
        return base.endsWith("/api") ? base : `${base}/api`;
    }

    function updatePinButton(doc) {
        if (!pinButton) return;
        const pinned = doc?.is_pinned === true || doc?.is_pinned === 1 || doc?.is_pinned === "1";
        pinButton.hidden = doc?.permissions?.pin !== true;
        pinButton.disabled = false;
        pinButton.textContent = pinned ? "★ ปักดาวแล้ว" : "☆ ปักดาว";
        pinButton.setAttribute("aria-pressed", String(pinned));
        pinButton.title = pinned ? "เลิกปักดาวเอกสารนี้" : "ปักดาวเอกสารนี้";
    }

    async function toggleDocumentPin() {
        const doc = currentActiveDoc;
        if (!doc || doc.permissions?.pin !== true || !pinButton) return;
        const pinned = doc.is_pinned === true || doc.is_pinned === 1 || doc.is_pinned === "1";
        pinButton.disabled = true;
        try {
            const response = await window.apiFetch(
                `${getApiBaseUrl()}/documents/${encodeURIComponent(doc.id)}/pin`,
                { method: pinned ? "DELETE" : "PUT" }
            );
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                const message = body.code === "FORBIDDEN" ? "คุณไม่มีสิทธิ์ปักดาวเอกสารนี้" : (body.error || "บันทึกการปักดาวไม่สำเร็จ");
                showAlert(message, "error", "ปักดาวไม่สำเร็จ");
                pinButton.disabled = false;
                return;
            }
            doc.is_pinned = body.is_pinned === true;
            updatePinButton(doc);
            if (window.fetchDocuments) await window.fetchDocuments();
            showAlert(doc.is_pinned ? "เพิ่มเอกสารไว้ในรายการปักดาวแล้ว" : "นำเอกสารออกจากรายการปักดาวแล้ว", "success", "บันทึกสำเร็จ");
        } catch (error) {
            pinButton.disabled = false;
            showAlert(error.message || "เชื่อมต่อเพื่อบันทึกการปักดาวไม่ได้", "error", "ปักดาวไม่สำเร็จ");
        }
    }

    // Helper ดึงสิทธิ์ปัจจุบัน
    function getCurrentAuth(doc = currentActiveDoc) {
        const role = (doc?.viewer_role || localStorage.getItem("docuflow_role") || "").toLowerCase().trim();
        const user = localStorage.getItem("docuflow_user") || "";
        const internalRoles = [
            "admin",
            "document_officer",
            "faculty_staff",
            "responsible_person",
            "executive",
            "branch_head"
        ];
        const hasPermission = internalRoles.includes(role);
        return {
            role,
            user,
            hasPermission,
            isAdmin: role === "admin",
            isOfficer: role === "document_officer",
            isStaff: role === "faculty_staff",
            isExecutive: role === "executive"
        };
    }

    async function editDocumentDeadline(doc, modalDeadline) {
        if (doc !== currentActiveDoc || doc.permissions?.deadline !== true) return;

        const currentDeadline = doc.raw?.deadline || doc.deadline || "";
        const newDeadline = window.prompt(
            "กรอกวันครบกำหนดรูปแบบ YYYY-MM-DD",
            String(currentDeadline).slice(0, 10)
        );

        if (newDeadline === null) return; // กดยกเลิก

        const value = newDeadline.trim();

        if (!value) {
            window.alert("กรุณากรอกวันครบกำหนด");
            return;
        }

        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            window.alert("กรุณากรอกวันที่รูปแบบ YYYY-MM-DD");
            return;
        }

        try {
            const response = await window.apiFetch(
                `${getApiBaseUrl()}/documents/${encodeURIComponent(doc.id)}/deadline`,
                {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ deadline: value })
                }
            );

            const result = await response.json();

            if (!response.ok) {
                if ((response.status === 401 || response.status === 403) && currentActiveDoc === doc) disableWorkflowActions();
                throw new Error(result.error || "บันทึก Deadline ไม่สำเร็จ");
            }

            doc.deadline = result.deadline;
            if (doc.raw) doc.raw.deadline = result.deadline;
            doc.deadlineDate = result.deadline;

            modalDeadline.textContent = formatDisplayDate(result.deadline);

            const overdue =
                typeof window.isOverdue === "function" &&
                window.isOverdue(doc);

            modalDeadline.classList.toggle("deadline-overdue", Boolean(overdue));
            if (overdue) modalDeadline.textContent += " • เกินกำหนด";

            window.alert("บันทึก Deadline แล้ว");
        } catch (error) {
            console.error("Update deadline error:", error);
            window.alert(error.message || "บันทึก Deadline ไม่สำเร็จ");
        }
    }

    // Helper ป้องกัน XSS
    function escapeHtml(value) {
        // ใช้ฟังก์ชันกลางจาก cognito-config.js (มี fallback เผื่อโหลดไม่ทัน)
        if (typeof window.escapeHtmlSafe === "function") {
            return window.escapeHtmlSafe(value);
        }
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // Helper แปลงขนาดไฟล์
    function formatBytes(bytes) {
        if (!bytes || isNaN(bytes)) return "";
        const b = Number(bytes);
        if (b === 0) return "0 Bytes";
        const k = 1024;
        const sizes = ["Bytes", "KB", "MB", "GB"];
        const i = Math.floor(Math.log(b) / Math.log(k));
        return parseFloat((b / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
    }

    // Helper จัดรูปแบบวันที่สำหรับแสดงผลอย่างปลอดภัย ป้องกัน Invalid Date
    function formatDisplayDate(val) {
        if (!val || val === "-" || val === "null" || val === "undefined") return "-";
        if (typeof val === "string") {
            const trimmed = val.trim();
            if (trimmed === "-" || trimmed.toLowerCase() === "invalid date") return "-";
            if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(trimmed)) {
                return trimmed;
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
                const [y, m, d] = trimmed.split("-").map(Number);
                return new Date(y, m - 1, d).toLocaleDateString("th-TH");
            }
        }
        const d = new Date(val);
        if (isNaN(d.getTime())) return "-";
        return d.toLocaleDateString("th-TH");
    }

    /* =====================================================
       [V3] WORKFLOW STATUS CONSTANTS & UI HELPERS
    ===================================================== */
    const V3_STATUS_DETAILS = {
        Received: {
            step: 1,
            label: "ได้รับเอกสารแล้ว",
            nextStatus: "Assigned",
            nextActionText: "➡️ เปลี่ยนสถานะเป็น 'มอบหมายแล้ว' (ขั้นตอนถัดไป)",
            color: "teal",
            badgeClass: "status-received"
        },
        Assigned: {
            step: 2,
            label: "มอบหมายแล้ว",
            nextStatus: "Processing",
            nextActionText: "➡️ เปลี่ยนสถานะเป็น 'กำลังดำเนินการ' (ขั้นตอนถัดไป)",
            color: "orange",
            badgeClass: "status-assigned"
        },
        Processing: {
            step: 3,
            label: "กำลังดำเนินการ",
            nextStatus: "Completed",
            nextActionText: "✅ เปลี่ยนสถานะเป็น 'ดำเนินการเสร็จสิ้น' (ขั้นตอนถัดไป)",
            color: "blue",
            badgeClass: "status-processing"
        },
        Completed: {
            step: 4,
            label: "ดำเนินการเสร็จสิ้นแล้ว",
            nextStatus: null,
            nextActionText: "ดำเนินการเสร็จสิ้นสมบูรณ์แล้ว",
            color: "green",
            badgeClass: "status-completed"
        }
    };

    // Alert notification helper (Task 8: แสดงข้อความแจ้งเตือนเมื่อไม่สามารถเปลี่ยนสถานะเอกสารได้)
    function showAlert(message, type = "error", title = "") {
        if (!modalAlertBox) return;
        modalAlertBox.hidden = false;
        modalAlertBox.className = `modal-alert-box alert-${type}`;
        if (modalAlertIcon) {
            modalAlertIcon.textContent = type === "success" ? "✅" : (type === "warning" ? "⚠️" : "⛔");
        }
        if (modalAlertTitle) {
            modalAlertTitle.textContent = title || (type === "success" ? "สำเร็จ" : "ข้อผิดพลาด");
        }
        if (modalAlertMessage) {
            modalAlertMessage.textContent = message;
        }
        if (documentModal) {
            documentModal.scrollTop = 0;
        }
    }

    function hideAlert() {
        if (modalAlertBox) {
            modalAlertBox.hidden = true;
        }
    }

    // Render Workflow Stepper, Current Status Badges, and Action Controls
    function renderWorkflowUI(status, auth) {
        const rawStatus = status || "Received";
        const details = V3_STATUS_DETAILS[rawStatus] || V3_STATUS_DETAILS["Received"];

        // 1. Update Header & Action Badges (Task 7)
        if (modalStatusBadge) {
            modalStatusBadge.textContent = details.label;
            modalStatusBadge.className = `status-badge ${details.badgeClass}`;
        }
        if (actionCurrentStatusBadge) {
            actionCurrentStatusBadge.textContent = details.label;
            actionCurrentStatusBadge.className = `status-badge ${details.badgeClass}`;
        }
        if (stepperCurrentTag) {
            stepperCurrentTag.textContent = `สถานะ: ${details.label}`;
        }

        // 2. Update Current Role Display (Task 3)
        if (actionCurrentRoleDisplay) {
            const roleLabels = {
                admin: "ผู้ดูแลระบบ",
                document_officer: "เจ้าหน้าที่รับเอกสาร",
                faculty_staff: "อาจารย์ / บุคลากร (Staff)",
                executive: "ผู้บริหาร",
                branch_head: "หัวหน้าสาขา",
                responsible_person: "ผู้รับผิดชอบเรื่อง"
            };
            const roleLabel = roleLabels[auth.role] || auth.role || "ไม่ระบุบทบาท";
            if (auth.hasPermission) {
                actionCurrentRoleDisplay.textContent = `${roleLabel} (${auth.user || "-"})`;
            } else {
                actionCurrentRoleDisplay.textContent = "ไม่มีสิทธิ์ดำเนินการ";
            }
        }

        // 3. Update Stepper Circles & Connectors (Task 7)
        if (workflowStepper) {
            const stepItems = workflowStepper.querySelectorAll(".workflow-step");
            const connectors = workflowStepper.querySelectorAll(".step-connector");
            const currentStepNum = details.step;

            stepItems.forEach(item => {
                const stepName = item.dataset.step;
                const itemStepNum = V3_STATUS_DETAILS[stepName] ? V3_STATUS_DETAILS[stepName].step : 1;

                item.classList.remove("active", "completed", "pending");
                if (itemStepNum < currentStepNum) {
                    item.classList.add("completed");
                } else if (itemStepNum === currentStepNum) {
                    item.classList.add("active");
                } else {
                    item.classList.add("pending");
                }
            });

            connectors.forEach((conn, idx) => {
                conn.classList.toggle("completed", idx + 1 < currentStepNum);
            });
        }

        // 4. Update Status Change Controls based on Role & Workflow (Task 3, 5, 8 & 9)
        hideAlert();
        if (statusRemarksInput) statusRemarksInput.value = "";
        if (btnNextStatusSpinner) btnNextStatusSpinner.hidden = true;

        const noRole = !auth.hasPermission;
        const isExecutive = auth.isExecutive;
        const canChangeStatus = currentActiveDoc?.permissions?.status === true;
        const isAdmin = auth.isAdmin;

        if (noRole) {
            // ไม่มี Role ที่ระบบรู้จัก (เช่น session หมดอายุ) เปลี่ยนสถานะไม่ได้
            if (statusNextActionWrap) statusNextActionWrap.hidden = true;
            if (statusDisabledMessage) {
                statusDisabledMessage.hidden = false;
                if (statusDisabledIcon) statusDisabledIcon.textContent = "🔒";
                if (statusDisabledText) statusDisabledText.textContent = "ไม่พบสิทธิ์ของบัญชีนี้ กรุณาเข้าสู่ระบบใหม่";
            }
        } else if (isExecutive || !canChangeStatus) {
            if (statusNextActionWrap) statusNextActionWrap.hidden = true;
            if (adminOverrideWrap) adminOverrideWrap.hidden = true;
            if (statusDisabledMessage) statusDisabledMessage.hidden = false;
            if (statusDisabledIcon) statusDisabledIcon.textContent = "🔒";
            if (statusDisabledText) {
                statusDisabledText.textContent = currentActiveDoc?.permissions?.assign || currentActiveDoc?.permissions?.forward
                    ? "ไม่สามารถเปลี่ยนสถานะเอกสารนี้ได้"
                    : "อ่านอย่างเดียว (Read-only)";
            }
        } else {
            // Staff, Officer, Admin can proceed with workflow
            if (statusNextActionWrap) statusNextActionWrap.hidden = false;
            if (statusDisabledMessage) statusDisabledMessage.hidden = true;

            if (btnNextStatus) {
                if (details.nextStatus) {
                    btnNextStatus.hidden = false;
                    btnNextStatus.disabled = false;
                    if (btnNextStatusText) btnNextStatusText.textContent = details.nextActionText;
                    btnNextStatus.dataset.targetStatus = details.nextStatus;
                } else {
                    btnNextStatus.hidden = true;
                    btnNextStatus.disabled = true;
                    if (btnNextStatusText) btnNextStatusText.textContent = "";
                    btnNextStatus.dataset.targetStatus = "";
                }
            }

            // เมนูเลือกสถานะ: แสดงเฉพาะ Admin เท่านั้น (สำหรับ Staff และ Document Officer ให้ใช้ปุ่มเลื่อนสถานะไปข้างหน้า btnNextStatus เท่านั้น)
            if (adminOverrideWrap) {
                adminOverrideWrap.hidden = !isAdmin;
                if (isAdmin && adminStatusSelect) {
                    Array.from(adminStatusSelect.options).forEach(option => {
                        option.disabled = false;
                    });
                    adminStatusSelect.value = rawStatus;
                }
            }
        }
    }

    // Change Document Status via API (Task 4, 5, 6, 8, 9)
    async function changeDocumentStatus(targetStatus, remarks) {
        if (!currentActiveDoc) return;
        const auth = getCurrentAuth();
        const doc = currentActiveDoc;
        const docId = doc.id;
        const apiBase = getApiBaseUrl();

        // Check permission client-side
        if (currentActiveDoc.permissions?.status !== true) {
            showAlert("คุณไม่มีสิทธิ์ในการเปลี่ยนสถานะเอกสาร", "error", "ไม่อนุญาต (Permission Denied)");
            return;
        }

        if (btnNextStatus) btnNextStatus.disabled = true;
        if (btnNextStatusSpinner) btnNextStatusSpinner.hidden = false;
        if (btnAdminApplyStatus) btnAdminApplyStatus.disabled = true;

        const token = window.getDocuFlowAuthToken();
        const reqHeaders = { "Content-Type": "application/json" };
        if (token) {
            reqHeaders["Authorization"] = `Bearer ${token}`;
        }

        try {
            let response = await window.apiFetch(`${apiBase}/documents/${docId}/status`, {
                method: "PUT",
                headers: reqHeaders,
                body: JSON.stringify({
                    status: targetStatus,
                    remarks: remarks || "",
                    changed_by: auth.user
                })
            });

            const result = await response.json().catch(() => ({}));
            if (currentActiveDoc !== doc) return;

            if (!response.ok) {
                if (response.status === 401 || response.status === 403) disableWorkflowActions();
                // Task 8: แสดงข้อความแจ้งเตือนเมื่อไม่สามารถเปลี่ยนสถานะเอกสารได้
                const errorMsg = result.error || "เกิดข้อผิดพลาดในการเปลี่ยนสถานะเอกสาร";
                showAlert(errorMsg, "error", "ไม่สามารถเปลี่ยนสถานะเอกสารได้");
                return;
            }

            if (String(currentActiveDoc?.id) === String(docId)) {
                await openDocumentModal(docId);
                showAlert(result.message || "เปลี่ยนสถานะสำเร็จ", "success", "บันทึกสำเร็จ");
            }

            // Notify dashboard to re-fetch and update table / badges (Task 7)
            window.dispatchEvent(new CustomEvent("docuflow:statusChanged", {
                detail: { id: docId, status: targetStatus }
            }));

        } catch (err) {
            console.error("Change status error:", err);
            showAlert(`เกิดข้อผิดพลาดในการเชื่อมต่อ: ${err.message}`, "error", "การเชื่อมต่อล้มเหลว");
        } finally {
            if (btnNextStatus && btnNextStatus.dataset.targetStatus) {
                btnNextStatus.disabled = false;
            }
            if (btnNextStatusSpinner) btnNextStatusSpinner.hidden = true;
            if (btnAdminApplyStatus) btnAdminApplyStatus.disabled = false;
        }
    }

    function formatPersonName(raw) {
        let str = String(raw || "").trim();
        if (!str || str === "-" || str.toLowerCase() === "system") {
            return str === "-" ? "-" : "ระบบ";
        }

        // 1. ถ้าแคชรายชื่อผู้ใช้มีข้อมูล (window.docuflowUsersList หรือ window.docuflowAssignees)
        // ลองเทียบกับ ID, Username, Email หรือ Full Name
        const users = window.docuflowUsersList || window.docuflowAssignees || [];
        if (Array.isArray(users) && users.length > 0) {
            const found = users.find((u) =>
                String(u.id) === str ||
                (u.username && u.username.toLowerCase() === str.toLowerCase()) ||
                (u.email && u.email.toLowerCase() === str.toLowerCase()) ||
                (u.full_name && u.full_name.toLowerCase() === str.toLowerCase())
            );
            if (found && found.full_name && !found.full_name.includes("@")) {
                return found.full_name;
            }
        }

        // 2. ถ้าเป็นชื่อจริงภาษาไทย หรือชื่อที่มีช่องว่างและไม่มี @ ให้คืนค่าได้เลย
        if (/[ก-๙]/.test(str) || (!str.includes("@") && str.includes(" "))) {
            return str;
        }

        // 3. ถ้าไม่มี @ ให้คืนค่าได้เลย
        if (!str.includes("@")) {
            return str;
        }

        // 4. กรณีเป็นอีเมล เช่น achiraya.kha@dome.tu.ac.th ให้แปลงเป็นชื่อที่อ่านง่ายแทน
        const usernamePart = str.split("@")[0]; // "achiraya.kha"
        const segments = usernamePart.split(/[._-]/).filter(Boolean);
        if (segments.length > 0) {
            return segments.map((s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()).join(" ");
        }
        return usernamePart;
    }

    // Load and render document status change history & Audit Trail (Task 6, 7 & 8)
    async function loadStatusHistory(docId) {
        if (!statusHistoryTimeline) return;
        statusHistoryTimeline.innerHTML = `<div class="history-loading">กำลังโหลดประวัติการดำเนินการ (Audit Trail)...</div>`;

        const apiBase = getApiBaseUrl();
        const activeDoc = currentActiveDoc;

        try {
            // โหลดแคชรายชื่อผู้ใช้เตรียมไว้สำหรับแปลง Email เป็นชื่อจริง
            if (!window.docuflowUsersList || !window.docuflowUsersList.length) {
                try {
                    const uRes = await window.apiFetch(`${apiBase}/forward-recipients`);
                    if (uRes.ok) {
                        const uData = await uRes.json();
                        if (uData.data) window.docuflowUsersList = uData.data;
                    }
                } catch (_) { }
            }

            // ลองดึงจาก Audit Trail API ส่วนกลางก่อน (Task 8)
            let res = await window.apiFetch(`${apiBase}/documents/${docId}/audit-trail`);

            // Fallback ไปที่ status-history หาก audit-trail ไม่พร้อม
            if (res.status === 404 || res.status === 501) {
                res = await window.apiFetch(`${apiBase}/documents/${docId}/status-history`);
            }

            if (currentActiveDoc !== activeDoc) return;
            if (!res.ok) {
                if (res.status === 401 || res.status === 403) disableWorkflowActions();
                statusHistoryTimeline.innerHTML = `<div class="history-error">ไม่สามารถดึงข้อมูลประวัติการดำเนินการได้ (${res.status})</div>`;
                return;
            }

            const data = await res.json();
            if (currentActiveDoc !== activeDoc) return;
            const logs = data.history || [];

            if (!logs.length) {
                statusHistoryTimeline.innerHTML = `
                    <div class="history-empty">
                        <span style="font-size: 20px;">📜</span>
                        <p>เอกสารนี้ยังไม่มีประวัติการดำเนินการ</p>
                    </div>
                `;
                return;
            }

            const roleLabels = {
                admin: "ผู้ดูแลระบบ",
                document_officer: "เจ้าหน้าที่รับเอกสาร",
                faculty_staff: "อาจารย์ / บุคลากร",
                executive: "ผู้บริหาร",
                branch_head: "หัวหน้าสาขา",
                responsible_person: "ผู้รับผิดชอบเรื่อง"
            };

            statusHistoryTimeline.innerHTML = logs.map((log) => {
                const timeStr = (log.timestamp || log.changed_at)
                    ? new Date(log.timestamp || log.changed_at).toLocaleString("th-TH")
                    : "-";
                const actorName = formatPersonName(log.actor_name || log.actor_username || log.changed_by || log.actor_user_id);
                const roleDisplay = (log.actor_role && roleLabels[String(log.actor_role).toLowerCase()]) || log.actor_role || "";
                const eventType = log.event_type || (log.old_status && log.new_status ? "STATUS_CHANGE" : "EVENT");
                const details = log.details || {};
                const remarks = details.remarks || log.remarks || "";

                // จัดรูปแบบ Header ตามประเภท Event
                let headerHtml = "";
                if (eventType === "STATUS_CHANGE" || (log.old_status && log.new_status)) {
                    const oldStatus = log.before_state?.status || log.old_status;
                    const newStatus = log.after_state?.status || log.new_status;
                    const oldLabel = V3_STATUS_DETAILS[oldStatus] ? V3_STATUS_DETAILS[oldStatus].label : oldStatus;
                    const newLabel = V3_STATUS_DETAILS[newStatus] ? V3_STATUS_DETAILS[newStatus].label : newStatus;
                    const badgeClass = V3_STATUS_DETAILS[newStatus] ? V3_STATUS_DETAILS[newStatus].badgeClass : "status-received";

                    headerHtml = `
                        <span class="history-step-change">
                            <span class="old-status">${escapeHtml(oldLabel)}</span>
                            <span class="arrow">➔</span>
                            <span class="status-badge ${badgeClass} inline">${escapeHtml(newLabel)}</span>
                        </span>
                    `;
                } else if (eventType === "ASSIGN" || eventType === "REASSIGN") {
                    const assignee = details.assigned_to_name || details.assignee_name || details.new_assignee_id || "ผู้รับมอบหมาย";
                    const actionLabel = eventType === "REASSIGN" ? "มอบหมายเอกสารใหม่" : "มอบหมายเอกสาร";
                    headerHtml = `
                        <span class="history-step-change">
                            <span class="status-badge status-assigned inline">👤 ${actionLabel}</span>
                            <span class="arrow">➔</span>
                            <strong>${escapeHtml(formatPersonName(assignee))}</strong>
                        </span>
                    `;
                } else if (eventType === "FORWARD") {
                    const receiver = details.assigned_to_name || details.receiver_name || details.new_assignee_name || "หน่วยงานปลายทาง";
                    headerHtml = `
                        <span class="history-step-change">
                            <span class="status-badge inline" style="background:#f3e8ff; color:#7e22ce;">⏩ ส่งต่อเอกสาร</span>
                            <span class="arrow">➔</span>
                            <strong>${escapeHtml(formatPersonName(receiver))}</strong>
                        </span>
                    `;
                } else if (eventType === "DOCUMENT_CREATE") {
                    headerHtml = `
                        <span class="history-step-change">
                            <span class="status-badge status-received inline">📄 ลงทะเบียนเอกสารใหม่</span>
                        </span>
                    `;
                } else {
                    headerHtml = `
                        <span class="history-step-change">
                            <span class="status-badge inline">${escapeHtml(eventType)}</span>
                        </span>
                    `;
                }

                // ข้อมูลเพิ่มเติม เช่น เหตุผลการส่งต่อ
                let extraHtml = "";

                // แสดงคู่ ผู้มอบหมาย (Assigned By) / ผู้ถูกมอบหมาย (Assigned To) สำหรับการมอบหมายและการส่งต่อ
                if (eventType === "ASSIGN" || eventType === "FORWARD") {
                    const assignedByName = formatPersonName(
                        details.assigned_by_name ||
                        details.assigned_by_full_name ||
                        details.assigned_by_username ||
                        log.actor_name ||
                        log.actor_username ||
                        log.changed_by
                    );
                    const assignedToName = formatPersonName(
                        details.assigned_to_name ||
                        details.assigned_to_full_name ||
                        details.new_assignee_name ||
                        details.new_assignee_full_name ||
                        details.assignee_name ||
                        details.receiver_name ||
                        details.assigned_to_username ||
                        details.new_assignee_username ||
                        details.assigned_to_id ||
                        details.new_assignee_id ||
                        "-"
                    );
                    const byLabel = eventType === "FORWARD" ? "ผู้ส่งต่อ (Forwarded By)" : "ผู้มอบหมาย (Assigned By)";
                    const toLabel = "ผู้ถูกมอบหมาย (Assigned To)";

                    extraHtml += `
                        <div class="history-assignment" style="font-size:11.5px; color:#334155; margin-top:2px;">
                            <div> ${byLabel}: <strong>${escapeHtml(assignedByName)}</strong></div>
                            <div> ${toLabel}: <strong>${escapeHtml(assignedToName)}</strong></div>
                        </div>
                    `;
                }

                if (details.reason) {
                    extraHtml += `<div class="history-reason" style="font-size:11.5px; color:#4338ca; margin-top:2px;">📌 เหตุผล: ${escapeHtml(details.reason)}</div>`;
                }

                return `
                    <div class="history-item">
                        <div class="history-marker"></div>
                        <div class="history-content">
                            <div class="history-header">
                                ${headerHtml}
                                <span class="history-time">${escapeHtml(timeStr)}</span>
                            </div>
                            <div class="history-meta">
                                <span class="history-actor">👤 ดำเนินการโดย: <strong>${escapeHtml(actorName)}</strong> ${roleDisplay ? `<small>(${escapeHtml(roleDisplay)})</small>` : ""}</span>
                                ${extraHtml}
                                ${remarks ? `<div class="history-remarks">💬 หมายเหตุ: ${escapeHtml(remarks)}</div>` : ""}
                            </div>
                        </div>
                    </div>
                `;
            }).join("");

        } catch (err) {
            if (currentActiveDoc !== activeDoc) return;
            console.error("Load status history error:", err);
            statusHistoryTimeline.innerHTML = `<div class="history-error">ไม่สามารถดึงประวัติการดำเนินการได้</div>`;
        }
    }

    /* =====================================================
       OPEN DOCUMENT MODAL
    ===================================================== */
    function disableWorkflowActions() {
        if (!currentActiveDoc) return;
        currentActiveDoc.permissions = {};
        document.getElementById("documentShareLinks")?.replaceChildren();
        renderWorkflowUI(currentActiveDoc.status, getCurrentAuth());
        document.getElementById("forwardSectionContainer")?.replaceChildren();
        const deadlineButton = document.getElementById("editDeadlineButton");
        if (deadlineButton) deadlineButton.hidden = true;
    }

    function renderOfficialReview(doc, reviewState, headReview) {
        const card = document.getElementById("modalHeadReview");
        if (!card) return;
        const state = String(reviewState || "").toUpperCase();
        const flag = doc.is_official ?? doc.raw?.is_official;
        const isOfficial = flag === true || flag === 1 || flag === "1";
        const pendingFlow = isOfficial && state !== "DONE";
        const standardWorkflow = document.getElementById("standardStatusWorkflow");
        const assignSection = document.getElementById("assignSection");
        const shareLinks = document.getElementById("documentShareLinks");
        const forwardHost = document.getElementById("forwardSectionContainer");
        if (standardWorkflow) standardWorkflow.hidden = pendingFlow;
        if (assignSection) assignSection.hidden = pendingFlow;
        if (pendingFlow) {
            shareLinks?.replaceChildren();
            forwardHost?.replaceChildren();
        }

        if (!isOfficial) {
            const legacyNote = window.DocuFlowInbox?.headNote(doc) || "";
            card.hidden = !legacyNote;
            document.getElementById("modalHeadReviewState").textContent = "หมายเหตุจากหัวหน้าสาขา";
            document.getElementById("modalHeadSubmit").hidden = true;
            document.getElementById("modalHeadDirective").hidden = true;
            document.getElementById("modalHeadReturned").hidden = true;
            document.getElementById("modalHeadReviewNote").textContent = legacyNote;
            return;
        }

        card.hidden = false;
        const stateLabels = { SCREENING: "รอผู้รับผิดชอบเรื่องส่งให้หัวหน้าสาขา", PENDING: "รอหัวหน้าสาขาพิจารณา", DIRECTED: "รอผู้รับผิดชอบเรื่องแจกจ่าย", RETURNED: "ถูกส่งกลับให้แก้ไข", DONE: "แจกจ่ายแล้ว" };
        document.getElementById("modalHeadReviewState").textContent = stateLabels[state] || "สถานะการพิจารณา: -";
        const directive = document.getElementById("modalHeadDirective");
        const returned = document.getElementById("modalHeadReturned");
        directive.hidden = state !== "DIRECTED" && state !== "DONE";
        returned.hidden = state !== "RETURNED";
        document.getElementById("modalHeadReviewAssignee").textContent = headReview?.assignee_name || headReview?.assignee_id || "-";
        document.getElementById("modalHeadReviewNote").textContent = headReview?.note || "-";
        document.getElementById("modalHeadReviewReason").textContent = headReview?.reason || "-";

        // ปุ่มแสดงตามสิทธิ์จาก API: ส่งหัวหน้า / ส่งใหม่ / แจกจ่าย เป็นงานของผู้รับผิดชอบเรื่อง (และ admin)
        const permissions = doc.permissions || {};
        document.getElementById("modalHeadSubmit").hidden = permissions.submit_head !== true;
        document.getElementById("modalResubmitForm").hidden = permissions.resubmit !== true;
        const submitHead = document.getElementById("modalSubmitHeadButton");
        const submitNote = document.getElementById("modalSubmitHeadNote");
        submitNote.value = "";
        submitHead.disabled = permissions.submit_head !== true;
        submitHead.onclick = async () => {
            if (submitHead.disabled) return;
            submitHead.disabled = true;
            try {
                const response = await window.apiFetch(`${getApiBaseUrl()}/documents/${encodeURIComponent(doc.id)}/submit-head`, {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ note: submitNote.value.trim() })
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || result.code || `ส่งให้หัวหน้าสาขาไม่สำเร็จ (${response.status})`);
                await openDocumentModal(doc.id);
                window.fetchDocuments?.();
            } catch (error) {
                showAlert(error.message, "error", "ส่งให้หัวหน้าสาขาไม่สำเร็จ");
                submitHead.disabled = false;
            }
        };

        const distribute = document.getElementById("modalDistributeButton");
        if (distribute) {
            distribute.textContent = `แจกจ่ายให้ ${headReview?.assignee_name || "ผู้รับตามคำสั่ง"}`;
            distribute.hidden = permissions.distribute !== true;
            distribute.disabled = state !== "DIRECTED" || !headReview?.assignee_id;
            distribute.onclick = async () => {
                if (distribute.disabled) return;
                distribute.disabled = true;
                try {
                    const response = await window.apiFetch(`${getApiBaseUrl()}/documents/${encodeURIComponent(doc.id)}/assign`, {
                        method: "POST", headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ assignee_id: headReview.assignee_id })
                    });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok) throw new Error(result.error || result.code || `แจกจ่ายไม่สำเร็จ (${response.status})`);
                    await openDocumentModal(doc.id);
                    window.fetchDocuments?.();
                } catch (error) {
                    showAlert(error.message, "error", "แจกจ่ายเอกสารไม่สำเร็จ");
                    distribute.disabled = false;
                }
            };
        }

        const resubmit = document.getElementById("modalResubmitButton");
        if (resubmit) {
            resubmit.disabled = state !== "RETURNED";
            resubmit.onclick = async () => {
                if (resubmit.disabled) return;
                const noteInput = document.getElementById("modalResubmitNote");
                const note = noteInput.value.trim();
                if (!note) {
                    showAlert("กรุณาระบุว่าแก้ไขอะไรบ้างก่อนส่งอีกครั้ง", "error", "กรุณากรอกข้อมูล");
                    noteInput.focus();
                    return;
                }
                resubmit.disabled = true;
                try {
                    const response = await window.apiFetch(`${getApiBaseUrl()}/documents/${encodeURIComponent(doc.id)}/resubmit`, {
                        method: "POST", headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ note })
                    });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok) throw new Error(result.error || result.code || `ส่งเอกสารอีกครั้งไม่สำเร็จ (${response.status})`);
                    await openDocumentModal(doc.id);
                    window.fetchDocuments?.();
                } catch (error) {
                    showAlert(error.message, "error", "ส่งเอกสารอีกครั้งไม่สำเร็จ");
                    resubmit.disabled = false;
                }
            };
        }
    }

    async function openDocumentModal(docOrId) {
        if (!window.getDocuFlowAuthToken() || !getCurrentAuth(null).hasPermission) {
            window.location.replace("login.html");
            return;
        }

        const request = ++openRequest;
        await ensureModalLoaded();
        const docId = typeof docOrId === "object" ? docOrId?.id : docOrId;
        let doc;
        try {
            const res = await window.apiFetch(`${getApiBaseUrl()}/documents/${encodeURIComponent(docId)}`);
            if (request !== openRequest) return;
            if (res.status === 401) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง");
            if (res.status === 403) throw new Error("คุณไม่มีสิทธิ์ดูรายละเอียดเอกสารนี้");
            if (!res.ok) throw new Error("ไม่สามารถโหลดรายละเอียดเอกสารได้");
            doc = await res.json();
        } catch (error) {
            if (request !== openRequest) return;
            if (documentModal?.open) documentModal.close();
            alert(error.message);
            return;
        }
        if (request !== openRequest) return;

        if ([getCurrentAuth(null).role, getCurrentAuth(doc).role].includes("branch_head")) {
            // คงสิทธิ์ปักดาวตาม API ไว้ แต่ไม่เปิด workflow actions ของหัวหน้าสาขาใน modal นี้
            doc.permissions = { pin: doc.permissions?.pin === true };
        }
        currentActiveDoc = doc;
        const auth = getCurrentAuth(doc);
        const permissions = doc.permissions || {};
        updatePinButton(doc);
        const officialFlag = doc.is_official ?? doc.raw?.is_official;
        const isOfficial = officialFlag === true || officialFlag === 1 || officialFlag === "1";
        const reviewState = String(doc.review_state || doc.raw?.review_state || "").toUpperCase();
        const isOfficialFlowOpen = isOfficial && reviewState !== "DONE";
        const headReview = doc.head_review || doc.raw?.head_review || null;
        if (!isOfficialFlowOpen) window.DocuFlowShareLinks?.mount(document.getElementById("documentShareLinks"), doc);
        const forwardHost = document.getElementById("forwardSectionContainer");
        forwardHost?.replaceChildren();
        const officialGate = isOfficial && ["SCREENING", "PENDING", "RETURNED", "DIRECTED"].includes(reviewState);
        if (window.DocuFlowAssignment && !officialGate) {
            window.DocuFlowAssignment.mount(doc, {
                // #79 หนังสือราชการที่ยังไม่แจกจ่าย: ใช้แผงขั้นหัวหน้าสาขาแทนฟอร์มส่งต่อ
                actionHost: permissions.forward === true && !officialGate ? null : forwardHost,
                onDenied: () => { if (currentActiveDoc === doc) disableWorkflowActions(); },
                onDone: async (successMessage = "บันทึกการมอบหมายสำเร็จ") => {
                    if (currentActiveDoc === doc) {
                        await openDocumentModal(doc.id);
                        if (String(currentActiveDoc?.id) === String(doc.id)) {
                            showAlert(successMessage, "success", "บันทึกสำเร็จ");
                        }
                    }
                    if (window.fetchDocuments) window.fetchDocuments();
                }
            });
        }

        // 1. เติมข้อมูลรายละเอียดเอกสาร (Details)
        if (modalDocSubject) modalDocSubject.textContent = doc.description || doc.subject || doc.number || "เอกสาร";
        if (modalTypeBadge) modalTypeBadge.textContent = doc.type || doc.document_type || "เอกสารทั่วไป";
        if (modalRefNo) modalRefNo.textContent = doc.code || doc.reference_no || "-";

        // Render Workflow UI & Load Audit History (Task 6 & 7)
        renderWorkflowUI(doc.rawStatus || doc.status || "Received", auth);
        renderOfficialReview(doc, reviewState, headReview);
        loadStatusHistory(doc.id);

        if (modalDocNumber) modalDocNumber.textContent = doc.number || doc.document_number || "-";
        if (modalChannel) {
            const ch = doc.channel || doc.receiving_channel || "-";
            modalChannel.textContent = ch === "EMAIL" ? "อีเมล (EMAIL)" : (ch === "PAPER" ? "เอกสารกระดาษ (PAPER)" : ch);
        }
        if (modalSenderDept) modalSenderDept.textContent = doc.sender_dept || doc.sender_department || "-";
        if (modalSenderName) modalSenderName.textContent = doc.sender || doc.sender_name || "-";
        if (modalSenderContact) modalSenderContact.textContent = doc.sender_contact || "-";
        if (modalReceiver) modalReceiver.textContent = doc.receiver || doc.receiver_name || "-";
        if (modalSendDate) modalSendDate.textContent = formatDisplayDate(doc.raw ? doc.raw.sent_date : (doc.send_date || doc.sent_date));
        if (modalReceiveDate) modalReceiveDate.textContent = formatDisplayDate(doc.raw ? doc.raw.receive_date : doc.receive_date);
        const editDeadlineButton = document.getElementById("editDeadlineButton");
        if (modalDeadline) {
            const deadline = doc.raw ? doc.raw.deadline : doc.deadline;
            modalDeadline.textContent = formatDisplayDate(deadline);
            const overdue = typeof window.isOverdue === "function" && window.isOverdue(doc);
            modalDeadline.classList.toggle("deadline-overdue", Boolean(overdue));
            if (overdue) modalDeadline.textContent += " • เกินกำหนด";
            if (editDeadlineButton) {
                editDeadlineButton.hidden = permissions.deadline !== true;
                editDeadlineButton.onclick = () =>
                    editDocumentDeadline(doc, modalDeadline);
            }
        }
        if (modalRemarks) {
            const rm = doc.remarks;
            modalRemarks.textContent = rm && rm !== "-" ? rm : "ไม่มีหมายเหตุเพิ่มเติม";
        }

        if (modalDownloadBtn) {
            modalDownloadBtn.disabled = true;
            modalDownloadBtn.onclick = null;
        }
        if (modalOpenTabBtn) modalOpenTabBtn.hidden = true;

        // 2. เคลียร์ viewport และแสดง loader
        if (previewViewport) {
            previewViewport.innerHTML = `
                <div class="preview-loader">
                    <div class="spinner"></div>
                    <p>กำลังเตรียมการแสดงตัวอย่างเอกสาร...</p>
                </div>
            `;
        }

        // 3. แสดง Modal
        if (documentModal && !documentModal.open) {
            documentModal.showModal();
        }
        if (documentModal?.open) {
            window.dispatchEvent(new CustomEvent("docuflow:documentOpened", { detail: { id: doc.id } }));
        }

        if (forwardHost && permissions.forward === true && !officialGate) {
            forwardHost.innerHTML = renderForwardSection(doc.id);
            const recipientSelect = document.getElementById("modalForwardAssigneeId");

            try {
                const response = await window.apiFetch(
                    `${getApiBaseUrl()}/forward-recipients`
                );
                const result = await response.json();
                if (currentActiveDoc !== doc) return;
                if (response.status === 401 || response.status === 403) disableWorkflowActions();

                if (!response.ok) {
                    throw new Error(result.error || "โหลดรายชื่อผู้รับไม่สำเร็จ");
                }

                recipientSelect.replaceChildren(
                    new Option("เลือกผู้รับผิดชอบ", "")
                );

                for (const user of result.data || []) {
                    const displayName = user.full_name || user.username;
                    recipientSelect.add(
                        new Option(`${displayName} (${user.username})`, String(user.id))
                    );
                }

                if (!result.data?.length) {
                    recipientSelect.replaceChildren(
                        new Option("ไม่พบผู้รับที่ใช้งานได้", "")
                    );
                }
            } catch (error) {
                console.error("Load forwarding recipients error:", error);
                recipientSelect.replaceChildren(
                    new Option("โหลดรายชื่อผู้รับไม่สำเร็จ", "")
                );
            }
        }

        if (currentActiveDoc !== doc) return;

        // 4. กรณีไม่มีไฟล์แนบ
        if (!doc.file_key) {
            if (previewFileName) previewFileName.textContent = "ไม่มีไฟล์แนบในระบบ";
            if (previewFileSize) previewFileSize.textContent = "-";
            if (previewFileTypeTag) {
                previewFileTypeTag.textContent = "NONE";
                previewFileTypeTag.className = "file-type-pill";
            }
            if (modalDownloadBtn) modalDownloadBtn.disabled = true;
            if (modalOpenTabBtn) modalOpenTabBtn.hidden = true;

            if (previewViewport) {
                previewViewport.innerHTML = `
                    <div class="preview-empty-state">
                        <span style="font-size: 38px;">📭</span>
                        <h4>เอกสารนี้ไม่มีไฟล์แนบ</h4>
                        <p>เอกสารฉบับนี้ถูกลงทะเบียนโดยไม่มีไฟล์เอกสารอิเล็กทรอนิกส์แนบมาด้วย</p>
                    </div>
                `;
            }
            return;
        }

        // 6. มีสิทธิ์เข้าถึง: โหลดตัวอย่างเอกสาร
        if (modalDownloadBtn) {
            modalDownloadBtn.disabled = false;
            modalDownloadBtn.onclick = () => downloadDocumentFile(doc.id, doc.file_name || doc.display_file_name);
        }

        await loadFilePreviewContent(doc);
    }

    /* =====================================================
       LOAD FILE PREVIEW CONTENT
       (PDF, JPG/JPEG, PNG -> แสดงเนื้อหา + ปุ่มดาวน์โหลด)
       (DOCX, XLSX, PPTX -> แสดงชื่อไฟล์ + ปุ่มดาวน์โหลด)
    ===================================================== */
    async function loadFilePreviewContent(doc) {
        const apiBase = getApiBaseUrl();

        try {
            const fileName = doc.display_file_name || doc.file_name || "เอกสารแนบ";
            const fileExt = doc.file_extension || (fileName ? fileName.substring(fileName.lastIndexOf(".")).toLowerCase() : "");

            // Detail responses may contain an already-aged URL. Never reuse it when opening a file.
            let downloadUrl = null;
            let previewUrl = null;

            const canPreview = doc.can_preview !== undefined
                ? doc.can_preview
                : [".pdf", ".jpg", ".jpeg", ".png"].includes(fileExt);

            // ขอ URL จาก Backend โดยแยก Preview และ Download
            if (doc.id) {
                try {
                    const token =
                        localStorage.getItem("docuflow_access_token") ||
                        localStorage.getItem("access_token") ||
                        "";

                    const previewHeaders = token
                        ? { "Authorization": `Bearer ${token}` }
                        : {};

                    // ไฟล์ที่ Preview ได้ ต้องเรียก preview-url
                    // ไฟล์ Office เรียก download-url
                    const endpoint = canPreview ? "preview-url" : "download-url";

                    const urlRes = await window.apiFetch(
                        `${apiBase}/documents/${doc.id}/${endpoint}`,
                        {
                            method: "GET",
                            headers: previewHeaders
                        }
                    );

                    if (urlRes.status === 401 || urlRes.status === 403) {
                        if (currentActiveDoc === doc) {
                            disableWorkflowActions();
                            if (modalDownloadBtn) modalDownloadBtn.disabled = true;
                            if (previewViewport) previewViewport.textContent = "ไม่สามารถเข้าถึงไฟล์เอกสารได้";
                        }
                        return;
                    }
                    if (!urlRes.ok) {
                        throw new Error(
                            `ขอลิงก์ไฟล์ไม่สำเร็จ (${urlRes.status})`
                        );
                    }

                    const urlData = await urlRes.json();

                    downloadUrl = urlData.download_url || downloadUrl;
                    previewUrl = urlData.preview_url || previewUrl;

                    if (!downloadUrl) {
                        throw new Error("ไม่พบ download_url จาก API");
                    }

                    if (canPreview && !previewUrl) {
                        throw new Error("ไม่พบ preview_url จาก API");
                    }

                } catch (error) {
                    console.error("Fetch document URL error:", error);
                    throw error;
                }
            }

            if (currentActiveDoc !== doc) return;

            // แปลง relative downloadUrl และ previewUrl เป็น full URL
            if (downloadUrl && downloadUrl.startsWith("/")) {
                downloadUrl = apiBase.replace(/\/api$/, "") + downloadUrl;
            }
            if (previewUrl && previewUrl.startsWith("/")) {
                previewUrl = apiBase.replace(/\/api$/, "") + previewUrl;
            }

            const effectiveDownloadUrl = downloadUrl || previewUrl;

            if (previewFileName) previewFileName.textContent = fileName;
            if (previewFileSize) previewFileSize.textContent = formatBytes(doc.file_size);

            configureFileTypeUI(fileExt);

            if (modalDownloadBtn) {
                modalDownloadBtn.disabled = !effectiveDownloadUrl;
                modalDownloadBtn.onclick = () => doc.id
                    ? downloadDocumentFile(doc.id, fileName)
                    : triggerBrowserDownload(effectiveDownloadUrl, fileName);
            }

            // เงื่อนไขที่ 1: PDF, JPG/JPEG, PNG (เปิดดูเนื้อหา + ดาวน์โหลดจากหน้าตัวอย่าง)
            // PDF, JPG/JPEG, PNG: ใช้ Presigned URL จาก S3 โดยตรง
            if (canPreview && previewUrl) {
                const finalPreviewUrl = previewUrl;

                if (modalOpenTabBtn) {
                    modalOpenTabBtn.hidden = false;
                    modalOpenTabBtn.onclick = () => {
                        openFreshPreviewTab(doc.id, finalPreviewUrl);
                    };
                }

                if (fileExt === ".pdf") {
                    const iframe = document.createElement("iframe");

                    iframe.src = finalPreviewUrl + "#toolbar=1&navpanes=0";
                    iframe.title = fileName;
                    iframe.loading = "lazy";
                    iframe.style.cssText =
                        "width:100%;height:100%;border:none;min-height:500px;";

                    previewViewport.replaceChildren(iframe);

                } else if ([".jpg", ".jpeg", ".png"].includes(fileExt)) {
                    const img = document.createElement("img");

                    img.src = finalPreviewUrl;
                    img.alt = fileName;
                    img.loading = "lazy";
                    img.style.cssText =
                        "max-width:100%;max-height:520px;object-fit:contain;border-radius:8px;";

                    const wrapper = document.createElement("div");
                    wrapper.className = "preview-image-wrap";
                    wrapper.style.cssText =
                        "display:flex;justify-content:center;align-items:center;width:100%;height:100%;min-height:400px;background:#f8fafc;padding:20px;";

                    img.onerror = () => {
                        wrapper.textContent = "ไม่สามารถแสดงตัวอย่างรูปภาพได้";
                    };

                    wrapper.appendChild(img);
                    previewViewport.replaceChildren(wrapper);
                }

                return;
            }
            // เงื่อนไขที่ 2: DOCX, XLSX, PPTX (แสดงชื่อไฟล์และปุ่มดาวน์โหลดไฟล์)
            if (modalOpenTabBtn) modalOpenTabBtn.hidden = true;
            let iconClass = "word";
            let iconEmoji = "📝";
            let typeName = "Microsoft Word Document (.docx)";

            if (fileExt === ".xlsx" || fileExt === ".xls") {
                iconClass = "excel";
                iconEmoji = "📊";
                typeName = "Microsoft Excel Spreadsheet (.xlsx)";
            } else if (fileExt === ".pptx" || fileExt === ".ppt") {
                iconClass = "ppt";
                iconEmoji = "📽️";
                typeName = "Microsoft PowerPoint Presentation (.pptx)";
            }

            previewViewport.innerHTML = `
                <div class="office-preview-card">
                    <div class="office-icon-large ${iconClass}">
                        <span>${iconEmoji}</span>
                    </div>
                    <h4 class="office-file-title">${escapeHtml(fileName)}</h4>
                    <p class="office-file-desc">
                        ไฟล์ประเภท <strong>${typeName}</strong><br>
                        เอกสารประเภทนี้ไม่รองรับการแสดงตัวอย่างเนื้อหาในเบราว์เซอร์โดยตรง<br>
                        สามารถตรวจสอบเนื้อหาฉบับเต็มได้โดยการกดปุ่มดาวน์โหลดไฟล์ด้านล่าง
                    </p>
                    <button type="button" class="btn-download-primary office-download-cta" id="officeDownloadBtn">
                        <span>↓</span> ดาวน์โหลดไฟล์ (${escapeHtml(previewFileSize ? previewFileSize.textContent : "ดาวน์โหลด")})
                    </button>
                </div>
            `;

            const officeDownloadBtn = document.getElementById("officeDownloadBtn");
            if (officeDownloadBtn) {
                officeDownloadBtn.onclick = () => triggerBrowserDownload(effectiveDownloadUrl, fileName);
            }

        } catch (error) {
            if (currentActiveDoc !== doc) return;
            console.error("Preview loading error:", error);
            if (previewViewport) {
                previewViewport.innerHTML = `
                    <div class="preview-empty-state">
                        <span style="font-size: 32px;">⚠️</span>
                        <h4>ไม่สามารถโหลดตัวอย่างเอกสารได้</h4>
                        <p>${escapeHtml(error.message)}</p>
                    </div>
                `;
            }
        }
    }

    function configureFileTypeUI(ext) {
        if (!previewFileIcon || !previewFileTypeTag) return;

        if (ext === ".pdf") {
            previewFileIcon.textContent = "📕";
            previewFileTypeTag.textContent = "PDF";
            previewFileTypeTag.className = "file-type-pill pdf";
        } else if ([".jpg", ".jpeg", ".png"].includes(ext)) {
            previewFileIcon.textContent = "🖼️";
            previewFileTypeTag.textContent = "IMAGE";
            previewFileTypeTag.className = "file-type-pill image";
        } else if (ext === ".docx" || ext === ".doc") {
            previewFileIcon.textContent = "📘";
            previewFileTypeTag.textContent = "DOCX";
            previewFileTypeTag.className = "file-type-pill word";
        } else if (ext === ".xlsx" || ext === ".xls") {
            previewFileIcon.textContent = "📗";
            previewFileTypeTag.textContent = "XLSX";
            previewFileTypeTag.className = "file-type-pill excel";
        } else if (ext === ".pptx" || ext === ".ppt") {
            previewFileIcon.textContent = "📙";
            previewFileTypeTag.textContent = "PPTX";
            previewFileTypeTag.className = "file-type-pill ppt";
        } else {
            previewFileIcon.textContent = "📄";
            previewFileTypeTag.textContent = "FILE";
            previewFileTypeTag.className = "file-type-pill";
        }
    }

    async function openFreshPreviewTab(documentId, fallbackUrl) {
        const previewTab = window.open("about:blank", "_blank");
        if (!previewTab) return;
        previewTab.opener = null;

        try {
            let previewUrl = fallbackUrl;
            if (documentId) {
                const response = await window.apiFetch(
                    `${getApiBaseUrl()}/documents/${documentId}/preview-url`,
                    { method: "GET" }
                );
                if (!response.ok) {
                    throw new Error(`ขอลิงก์ Preview ไม่สำเร็จ (${response.status})`);
                }
                const data = await response.json();
                if (!data.preview_url) throw new Error("ไม่พบ preview_url จาก API");
                previewUrl = data.preview_url;
            }

            if (previewUrl.startsWith("/")) {
                previewUrl = getApiBaseUrl().replace(/\/api$/, "") + previewUrl;
            }
            previewTab.location.replace(`${previewUrl}#toolbar=1&navpanes=0`);
        } catch (error) {
            previewTab.close();
            console.error("Open document preview error:", error);
        }
    }

    /* =====================================================
       DOWNLOAD FILE LOGIC
    ===================================================== */
    async function downloadDocumentFile(documentId, preferredFileName = "") {
        const auth = getCurrentAuth();

        if (!auth.hasPermission) {
            alert(
                "⛔ ไม่อนุญาตให้ดาวน์โหลดเอกสารนี้"
            );
            return;
        }

        const apiBase = getApiBaseUrl();

        try {
            const response = await window.apiFetch(
                `${apiBase}/documents/${documentId}/download-url`,
                {
                    method: "GET"
                }
            );

            if (!response.ok) {
                if ((response.status === 401 || response.status === 403) &&
                    String(currentActiveDoc?.id) === String(documentId)) {
                    disableWorkflowActions();
                    if (modalDownloadBtn) modalDownloadBtn.disabled = true;
                    if (modalOpenTabBtn) modalOpenTabBtn.hidden = true;
                    if (previewViewport) previewViewport.textContent = "ไม่สามารถเข้าถึงไฟล์เอกสารได้";
                }
                const errData = await response.json().catch(() => ({}));

                throw new Error(
                    errData.error || `ขอลิงก์ดาวน์โหลดไม่สำเร็จ (${response.status})`
                );
            }

            const data = await response.json();

            if (!data.download_url) {
                throw new Error("ไม่พบ download_url");
            }

            const fileName =
                data.file_name ||
                preferredFileName ||
                "document";

            // ดาวน์โหลดจาก Presigned URL โดยตรง
            await triggerBrowserDownload(
                data.download_url,
                fileName
            );

        } catch (error) {
            console.error("Download document error:", error);

            alert(
                `ไม่สามารถดาวน์โหลดเอกสารได้: ${error.message}`
            );
        }
    }


    async function triggerBrowserDownload(url, fileName) {
        if (!url) {
            throw new Error("ไม่พบ URL สำหรับดาวน์โหลด");
        }

        let finalUrl = url;

        if (finalUrl.startsWith("/")) {
            const apiBase = getApiBaseUrl();
            finalUrl = apiBase.replace(/\/api$/, "") + finalUrl;
        }

        let downloadUrl = finalUrl;
        let objectUrl = null;

        try {
            const targetOrigin = new URL(finalUrl, window.location.href).origin;
            const apiOrigin = new URL(getApiBaseUrl(), window.location.href).origin;

            // เรียก apiFetch เฉพาะ URL ของ Backend เท่านั้น
            if (
                targetOrigin === apiOrigin &&
                new URL(finalUrl, window.location.href).pathname.includes("/api/")
            ) {
                const response = await window.apiFetch(finalUrl);

                if (!response.ok) {
                    throw new Error(
                        `ดาวน์โหลดไม่สำเร็จ (${response.status})`
                    );
                }

                objectUrl = URL.createObjectURL(await response.blob());
                downloadUrl = objectUrl;
            }

            const link = document.createElement("a");
            link.href = downloadUrl;
            link.download = fileName || "document";
            link.rel = "noopener noreferrer";

            document.body.appendChild(link);
            link.click();
            link.remove();

        } finally {
            if (objectUrl) {
                setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
            }
        }
    }

    // Auto-load template upon DOM readiness
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            ensureModalLoaded();
        });
    } else {
        ensureModalLoaded();
    }

    function refreshWorkflowUI() {
        if (currentActiveDoc && documentModal && documentModal.open) {
            const auth = getCurrentAuth();
            renderWorkflowUI(currentActiveDoc.rawStatus || currentActiveDoc.status || "Received", auth);
        }
    }

    // Expose ไปยัง window object
    window.DocuFlowModal = {
        currentDocument: () => currentActiveDoc,
        disableWorkflowActions,
        open: openDocumentModal,
        download: downloadDocumentFile,
        close: () => { if (documentModal && documentModal.open) documentModal.close(); },
        ensureLoaded: ensureModalLoaded,
        getApiBaseUrl: getApiBaseUrl,
        refreshWorkflowUI: refreshWorkflowUI,
        changeStatus: changeDocumentStatus
    };
    window.openDocumentModal = openDocumentModal;
    window.downloadDocumentFile = downloadDocumentFile;

})(window);

// 1. ฟังก์ชันสร้างกล่องฟอร์ม UI สำหรับการส่งต่อเอกสาร (Issue #32)
function renderForwardSection(documentId) {
    return `
        <div class="forward-container" style="margin-top: 15px; padding: 15px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px;">
            <h4 style="margin-bottom: 10px; font-size: 15px; color: #166534;">ส่งต่อเอกสาร</h4>

            <div style="margin-bottom: 10px;">
                <label style="display: block; font-size: 13px; margin-bottom: 4px; color: #374151;">รหัสผู้รับส่งต่อ (New Assignee ID):</label>
                <select id="modalForwardAssigneeId"
                        style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
                    <option value="">กำลังโหลดรายชื่อผู้รับ...</option>
                </select>
            </div>

            <div style="margin-bottom: 10px;">
                <label style="display: block; font-size: 13px; margin-bottom: 4px; color: #374151;">ชื่อผู้รับ / หน่วยงานปลายทาง (Receiver Name):</label>
                <input type="text" id="modalForwardReceiverName" placeholder="ระบุชื่อหน่วยงานหรือผู้รับ..." style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
            </div>

            <div style="margin-bottom: 10px;">
                <label style="display: block; font-size: 13px; margin-bottom: 4px; color: #374151;">เหตุผลในการส่งต่อ (Reason):</label>
                <input type="text" id="modalForwardReason" placeholder="ระบุเหตุผลในการส่งต่อเอกสาร..." style="width: 100%; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px;">
            </div>

            <button id="btnSubmitForward" type="button" onclick="submitDocumentForward('${documentId}')" style="background: #16a34a; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-weight: 500;">
                ยืนยันการส่งต่อเอกสาร
            </button>
        </div>
    `;
}

// 2. ฟังก์ชันยิง API ไปที่ Backend เพื่อบันทึกการส่งต่อเอกสาร
async function submitDocumentForward(documentId) {
    const doc = window.DocuFlowModal.currentDocument();
    if (String(doc?.id) !== String(documentId) || doc.permissions?.forward !== true) return;
    const newAssigneeId = document.getElementById("modalForwardAssigneeId").value.trim();
    const receiverName = document.getElementById("modalForwardReceiverName").value.trim();
    const reason = document.getElementById("modalForwardReason").value.trim();
    const submitButton = document.getElementById("btnSubmitForward");
    const originalButtonText = submitButton?.textContent;

    if (!newAssigneeId && !receiverName) {
        alert("กรุณาระบุรหัสผู้รับ (New Assignee ID) หรือชื่อผู้รับปลายทางอย่างน้อยหนึ่งอย่าง");
        return;
    }
    if (submitButton?.disabled) return;

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "กำลังส่งต่อ...";
    }

    try {
        const apiBase = window.DocuFlowModal.getApiBaseUrl();
        const authToken = window.getDocuFlowAuthToken();
        const response = await window.apiFetch(`${apiBase}/documents/${documentId}/forward`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": authToken ? `Bearer ${authToken}` : ""
            },
            body: JSON.stringify({
                new_assignee_id: newAssigneeId || null,
                receiver_name: receiverName || null,
                reason: reason,
                expected_assignee_id: doc.assignee_id ?? ""
            })
        });

        const result = await response.json();

        if (!response.ok) {
            if ((response.status === 401 || response.status === 403) &&
                window.DocuFlowModal.currentDocument() === doc) window.DocuFlowModal.disableWorkflowActions();
            throw new Error(result.error || "ไม่สามารถส่งต่อเอกสารได้");
        }

        alert("ส่งต่อเอกสารสำเร็จเรียบร้อย!");
        location.reload(); // รีเฟรชหน้าจอเพื่ออัปเดตข้อมูลล่าสุด
    } catch (error) {
        console.error("Forward error:", error);
        alert("เกิดข้อผิดพลาด: " + error.message);
    }
    finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = originalButtonText;
        }
    }
}

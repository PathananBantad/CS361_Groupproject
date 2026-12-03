(() => {
    "use strict";

    const byId = id => document.getElementById(id);
    const page = byId("headReviewPage");
    const dialog = byId("headReviewDialog");
    const list = byId("headReviewList");
    const recipient = byId("headRecipient");
    const directForm = byId("headDirectForm");
    const returnForm = byId("headReturnForm");
    const filters = page.querySelectorAll("[data-review-filter]");
    const demo = window.IS_LOCAL && new URLSearchParams(location.search).get("mock") === "1";
    const mockRecipients = [{ id: 11, full_name: "อาจารย์ตัวอย่าง ก" }, { id: 12, full_name: "อาจารย์ตัวอย่าง ข" }];
    const mockDocuments = [
        { id: 1, reference_no: "DEMO-001", subject: "ขออนุมัติโครงการอบรม", description: "คำขอพิจารณาโครงการอบรมสำหรับนักศึกษา", review_state: "PENDING" },
        { id: 2, reference_no: "DEMO-002", subject: "เอกสารประกอบการประชุม", description: "เอกสารประกอบการประชุมประจำเดือน", review_state: "PENDING" },
        { id: 3, reference_no: "DEMO-003", subject: "แจ้งผลการดำเนินงาน", review_state: "DIRECTED", head_review: { decision: "DIRECTED", note: "แจ้งผู้รับผิดชอบเพื่อดำเนินการต่อ" } }
    ];
    const role = localStorage.getItem("docuflow_role");
    const canSubmit = demo || ["branch_head", "admin"].includes(role);
    const reviewedStates = ["RETURNED", "DIRECTED", "DONE"];
    let filter = "pending";
    let loadRequest = 0;
    let activeDocument;
    let fileDocument;
    let fileRequest = 0;
    let submitting = false;

    async function request(path, options) {
        const isReviewSubmission = options?.method === "POST";
        const response = await window.apiFetch(`${window.resolveApiBaseUrl()}${path}`, options);
        if (response.status === 401) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง");
        if (response.status === 403) throw new Error("บัญชีนี้ไม่มีสิทธิ์ดำเนินการ");
        if (response.status === 400) throw new Error("ข้อมูลพิจารณาไม่ถูกต้อง กรุณาตรวจผู้รับหรือเหตุผลแล้วลองอีกครั้ง");
        if (response.status === 404 || response.status === 409) {
            const error = new Error(response.status === 404
                ? (isReviewSubmission
                    ? "ไม่พบเอกสารหรือระบบยังไม่รองรับการส่งผลพิจารณา"
                    : "ระบบยังไม่พร้อมแสดงคิวพิจารณา กรุณาลองใหม่ภายหลัง")
                : "สถานะเอกสารเปลี่ยนแล้ว กรุณากลับไปตรวจรายการ");
            error.status = response.status;
            throw error;
        }
        if (!response.ok) throw new Error(isReviewSubmission
            ? "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง"
            : "โหลดคิวพิจารณาไม่สำเร็จ กรุณาลองอีกครั้ง");
        return response.status === 204 ? null : response.json();
    }

    // ลิงก์ไฟล์หมดอายุใน 5 นาที จึงขอใหม่ทุกครั้งที่เปิดหรือดาวน์โหลด
    async function requestFile(documentId, kind = "preview") {
        const response = await window.apiFetch(
            `${window.resolveApiBaseUrl()}/documents/${encodeURIComponent(documentId)}/preview-url`, { method: "GET" });
        if (response.status === 401) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง");
        if (response.status === 403) throw new Error("บัญชีนี้ไม่มีสิทธิ์ดูไฟล์เอกสาร");
        if (response.status === 404) throw new Error("เอกสารนี้ไม่มีไฟล์แนบ");
        if (!response.ok) throw new Error("โหลดไฟล์เอกสารไม่สำเร็จ กรุณาลองอีกครั้ง");
        const file = await response.json();
        const key = kind === "download" ? "download_url" : "preview_url";
        // เส้นทางสำรองของ API ต้องแนบ token จึงใช้เป็น src โดยตรงไม่ได้
        if (file[key]?.startsWith("/")) {
            const content = await window.apiFetch(window.resolveApiBaseUrl().replace(/\/api$/, "") + file[key], { method: "GET" });
            if (!content.ok) throw new Error("โหลดไฟล์เอกสารไม่สำเร็จ กรุณาลองอีกครั้ง");
            file[key] = URL.createObjectURL(await content.blob());
        }
        return file;
    }

    function clearFile() {
        fileRequest += 1;
        const viewport = byId("headFileViewport");
        viewport.replaceChildren();
        viewport.hidden = true;
        byId("headFileName").textContent = "เอกสารฉบับเต็ม";
        byId("headFileStatus").textContent = "";
        byId("headFileOpen").hidden = true;
        byId("headFileDownload").hidden = true;
    }

    async function loadFile(doc) {
        clearFile();
        const requestId = fileRequest;
        const status = byId("headFileStatus");
        if (demo) {
            status.textContent = "ข้อมูลจำลองไม่มีไฟล์เอกสาร";
            return;
        }
        status.textContent = "กำลังโหลดเอกสาร…";
        try {
            const file = await requestFile(doc.id);
            if (requestId !== fileRequest) return;
            const name = file.file_name || "เอกสารแนบ";
            const viewport = byId("headFileViewport");
            byId("headFileName").textContent = name;
            byId("headFileDownload").hidden = false;
            if (!file.can_preview || !file.preview_url) {
                status.textContent = "ไฟล์ประเภทนี้แสดงในหน้าเว็บไม่ได้ กรุณาดาวน์โหลดเพื่อดูฉบับเต็ม";
                return;
            }
            const isPdf = file.file_extension === ".pdf";
            const preview = document.createElement(isPdf ? "iframe" : "img");
            if (isPdf) preview.title = name;
            else {
                preview.alt = name;
                preview.addEventListener("error", () => {
                    if (requestId !== fileRequest) return;
                    viewport.hidden = true;
                    status.textContent = "ไม่สามารถแสดงรูปเอกสารได้ กรุณาดาวน์โหลดไฟล์";
                });
            }
            preview.src = file.preview_url + (isPdf ? "#toolbar=1&navpanes=0" : "");
            viewport.replaceChildren(preview);
            viewport.hidden = false;
            byId("headFileOpen").hidden = false;
            status.textContent = "";
        } catch (error) {
            if (requestId !== fileRequest) return;
            status.textContent = error instanceof TypeError ? "เชื่อมต่อระบบไม่ได้ กรุณาลองอีกครั้ง" : error.message;
        }
    }

    async function openFileTab() {
        // เปิดแท็บก่อนรอ API เพื่อไม่ให้ถูกบล็อกป๊อปอัป
        const tab = window.open("about:blank", "_blank");
        const requestId = fileRequest;
        if (!tab) {
            byId("headFileStatus").textContent = "เบราว์เซอร์บล็อกแท็บใหม่ กรุณาอนุญาตป๊อปอัป";
            return;
        }
        tab.opener = null;
        try {
            const file = await requestFile(fileDocument.id);
            tab.location.replace(file.preview_url);
        } catch (error) {
            tab.close();
            if (requestId === fileRequest) byId("headFileStatus").textContent = error.message;
        }
    }

    async function downloadFile() {
        const requestId = fileRequest;
        try {
            const file = await requestFile(fileDocument.id, "download");
            const link = document.createElement("a");
            link.href = file.download_url;
            link.download = file.file_name || "";
            document.body.append(link);
            link.click();
            link.remove();
        } catch (error) {
            if (requestId === fileRequest) byId("headFileStatus").textContent = error.message;
        }
    }

    function openDocument(doc, recipients) {
        activeDocument = doc;
        fileDocument = doc;
        byId("headReviewSubject").textContent = doc.subject || "รายละเอียดเอกสาร";
        byId("headReviewDetails").textContent = [doc.reference_no, doc.document_type, doc.sender_name, doc.description,
            doc.receive_date && `วันที่รับ ${doc.receive_date}`, doc.deadline && `ครบกำหนด ${doc.deadline}`].filter(Boolean).join("\n");
        const review = doc.head_review;
        let decisionDetails = [];
        if (review?.decision === "RETURNED") {
            decisionDetails = ["ส่งกลับเพื่อขอข้อมูลเพิ่ม", review.reason];
        } else if (review?.decision === "DIRECTED") {
            decisionDetails = [
                doc.review_state === "DONE" ? "ผู้รับผิดชอบเรื่องแจกจ่ายแล้ว" : "ส่งให้ผู้รับผิดชอบเรื่องแจกจ่ายแล้ว",
                review.assignee_name && `ผู้รับ ${review.assignee_name}`,
                review.note
            ];
        }
        byId("headReviewDecision").textContent = decisionDetails.filter(Boolean).join("\n");
        byId("headActionStatus").textContent = "";
        directForm.reset();
        returnForm.reset();
        recipient.replaceChildren(new Option("เลือกผู้รับหนึ่งคน", ""));
        for (const person of recipients) {
            if (person.id != null) recipient.add(new Option(person.full_name || person.username || String(person.id), person.id));
        }
        const canReview = canSubmit && doc.review_state === "PENDING";
        byId("headRecipientStatus").textContent = canReview && !recipients.length ? "ยังไม่มีรายชื่อผู้รับจากระบบ" : "";
        directForm.querySelector('button[type="submit"]').disabled = !recipients.length;
        directForm.hidden = !canReview;
        returnForm.hidden = !canReview;
        dialog.showModal();
        void loadFile(doc);
    }

    async function load() {
        const requestId = ++loadRequest;
        const status = byId("headListStatus");
        const retry = byId("headRetry");
        retry.hidden = true;
        status.textContent = "กำลังโหลดเอกสาร…";
        list.replaceChildren();
        try {
            const states = filter === "pending" ? ["PENDING"] : reviewedStates;
            const [queues, counts] = demo
                ? [states.map(state => ({
                    data: mockDocuments.filter(doc => doc.review_state === state),
                    recipients: mockRecipients
                })), { head_pending: mockDocuments.filter(doc => doc.review_state === "PENDING").length }]
                : await Promise.all([
                    Promise.all(states.map(state => request(`/head/reviews?state=${state}`))),
                    request("/me/pending-counts").catch(() => null)
                ]);
            if (requestId !== loadRequest) return;
            if (queues.some(queue => !Array.isArray(queue?.data))) throw new Error("ไม่สามารถอ่านรายการเอกสารได้");
            const count = counts?.head_pending;
            const pendingCount = byId("headPendingCount");
            pendingCount.hidden = !Number.isInteger(count) || count < 0;
            pendingCount.textContent = pendingCount.hidden ? "" : `รอพิจารณา ${count}`;
            // #79 does not yet specify a recipient directory for this role.
            const recipients = Array.isArray(queues[0].recipients) ? queues[0].recipients : [];
            const documents = Array.from(new Map(queues.flatMap(queue => queue.data).map(doc => [doc.id, doc])).values());
            for (const doc of documents) {
                const item = document.createElement("li");
                const title = document.createElement("h2");
                title.textContent = doc.subject || "เอกสาร";
                const reference = document.createElement("p");
                reference.textContent = doc.reference_no || "";
                const open = document.createElement("button");
                open.type = "button";
                open.className = "btn-preview";
                open.textContent = "ดูรายละเอียด";
                open.addEventListener("click", () => openDocument(doc, recipients));
                item.append(title, reference, open);
                list.append(item);
            }
            status.textContent = documents.length ? "" : "ไม่มีเอกสารในรายการนี้";
        } catch (error) {
            if (requestId !== loadRequest) return;
            status.textContent = error instanceof TypeError
                ? "เชื่อมต่อระบบไม่ได้ กรุณาลองโหลดคิวพิจารณาอีกครั้ง"
                : error.message;
            retry.hidden = false;
        }
    }

    async function submitReview(decision) {
        if (submitting || !canSubmit || activeDocument?.review_state !== "PENDING") return;
        const status = byId("headActionStatus");
        const reason = byId("headReason").value.trim();
        const assigneeId = Number(recipient.value);
        if (decision === "RETURNED" && !reason) {
            status.textContent = "กรุณาระบุเหตุผลที่ส่งกลับ";
            byId("headReason").focus();
            return;
        }
        if (decision === "DIRECTED" && (!Number.isSafeInteger(assigneeId) || assigneeId <= 0 ||
            !Array.from(recipient.options).some(option => option.value === recipient.value))) {
            status.textContent = "กรุณาเลือกผู้รับหนึ่งคน";
            recipient.focus();
            return;
        }

        const payload = decision === "RETURNED" ? { decision, reason } : {
            decision, assignee_id: assigneeId, note: byId("headNote").value.trim()
        };
        const controls = dialog.querySelectorAll("button, select, textarea");
        const enabledControls = Array.from(controls).filter(control => !control.disabled);
        submitting = true;
        enabledControls.forEach(control => { control.disabled = true; });
        status.textContent = "กำลังส่ง…";
        try {
            if (demo) {
                activeDocument.head_review = {
                    ...payload,
                    assignee_name: decision === "DIRECTED" ? recipient.selectedOptions[0].text : null
                };
                activeDocument.review_state = decision;
            } else await request(`/documents/${encodeURIComponent(activeDocument.id)}/head-review`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            dialog.close();
            await load();
            byId("headReviewResult").textContent = decision === "DIRECTED"
                ? "ส่งให้ผู้รับผิดชอบเรื่องแจกจ่ายแล้ว"
                : "ส่งกลับเพื่อขอข้อมูลเพิ่มแล้ว";
        } catch (error) {
            status.textContent = error.message;
            if ([404, 409].includes(error.status)) {
                activeDocument = null;
                directForm.hidden = true;
                returnForm.hidden = true;
                await load();
            }
        } finally {
            submitting = false;
            enabledControls.forEach(control => { control.disabled = false; });
        }
    }

    if (!demo) {
        const signedIn = Boolean(window.getDocuFlowAuthToken());
        if (!signedIn || !["branch_head", "admin"].includes(role)) {
            location.replace(signedIn ? "dashboard.html" : "login.html");
            return;
        }
    }

    byId("headDemo").hidden = !demo;
    if (demo) byId("roleMenuBtn").disabled = true;
    page.hidden = false;
    byId("headReviewNav").hidden = false;
    if (demo) byId("userRoleDisplay").textContent = "หัวหน้าสาขา";
    filters.forEach(button => button.addEventListener("click", () => {
        byId("headReviewResult").textContent = "";
        filter = button.dataset.reviewFilter;
        filters.forEach(option => {
            const active = option === button;
            option.classList.toggle("active", active);
            option.setAttribute("aria-pressed", String(active));
        });
        void load();
    }));
    directForm.addEventListener("submit", event => { event.preventDefault(); void submitReview("DIRECTED"); });
    returnForm.addEventListener("submit", event => { event.preventDefault(); void submitReview("RETURNED"); });
    byId("headFileOpen").addEventListener("click", openFileTab);
    byId("headFileDownload").addEventListener("click", downloadFile);
    dialog.addEventListener("close", clearFile);
    byId("headClose").addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", event => { if (submitting) event.preventDefault(); });
    byId("headRetry").addEventListener("click", load);
    void load();
})();

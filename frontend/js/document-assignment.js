// ส่วน "ผู้รับผิดชอบเอกสาร" ในหน้าต่างรายละเอียดเอกสาร
(function () {
    "use strict";

    function apiBase() {
        if (typeof window.resolveApiBaseUrl === "function") {
            return window.resolveApiBaseUrl();
        }
        const base = window.API_BASE_URL || "";
        return base.endsWith("/api") ? base : `${base}/api`;
    }

    function esc(s) {
        const d = document.createElement("div");
        d.textContent = s == null ? "" : String(s);
        return d.innerHTML;
    }

    // สร้างกล่อง section ถ้ายังไม่มี (วางก่อนการ์ดประวัติ)
    function ensureSection() {
        let el = document.getElementById("assignSection");
        if (el) return el;
        const anchor = document.querySelector("#documentModal .modal-history-card");
        if (!anchor) return null;
        el = document.createElement("section");
        el.id = "assignSection";
        el.className = "modal-details-card";
        anchor.parentNode.insertBefore(el, anchor);
        return el;
    }

    function cleanPersonName(name) {
        if (!name) return "-";
        const str = String(name).trim();
        if (!str.includes("@")) return str;
        const usernamePart = str.split("@")[0];
        const segments = usernamePart.split(/[._-]/).filter(Boolean);
        if (segments.length > 0) {
            return segments.map(s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()).join(" ");
        }
        return usernamePart;
    }

    function getResponsiblePersonInfo(doc) {
        if (!doc) return { name: "-", isCreator: false };

        // 1. ตรวจสอบว่ามีผู้รับมอบหมาย (Assignee) หรือไม่
        const rawAssigneeId = doc.assignee_id != null ? String(doc.assignee_id).trim() : "";
        const hasAssignee = rawAssigneeId && rawAssigneeId !== "null" && rawAssigneeId !== "undefined" && rawAssigneeId !== "0";

        if (hasAssignee) {
            const assigneeName = doc.assignee_full_name ||
                (doc.raw && doc.raw.assignee_full_name) ||
                doc.assignee_username ||
                (doc.raw && doc.raw.assignee_username);

            if (assigneeName) {
                return { name: cleanPersonName(assigneeName), isCreator: false, userId: rawAssigneeId, rawName: assigneeName };
            }
            // มี ID แต่ยังไม่ทราบชื่อ
            return { name: "ผู้ใช้ #" + rawAssigneeId, isCreator: false, userId: rawAssigneeId };
        }

        // 2. ถ้ายังไม่ถูกมอบหมาย ให้เป็นชื่อคนที่เพิ่มเอกสาร (Creator / Owner)
        const creatorName = doc.owner_full_name ||
            (doc.raw && doc.raw.owner_full_name) ||
            doc.owner_username ||
            doc.creator_username ||
            doc.created_by_name ||
            doc.created_by ||
            (doc.raw && (doc.raw.owner_username || doc.raw.creator_username));

        if (creatorName) {
            return { name: cleanPersonName(creatorName), isCreator: true, userId: doc.owner_id || (doc.raw && doc.raw.owner_id), rawName: creatorName };
        }

        const rawOwnerId = doc.owner_id != null ? String(doc.owner_id).trim() : "";
        if (rawOwnerId && rawOwnerId !== "null" && rawOwnerId !== "undefined" && rawOwnerId !== "0") {
            return { name: "ผู้ใช้ #" + rawOwnerId, isCreator: true, userId: rawOwnerId };
        }

        return { name: "ยังไม่มีการมอบหมาย", isCreator: false };
    }

    // #79 สรุปขั้นหัวหน้าสาขาของหนังสือราชการ (คำสั่งการ / เหตุผลส่งกลับล่าสุด)
    const REVIEW_STATE_LABELS = {
        SCREENING: "รอผู้รับผิดชอบเรื่องส่งให้หัวหน้าสาขา",
        PENDING: "รอหัวหน้าสาขาพิจารณา",
        RETURNED: "หัวหน้าสาขาส่งกลับ",
        DIRECTED: "หัวหน้าสาขาสั่งการแล้ว รอผู้รับผิดชอบเรื่องแจกจ่าย",
        DONE: "แจกจ่ายตามคำสั่งการแล้ว"
    };

    function isOfficialDoc(doc) {
        return Number(doc?.is_official || 0) === 1 || doc?.is_official === true;
    }

    function headReviewSummary(doc) {
        const review = doc.head_review;
        const rows = [["หนังสือราชการ", REVIEW_STATE_LABELS[doc.review_state] || doc.review_state || "-"]];
        if (review?.decision === "DIRECTED") {
            rows.push(["ผู้รับตามคำสั่งการ", review.assignee_name || "ผู้ใช้ #" + review.assignee_id]);
            if (review.note) rows.push(["หมายเหตุจากหัวหน้าสาขา", review.note]);
        } else if (review?.decision === "RETURNED") {
            rows.push(["เหตุผลที่ส่งกลับ", review.reason]);
        }
        if (review?.head_name) rows.push(["พิจารณาโดย", review.head_name]);
        return rows.map(([label, value]) =>
            '<div class="meta-item"><span class="meta-label">' + esc(label) +
            '</span><span class="meta-value">' + esc(value) + "</span></div>"
        ).join("");
    }

    function mountResubmit(doc, actionHost, opts) {
        actionHost.innerHTML = `
            <section class="assignment-action-panel">
                <h4>ส่งให้หัวหน้าสาขาพิจารณาใหม่</h4>
                <form>
                    <label>แก้ไขอะไรบ้าง <input name="note" type="text" required maxlength="2000"
                        placeholder="เช่น แนบเอกสารประกอบเพิ่มแล้ว"></label>
                    <button type="submit">ส่งใหม่</button>
                </form>
                <p data-assignment-message role="status" aria-live="polite"></p>
            </section>
        `;
        const form = actionHost.querySelector("form");
        const submit = form.querySelector("button");
        const message = actionHost.querySelector("[data-assignment-message]");
        form.addEventListener("submit", async event => {
            event.preventDefault();
            const note = form.elements.note.value.trim();
            if (submit.disabled) return;
            if (!note) {
                message.textContent = "กรุณาระบุว่าแก้ไขอะไรก่อนส่งใหม่";
                return;
            }
            submit.disabled = true;
            message.textContent = "กำลังส่งให้หัวหน้าสาขา…";
            try {
                const response = await window.apiFetch(
                    `${apiBase()}/documents/${encodeURIComponent(doc.id)}/resubmit`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ note })
                    });
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    if ((response.status === 401 || response.status === 403) && form.isConnected) opts.onDenied();
                    throw new Error(data.error || "ส่งใหม่ไม่สำเร็จ");
                }
                message.textContent = "ส่งให้หัวหน้าสาขาพิจารณาใหม่แล้ว";
                await opts.onDone("ส่งให้หัวหน้าสาขาพิจารณาใหม่แล้ว");
            } catch (error) {
                message.textContent = error.message;
                submit.disabled = false;
            }
        });
    }

    async function mount(doc, opts) {
        const section = ensureSection();
        if (!section || !doc) return;

        const info = getResponsiblePersonInfo(doc);

        section.innerHTML =
            '<div class="details-section-title"><span aria-hidden="true">👤</span> ผู้รับผิดชอบเอกสาร</div>' +
            '<div class="meta-item"><span class="meta-label">ผู้รับผิดชอบปัจจุบัน</span>' +
            '<span class="meta-value" id="assignCurrent">' +
            esc(info.name) +
            (info.isCreator ? ' <small style="font-size:12px;font-weight:normal;color:#6b7280;">(ผู้เพิ่มเอกสาร)</small>' : '') +
            '</span></div>';

        const official = isOfficialDoc(doc) && doc.review_state != null;
        if (official) section.insertAdjacentHTML("beforeend", headReviewSummary(doc));

        const { actionHost } = opts;
        if (!actionHost) return;

        // #79 หนังสือราชการ: แจกจ่ายได้เฉพาะหลังหัวหน้าสั่งการ และให้ผู้รับที่หัวหน้าเลือกเท่านั้น
        if (official && ["SCREENING", "PENDING"].includes(doc.review_state)) {
            if (doc.permissions?.assign === true) {
                actionHost.innerHTML = '<section class="assignment-action-panel"><h4>รอหัวหน้าสาขาพิจารณา</h4>' +
                    "<p>หนังสือราชการต้องให้หัวหน้าสาขาสั่งการก่อน จึงจะแจกจ่ายได้</p></section>";
            }
            return;
        }
        if (official && doc.review_state === "RETURNED") {
            if (doc.permissions?.resubmit === true) mountResubmit(doc, actionHost, opts);
            return;
        }
        if (doc.permissions?.assign !== true) return;

        const directedId = official && doc.review_state === "DIRECTED" && doc.head_review?.assignee_id != null
            ? String(doc.head_review.assignee_id) : null;
        const label = directedId ? "แจกจ่ายตามคำสั่งการ" : doc.assignee_id == null ? "มอบหมายเอกสาร" : "มอบหมายใหม่";
        actionHost.innerHTML = `
            <section class="assignment-action-panel">
                <h4>${label}</h4>
                <form>
                    <label>ผู้รับมอบหมาย <select name="assignee" required disabled>
                        <option value="">กำลังโหลดรายชื่อผู้รับมอบหมาย</option>
                    </select></label>
                    <label>หมายเหตุ <input name="remarks" type="text"></label>
                    <button type="submit" disabled>${label}</button>
                </form>
                <p data-assignment-message role="status" aria-live="polite"></p>
            </section>
        `;

        const form = actionHost.querySelector("form");
        const select = form.elements.assignee;
        const submit = form.querySelector("button");
        const message = actionHost.querySelector("[data-assignment-message]");
        const documentUrl = `${apiBase()}/documents/${encodeURIComponent(doc.id)}`;
        const allowedRoles = ["faculty_staff", "responsible_person"];

        try {
            const res = await window.apiFetch(`${apiBase()}/assignees?document_id=${encodeURIComponent(doc.id)}`);
            const result = await res.json().catch(() => ({}));
            if (!form.isConnected) return;
            if (res.status === 401 || res.status === 403) opts.onDenied();
            if (!res.ok) throw new Error(result.error || "โหลดรายชื่อผู้รับมอบหมายไม่สำเร็จ");

            const recipients = new Map();
            for (const user of result.data || []) {
                if (directedId && String(user.id) !== directedId) continue;
                if (allowedRoles.includes(user.role) && String(user.id) !== String(doc.assignee_id)) {
                    recipients.set(String(user.id), user.full_name || user.username);
                }
            }
            select.replaceChildren(new Option(recipients.size ? "เลือกผู้รับมอบหมาย" : "ไม่มีผู้รับมอบหมายที่เลือกได้", ""));
            for (const [id, name] of recipients) select.add(new Option(name, id));
            select.disabled = !recipients.size;
            if (directedId && recipients.has(directedId)) {
                // เลือกผู้รับตามคำสั่งการให้อัตโนมัติ (มีตัวเลือกเดียว)
                select.value = directedId;
                submit.disabled = false;
            }
            select.addEventListener("change", () => { submit.disabled = !recipients.has(select.value); });

            form.addEventListener("submit", async event => {
                event.preventDefault();
                if (submit.disabled || !recipients.has(select.value)) return;
                const assigneeId = select.value;
                submit.disabled = true;
                select.disabled = true;
                message.textContent = "กำลังบันทึกการมอบหมาย…";
                try {
                    const response = await window.apiFetch(`${documentUrl}/assign`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            assignee_id: assigneeId,
                            expected_assignee_id: doc.assignee_id ?? null,
                            remarks: form.elements.remarks.value
                        })
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok) {
                        if ((response.status === 401 || response.status === 403) && form.isConnected) opts.onDenied();
                        throw new Error(data.error || "บันทึกการมอบหมายไม่สำเร็จ");
                    }
                    const doneText = directedId ? "แจกจ่ายตามคำสั่งการสำเร็จ" : "บันทึกการมอบหมายสำเร็จ";
                    message.textContent = doneText;
                    await opts.onDone(doneText);
                } catch (error) {
                    message.textContent = error.message;
                    select.disabled = false;
                    submit.disabled = false;
                }
            });
        } catch (error) {
            message.textContent = error.message;
        }
    }

    window.DocuFlowAssignment = { mount };
})();

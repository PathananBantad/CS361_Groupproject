(() => {
    "use strict";

    // Keep the provisional Share Link API paths and response handling here.
    function managePath(documentId) {
        return `${window.resolveApiBaseUrl()}/documents/${encodeURIComponent(documentId)}/share-links`;
    }

    function publicRequest(token) {
        return fetch(`${window.resolveApiBaseUrl()}/shared/${encodeURIComponent(token)}`, {
            credentials: "omit",
            cache: "no-store",
            referrerPolicy: "no-referrer"
        });
    }

    async function readResponse(response) {
        const data = await response.json().catch(() => null);
        if (response.ok) return data;
        const error = new Error("ไม่สามารถดำเนินการเกี่ยวกับลิงก์แชร์ได้");
        error.status = response.status;
        throw error;
    }

    function message(error) {
        if (error.status === 410) return "ลิงก์นี้หมดอายุหรือถูกยกเลิกแล้ว กรุณาขอลิงก์ใหม่จากผู้ส่ง";
        if (error.status === 404) return "ไม่พบลิงก์นี้ กรุณาตรวจสอบลิงก์หรือขอลิงก์ใหม่จากผู้ส่ง";
        if (error.status === 429) return "เปิดลิงก์ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่";
        if (error.status === 401) return "กรุณาเข้าสู่ระบบอีกครั้ง";
        if (error.status === 403) return "คุณไม่มีสิทธิ์ดำเนินการนี้";
        return "ไม่สามารถดำเนินการเกี่ยวกับลิงก์แชร์ได้ กรุณาลองอีกครั้ง";
    }

    // Server เก็บแค่ hash ของ token จึงส่ง token ดิบกลับมาครั้งเดียวตอนสร้าง
    // เก็บ token ของลิงก์ที่สร้างจากเบราว์เซอร์นี้ไว้ใน localStorage (ตาม id ลิงก์) เพื่อให้เปิด modal ใหม่แล้วยังคัดลอกได้
    // ลบออกเมื่อยกเลิก หมดอายุ หรือไม่อยู่ในรายการของ server แล้ว; storage ใช้ไม่ได้ = กลับไปคัดลอกได้เฉพาะตอนสร้าง
    const TOKEN_STORE_KEY = "docuflow_share_link_tokens";

    function readTokenStore() {
        try {
            const parsed = JSON.parse(window.localStorage.getItem(TOKEN_STORE_KEY) || "{}");
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }

    function writeTokenStore(store) {
        try {
            window.localStorage.setItem(TOKEN_STORE_KEY, JSON.stringify(store));
        } catch {
            // private mode / storage ถูกปิด: ข้ามไป
        }
    }

    function isExpired(expiresAt) {
        const time = new Date(expiresAt).getTime();
        return Number.isFinite(time) && time <= Date.now();
    }

    function button(label, handler, variant = "btn-workflow-primary") {
        const element = document.createElement("button");
        element.type = "button";
        element.className = variant;
        element.textContent = label;
        element.addEventListener("click", handler);
        return element;
    }

    function textElement(tag, className, text) {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        return element;
    }

    function mount(host, doc) {
        if (!host) return;
        host.replaceChildren();
        // The document detail API grants this permission for the current viewer.
        if (doc.permissions?.share !== true) return;

        const section = document.createElement("section");
        section.className = "modal-workflow-card share-links-card";
        const heading = document.createElement("h3");
        heading.textContent = "ลิงก์แชร์เอกสาร";
        const status = document.createElement("p");
        status.className = "share-links-status";
        status.setAttribute("role", "status");
        const list = document.createElement("ul");
        list.className = "share-links-list";
        const links = new Map();
        const path = managePath(doc.id);
        let busy = false;

        function forgetToken(id) {
            const store = readTokenStore();
            if (!(String(id) in store)) return;
            delete store[String(id)];
            writeTokenStore(store);
        }

        function render() {
            list.replaceChildren();
            for (const link of links.values()) {
                const item = document.createElement("li");
                item.className = "share-link-item";
                const expiry = new Date(link.expires_at);
                const expiryText = Number.isFinite(expiry.getTime())
                    ? `หมดอายุ ${expiry.toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}`
                    : "ลิงก์แชร์";
                item.append(textElement("p", "share-link-expiry", expiryText));

                if (link.token) {
                    const url = new URL("shared.html", window.location.href);
                    url.searchParams.set("token", link.token);
                    const row = document.createElement("div");
                    row.className = "share-link-url-row";
                    const input = document.createElement("input");
                    input.type = "url";
                    input.readOnly = true;
                    input.className = "share-link-url";
                    input.setAttribute("aria-label", "ลิงก์แชร์เอกสาร");
                    input.value = url.href;
                    input.addEventListener("focus", () => input.select?.());
                    row.append(input, button("คัดลอก", () => run(async () => {
                        try {
                            await navigator.clipboard.writeText(input.value);
                            status.textContent = "คัดลอกลิงก์แล้ว";
                        } catch {
                            input.select?.();
                            status.textContent = "เลือกข้อความลิงก์แล้ว กรุณาคัดลอกด้วยแป้นพิมพ์";
                        }
                    }), "btn-share-copy"));
                    item.append(row);
                } else {
                    item.append(textElement("p", "share-link-hint",
                        "คัดลอกลิงก์นี้ได้เฉพาะในเบราว์เซอร์ที่สร้างไว้ หากต้องการส่งใหม่ให้สร้างลิงก์ใหม่"));
                }

                item.append(button("ยกเลิกลิงก์", () => run(async () => {
                    if (!window.confirm("ยกเลิกลิงก์แชร์นี้หรือไม่?")) return;
                    await readResponse(await window.apiFetch(`${window.resolveApiBaseUrl()}/share-links/${encodeURIComponent(link.id)}`, { method: "DELETE" }));
                    links.delete(String(link.id));
                    forgetToken(link.id);
                    render();
                    status.textContent = "ยกเลิกลิงก์แล้ว";
                }), "btn-share-revoke"));
                list.append(item);
            }
        }

        async function run(operation) {
            if (busy || !section.isConnected) return;
            busy = true;
            section.querySelectorAll("button").forEach(control => { control.disabled = true; });
            status.textContent = "";
            let denied = false;
            try {
                await operation();
            } catch (error) {
                denied = error.status === 401 || error.status === 403;
                if (denied) list.replaceChildren();
                status.textContent = message(error);
            } finally {
                busy = false;
                section.querySelectorAll("button").forEach(control => { control.disabled = denied; });
            }
        }

        const create = button("สร้างลิงก์", () => run(async () => {
            const link = await readResponse(await window.apiFetch(path, { method: "POST" }));
            if (link?.id == null || !link.token) throw new Error("Invalid share link");
            links.set(String(link.id), link);
            const store = readTokenStore();
            store[String(link.id)] = { token: link.token, expires_at: link.expires_at ?? null, document_id: doc.id };
            writeTokenStore(store);
            render();
            status.textContent = "สร้างลิงก์แล้ว";
        }));

        section.append(heading, create, status, list);
        host.append(section);
        void run(async () => {
            const data = await readResponse(await window.apiFetch(path, { cache: "no-store" }));
            if (!Array.isArray(data)) throw new Error("Invalid share link list");
            const store = readTokenStore();
            const activeIds = new Set();
            for (const link of data) {
                if (link?.id == null || link.revoked_at) continue;
                const id = String(link.id);
                activeIds.add(id);
                const saved = store[id];
                links.set(id, {
                    id: link.id,
                    expires_at: link.expires_at,
                    ...(saved?.token && !isExpired(link.expires_at) ? { token: saved.token } : {})
                });
            }
            // ล้าง token ของเอกสารนี้ที่ถูกยกเลิก/หมดอายุ/หายไปจาก server และของเอกสารอื่นที่หมดอายุแล้ว
            let changed = false;
            for (const [id, saved] of Object.entries(store)) {
                const sameDoc = String(saved?.document_id) === String(doc.id);
                if ((sameDoc && !activeIds.has(id)) || !saved?.token || isExpired(saved.expires_at)) {
                    delete store[id];
                    changed = true;
                }
            }
            if (changed) writeTokenStore(store);
            render();
        });
    }

    window.DocuFlowShareLinks = { mount, publicRequest, readResponse, message };
})();

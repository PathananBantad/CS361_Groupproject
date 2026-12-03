const PDF_JS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38";
const TESSERACT = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist";
const unreadableGlyphPattern = /[\uFFFD\u25A1\u25AF\u25FB\u25FC]/u;
const fieldLabels = {
    docNo: "เลขที่หนังสือ|เลขอ้างอิง|เลขที่เอกสาร|เลขที่|ที่|Ref(?:erence)?(?: No\\.?)?",
    subject: "เรื่อง|หัวเรื่อง|Subject",
    senderDept: "หน่วยงานผู้ส่ง|ส่วนราชการ|หน่วยงานต้นทาง|หน่วยงาน|Department",
    recipient: "เรียน|ถึง|ผู้รับ|Recipient|To",
    senderName: "ชื่อผู้ส่ง|ผู้ส่ง|ลงชื่อ|Sender|From",
    sendDate: "วันที่ออกหนังสือ|วันที่ส่ง(?:เอกสาร)?|ลงวันที่|วันที่|Date",
    deadline: "กำหนดส่ง|วันครบกำหนด|Due Date"
};
const months = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
];
const abbreviations = ["มค", "กพ", "มีค", "เมย", "พค", "มิย", "กค", "สค", "กย", "ตค", "พย", "ธค"];
const thaiDigits = "๐๑๒๓๔๕๖๗๘๙";

function asciiDigits(text) {
    return text.replace(/[๐-๙]/g, digit => String(thaiDigits.indexOf(digit)));
}

function documentDate(value) {
    const text = asciiDigits(value).replace(/(?:พ\.?\s*ศ\.?|ค\.?\s*ศ\.?)\s*/g, "");
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    const numeric = text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\b/);
    const thai = text.match(/^(\d{1,2})\s*([ก-๙.]+)\s*(\d{4})\b/u);
    let year, month, day;
    if (iso) [, year, month, day] = iso.map(Number);
    else if (numeric) [, day, month, year] = numeric.map(Number);
    else if (thai) {
        day = Number(thai[1]);
        year = Number(thai[3]);
        const name = thai[2].replace(/\./g, "");
        month = Math.max(months.indexOf(name), abbreviations.indexOf(name)) + 1;
    }
    if (year >= 2400) year -= 543;
    if (!month || !day || year < 1900 || year > 2200) return;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
        return date.toISOString().slice(0, 10);
    }
}

const organization = /^(?:มหาวิทยาลัย|คณะ|สำนักงาน|สำนัก|กรม|กระทรวง|โรงเรียน|โรงพยาบาล|บริษัท|ศูนย์|สถาบัน|เทศบาล|องค์การ)\s*\S/u;
const documentNumber = /^(?=.{2,60}$)(?=.*[0-9๐-๙])[\p{L}\p{M}\p{N}. /-]+$/u;
const labelPatterns = Object.fromEntries(Object.entries(fieldLabels).map(([key, labels]) => [
    key, new RegExp(`^(?:${labels})(?:\\s*[:：]\\s*|[ \\t]+|$)`, "iu")
]));

function hasUnreadableGlyph(value) {
    return typeof value === "string" && unreadableGlyphPattern.test(value);
}

export function mergeDocumentScanFields(pdfFields, ocrFields) {
    const merged = {};
    const warnings = [];
    const keys = new Set([...Object.keys(pdfFields), ...Object.keys(ocrFields)]);

    for (const key of keys) {
        const pdfValue = pdfFields[key];
        const ocrValue = ocrFields[key];
        if (pdfValue && !hasUnreadableGlyph(pdfValue)) {
            merged[key] = pdfValue;
        } else if (ocrValue && !hasUnreadableGlyph(ocrValue)) {
            merged[key] = ocrValue;
        } else if (pdfValue || ocrValue) {
            warnings.push(key);
        }
    }

    if (warnings.length) merged.warnings = warnings;
    return merged;
}

export function extractDocumentFields(text) {
    // Some PDF fonts map mai thanthakhat to a private-use glyph instead of Unicode.
    const lines = text.replace(/\uF884/gu, "\u0E4C").normalize("NFC").replace(/[\u200b-\u200d\ufeff]/g, "")
        .replace(/[ \t]+(?=(?:ส่วนราชการ|หน่วยงานผู้ส่ง|เลขที่หนังสือ|หัวเรื่อง|เรื่อง|เรียน)[ \t:：])/gu, "\n")
        .replace(/^(เรื่อง)(?=ขอ|แจ้ง|รายงาน|ประชาสัมพันธ์|เชิญ)/gmu, "$1 ")
        .split(/\r\n?|\n/u).map(line => line.trim()).filter(Boolean);
    const fields = {};
    let headingOrganization;
    let headingTitle;
    let afterRecipient = false;

    for (const [index, line] of lines.entries()) {
        const heading = index < 35 && !afterRecipient;
        for (const [key, pattern] of Object.entries(labelPatterns)) {
            if (fields[key] || (!heading && !["senderName", "deadline", "sendDate"].includes(key))) continue;
            const match = line.match(pattern);
            if (!match) continue;
            let value = line.slice(match[0].length).trim();
            if (!value && lines[index + 1] &&
                !Object.values(labelPatterns).some(next => next.test(lines[index + 1]))) {
                value = lines[index + 1];
            }
            value = value.split(/\s+(?:วันที่|ลงวันที่|เรียน|ส่วนราชการ|โทรศัพท์|โทรสาร|อีเมล|โทร)(?=\s|[:：.])/u)[0];
            if (key === "docNo" && !documentNumber.test(value)) continue;
            if (key === "senderName" && /^(?:_{2,}|\.{2,}|\(\s*\)|https?:)/i.test(value)) continue;
            if (key === "sendDate" && !heading &&
                !/^(?:ลงวันที่|วันที่ออกหนังสือ|วันที่ส่งเอกสาร)/u.test(line) &&
                !/ขอแสดงความ(?:นับถือ|เคารพ)/u.test(lines.slice(Math.max(0, index - 6), index).join("\n"))) continue;
            if (key === "sendDate" || key === "deadline") value = documentDate(value);
            if (value && value.length <= 250) fields[key] = value;
        }
        if (!fields.sendDate) {
            if (heading) fields.sendDate = documentDate(line);
            if (/^ผู้(?:รับผิดชอบ|ลงนาม)/u.test(line)) {
                const signedDate = line.match(/\sวันที่\s+(.+)$/u);
                if (signedDate) fields.sendDate = documentDate(signedDate[1]);
            }
        }
        if (labelPatterns.recipient.test(line)) afterRecipient = true;
        if (index >= 12 || !heading) continue;

        const issuer = line.replace(/^ประกาศ\s*/u, "");
        if (organization.test(issuer) && issuer.length < 100) {
            headingOrganization ??= issuer;
        }
        const title = line.match(/^(?:ประกาศ|หนังสือ|เอกสาร)?\s*(ขออนุมัติ.+|ขออนุญาต.+|ขอเชิญ.+|แจ้ง.+|รายงานผล.+|ประชาสัมพันธ์.+)$/u);
        if (title && title[1].length <= 140) headingTitle ??= title[1];
    }

    fields.senderDept ??= headingOrganization;
    fields.subject ??= headingTitle;
    const emails = new Set(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)?.map(email => email.toLowerCase()));
    const phones = new Set();
    for (const match of asciiDigits(text).matchAll(/(?:โทรศัพท์|โทร\.?|มือถือ|tel\.?|phone)\s*[:：]?\s*(\+?\d[\d ().-]{6,18}\d)/gi)) {
        const digits = match[1].replace(/[^\d+]/g, "");
        if (/^(?:0\d{8,9}|\+66\d{8,9})$/.test(digits)) phones.add(digits);
    }
    if (emails.size === 1) fields.senderContact = [...emails][0];
    else if (phones.size === 1) fields.senderContact = [...phones][0];

    const signature = text.match(/(?:ขอแสดงความนับถือ|ขอแสดงความเคารพ)[\s\S]{0,100}?\(([^()\n]{4,80})\)/u);
    if (!fields.senderName && signature && /^[\p{L}\p{M}.]+(?: +[\p{L}\p{M}.]+){1,5}$/u.test(signature[1].trim())) {
        fields.senderName = signature[1].trim();
    }

    const suggestedType = globalThis.DocuFlowSuggestDocumentType?.(fields.subject ?? "");
    if (suggestedType) fields.documentType = suggestedType;
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => Boolean(value)));
}

export function textFromPdfItems(items) {
    const runs = items.filter(item => item.str?.trim() && item.transform)
        .map(item => ({
            text: item.str,
            x: item.transform[4],
            y: item.transform[5],
            height: item.height || Math.abs(item.transform[3]) || 10,
            width: item.width || 0
        }))
        .sort((a, b) => b.y - a.y);
    const rows = [];
    for (const run of runs) {
        const row = rows.at(-1);
        if (!row || row[0].y - run.y > Math.max(2, run.height * 0.24)) rows.push([run]);
        else row.push(run);
    }
    return rows.map(row => {
        row.sort((a, b) => a.x - b.x);
        return row.reduce((line, run, index) => {
            if (!index) return run.text;
            const previous = row[index - 1];
            const gap = run.x - previous.x - previous.width;
            const separator = gap > run.height * 3 ? "\n" : gap > run.height * 0.16 ? " " : "";
            return line + separator + run.text;
        }, "");
    }).join("\n");
}

let tesseractLoading;

function loadTesseract() {
    tesseractLoading ??= new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = `${TESSERACT}/tesseract.min.js`;
        script.onload = () => {
            if (typeof window.Tesseract?.createWorker === "function") {
                resolve(window.Tesseract);
            } else {
                reject(new Error("Tesseract did not initialize"));
            }
        };
        script.onerror = () => reject(new Error("Could not load Tesseract from the CDN"));
        document.head.append(script);
    }).catch(error => {
        tesseractLoading = undefined;
        throw error;
    });
    return tesseractLoading;
}

async function recognizeImage(image, signal) {
    const { createWorker } = await loadTesseract();
    signal.throwIfAborted();
    const worker = await createWorker(["tha", "eng"], 1, {
        workerPath: `${TESSERACT}/worker.min.js`,
        corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0"
    });
    try {
        signal.throwIfAborted();
        const { data } = await worker.recognize(image, { rotateAuto: true });
        return extractDocumentFields(data.text);
    } finally {
        await worker.terminate();
    }
}

export async function readDocumentFields(file, extension, signal) {
    if (extension !== ".pdf") {
        return mergeDocumentScanFields({}, await recognizeImage(file, signal));
    }

    const pdfjs = await import(`${PDF_JS}/legacy/build/pdf.mjs`);
    signal.throwIfAborted();
    pdfjs.GlobalWorkerOptions.workerSrc = `${PDF_JS}/legacy/build/pdf.worker.mjs`;
    const data = await file.arrayBuffer();
    signal.throwIfAborted();
    const task = pdfjs.getDocument({
        data,
        isEvalSupported: false,
        cMapUrl: `${PDF_JS}/cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDF_JS}/standard_fonts/`
    });
    try {
        const pdf = await task.promise;
        const page = await pdf.getPage(1);
        const pages = [...new Set([1, 2, 3, pdf.numPages])].filter(number => number <= pdf.numPages);
        const textPages = [];
        for (const number of pages) {
            signal.throwIfAborted();
            try {
                const current = number === 1 ? page : await pdf.getPage(number);
                const { items } = await current.getTextContent();
                textPages.push(textFromPdfItems(items));
            } catch (error) {
                console.warn("DocuFlow: unable to read PDF text on page", number, error);
            }
        }
        const fields = extractDocumentFields(textPages.join("\n"));
        if (fields.docNo && fields.subject && fields.senderDept &&
            !Object.values(fields).some(hasUnreadableGlyph)) return fields;

        signal.throwIfAborted();
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 2400 / Math.max(size.width, size.height)) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        try {
            await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
            const scanned = await recognizeImage(canvas, signal);
            return mergeDocumentScanFields(fields, scanned);
        } catch (error) {
            if (signal.aborted || !Object.keys(fields).length) {
                throw new Error("อ่านหน้าแรกของ PDF ด้วย OCR ไม่สำเร็จ", { cause: error });
            }
            console.warn("DocuFlow OCR: using available PDF text", error);
            return mergeDocumentScanFields({}, fields);
        }
    } finally {
        await task.destroy();
    }
}

import assert from "node:assert/strict";
import test from "node:test";
import {
    extractDocumentFields,
    mergeDocumentScanFields
} from "../../frontend/js/register-document-scan.mjs";

test("normalizes private-use mai thanthakhat in scanned Thai text", () => {
    const fields = extractDocumentFields(
        "เรื่อง ขออนุมัติจัดซื้อเครื่องคอมพิวเตอร\uF884ทดแทนเครื่องเดิมที่ชำรุด"
    );

    assert.equal(fields.subject, "ขออนุมัติจัดซื้อเครื่องคอมพิวเตอร์ทดแทนเครื่องเดิมที่ชำรุด");
});

test("uses OCR text when PDF text extraction contains unreadable glyphs", () => {
    const fields = mergeDocumentScanFields(
        { subject: "ขออนุญาตให้□จัดกิจกรรม", docNo: "DOC-001" },
        { subject: "ขออนุญาตให้จัดกิจกรรม" }
    );

    assert.equal(fields.subject, "ขออนุญาตให้จัดกิจกรรม");
    assert.equal(fields.docNo, "DOC-001");
    assert.equal(fields.warnings, undefined);
});

test("omits unreadable scan fields and flags them for manual entry", () => {
    const fields = mergeDocumentScanFields(
        {},
        { subject: "ขออนุญาตให้□จัดกิจกรรม" }
    );

    assert.equal(fields.subject, undefined);
    assert.deepEqual(fields.warnings, ["subject"]);
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const configPath = path.join(__dirname, "../../frontend/js/document-type-suggestion-config.js");
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(configPath, "utf8"), context, { filename: configPath });

const suggestDocumentType = context.DocuFlowSuggestDocumentType;
const issueExamples = [
    ["ขออนุมัติจัดซื้อครุภัณฑ์", "ขออนุมัติ"],
    ["ขออนุญาตใช้ห้องประชุม", "ขออนุมัติ"],
    ["ขอเชิญเข้าร่วมกิจกรรม", "กำหนดการ/การนัดหมาย"],
    ["ประชุมหารือแผนงาน", "กำหนดการ/การนัดหมาย"],
    ["นัดหมายเข้าพบ", "กำหนดการ/การนัดหมาย"],
    ["แจ้งการเปลี่ยนแปลงเวลาให้บริการ", "แจ้งเพื่อทราบ"],
    ["ประกาศปิดสำนักงาน", "แจ้งเพื่อทราบ"],
    ["รายงานผลโครงการ", "รายงานผล"],
    ["มอบหมายหน้าที่เจ้าหน้าที่", "มอบหมายงาน"],
    ["แต่งตั้งคณะทำงาน", "มอบหมายงาน"],
    ["ประชาสัมพันธ์โครงการ", "ประชาสัมพันธ์"]
];

test("issue #81 sample subjects meet the 80% document-type accuracy target", () => {
    const correct = issueExamples.filter(([subject, expected]) =>
        suggestDocumentType(subject) === expected
    );

    assert.ok(
        correct.length / issueExamples.length >= 0.8,
        `Expected at least 80% accuracy; got ${correct.length}/${issueExamples.length}`
    );
    assert.equal(correct.length, issueExamples.length);
});

test("document-type suggestion leaves unrelated titles unchanged", () => {
    assert.equal(suggestDocumentType("เอกสารแนบประกอบการพิจารณา"), "");
});

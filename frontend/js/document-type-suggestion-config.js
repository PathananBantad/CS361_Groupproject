// Ordered from specific to broad so a title gets one consistent suggestion.
globalThis.DocuFlowDocumentTypeRules = [
    { type: "ขออนุมัติ", keywords: ["ขออนุมัติ", "ขออนุญาต"] },
    {
        type: "กำหนดการ/การนัดหมาย",
        keywords: ["ขอเชิญประชุม", "เชิญประชุม", "ประชุม", "สัมมนา", "กำหนดการ", "นัดหมาย"],
    },
    { type: "แจ้งเพื่อทราบ", keywords: ["แจ้งเพื่อทราบ", "แจ้งโครงการ"] },
    { type: "ประชาสัมพันธ์", keywords: ["ประชาสัมพันธ์", "ประกาศ"] },
    { type: "รายงานผล", keywords: ["รายงานผล", "รายงาน"] },
    { type: "มอบหมายงาน", keywords: ["มอบหมายงาน", "มอบหมาย"] },
];

globalThis.DocuFlowSuggestDocumentType = (subject) => {
    const text = String(subject ?? "").trim();
    return globalThis.DocuFlowDocumentTypeRules.find((rule) =>
        rule.keywords.some((keyword) => text.includes(keyword)),
    )?.type || "";
};

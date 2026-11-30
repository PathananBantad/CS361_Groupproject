// Ordered from specific to broad so a title gets one consistent suggestion.
globalThis.DocuFlowDocumentTypeRules = [
    { type: "ขออนุมัติ", keywords: ["ขออนุมัติ", "ขออนุญาต"] },
    {
        type: "กำหนดการ/การนัดหมาย",
        keywords: ["ขอเชิญประชุม", "เชิญประชุม", "ขอเชิญ", "ประชุม", "สัมมนา", "กำหนดการ", "นัดหมาย"],
    },
    { type: "มอบหมายงาน", keywords: ["มอบหมายงาน", "มอบหมาย", "แต่งตั้ง"] },
    { type: "รายงานผล", keywords: ["รายงานผล", "รายงาน"] },
    { type: "แจ้งเพื่อทราบ", keywords: ["แจ้งเพื่อทราบ", "แจ้งโครงการ", "แจ้ง", "ประกาศ"] },
    { type: "ประชาสัมพันธ์", keywords: ["ประชาสัมพันธ์"] },
];

globalThis.DocuFlowSuggestDocumentType = (subject) => {
    const text = String(subject ?? "").trim();
    return globalThis.DocuFlowDocumentTypeRules.find((rule) =>
        rule.keywords.some((keyword) => text.includes(keyword)),
    )?.type || "";
};

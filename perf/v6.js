import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const scenario = __ENV.PERF_SCENARIO || "";
const role = __ENV.PERF_ROLE || "";
const environment = __ENV.PERF_ENVIRONMENT || "";
const baseUrl = (__ENV.BASE_URL || "").replace(/\/+$/, "");
const fileSize = (__ENV.PERF_FILE_SIZE || "").toLowerCase();
const fileSizes = { "100kb": 100 * 1024, "1mb": 1024 * 1024, "5mb": 5 * 1024 * 1024 };
const inboxDocuments = __ENV.PERF_DOCUMENTS || "";
const vus = Number(__ENV.PERF_VUS || 0);
const duration = __ENV.PERF_DURATION || "";
const thinkTimeSeconds = Number(__ENV.PERF_THINK_TIME_SECONDS || 1);
const accessToken = role === "document_officer"
  ? __ENV.DOCUMENT_OFFICER_TOKEN
  : role === "faculty_staff"
    ? __ENV.FACULTY_STAFF_TOKEN
    : "";

const requestLatency = new Trend("docuflow_request_latency", true);
const responseBytes = new Trend("docuflow_response_bytes", true);
const requestErrors = new Counter("docuflow_request_errors");

const allowedScenarios = new Set(["inbox", "preview-file", "download-file"]);
if (!new Set(["dev", "staging"]).has(environment)) {
  throw new Error("PERF_ENVIRONMENT must be dev or staging; production is not permitted.");
}
if (!allowedScenarios.has(scenario)) {
  throw new Error("PERF_SCENARIO must be inbox, preview-file, or download-file.");
}
if (!new Set(["document_officer", "faculty_staff"]).has(role)) {
  throw new Error("PERF_ROLE must be document_officer or faculty_staff.");
}
if (!/^https:\/\//i.test(baseUrl)) {
  throw new Error("BASE_URL must be an HTTPS API base URL.");
}
if (!accessToken) {
  throw new Error(`Set the short-lived token variable for PERF_ROLE=${role}.`);
}
if (!Number.isInteger(vus) || ![1, 10, 50].includes(vus)) {
  throw new Error("PERF_VUS must be 1, 10, or 50.");
}
if (!duration || !Number.isFinite(thinkTimeSeconds) || thinkTimeSeconds < 0) {
  throw new Error("PERF_DURATION and a non-negative PERF_THINK_TIME_SECONDS are required.");
}

let targetUrl;
if (scenario === "inbox") {
  if (!["1000", "5000"].includes(inboxDocuments)) {
    throw new Error("PERF_DOCUMENTS must be 1000 or 5000 for inbox runs.");
  }
  targetUrl = `${baseUrl}/documents`;
} else {
  if (!fileSizes[fileSize]) {
    throw new Error("PERF_FILE_SIZE must be 100kb, 1mb, or 5mb for file runs.");
  }
  const docId = __ENV[`PERF_DOC_ID_${fileSize.toUpperCase()}`];
  if (!docId || !/^\d+$/.test(docId)) {
    throw new Error(`Set a synthetic numeric PERF_DOC_ID for ${fileSize}.`);
  }
  targetUrl = `${baseUrl}/documents/${docId}/${scenario}`;
}

export const options = {
  scenarios: {
    fixed_load: {
      executor: "constant-vus",
      vus,
      duration
    }
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"]
  },
  tags: {
    environment,
    scenario,
    role,
    ...(scenario === "inbox" ? { documents: inboxDocuments } : { file_size: fileSize })
  }
};

export default function () {
  const response = http.get(targetUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
    tags: { name: scenario === "inbox" ? "GET /api/documents" : `GET /api/documents/:id/${scenario}` },
    timeout: "60s"
  });

  const successful = check(response, {
    "status is 200": res => res.status === 200,
    "file content type is present": res => scenario === "inbox" || Boolean(res.headers["Content-Type"]),
    "file response is non-empty": res => scenario === "inbox" || (res.body && res.body.length > 0),
    "file response has expected byte length": res => {
      if (scenario === "inbox") return true;
      const actualBytes = Number(res.headers["Content-Length"] || res.body?.length || 0);
      return actualBytes === fileSizes[fileSize];
    }
  });
  if (!successful) requestErrors.add(1, { scenario, role });

  requestLatency.add(response.timings.duration, { scenario, role, file_size: fileSize || "na" });
  responseBytes.add(Number(response.headers["Content-Length"] || response.body?.length || 0), {
    scenario,
    role,
    file_size: fileSize || "na"
  });

  sleep(thinkTimeSeconds);
}

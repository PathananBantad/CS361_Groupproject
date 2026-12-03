import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const scenario = __ENV.PERF_SCENARIO || "";
const role = __ENV.PERF_ROLE || "";
const environment = __ENV.PERF_ENVIRONMENT || "";
const baseUrl = (__ENV.BASE_URL || "").replace(/\/+$/, "");
const fileSize = (__ENV.PERF_FILE_SIZE || "").toLowerCase();
const deliveryMode = (__ENV.PERF_DELIVERY || "streaming").toLowerCase();
const fileSizes = { "100kb": 100 * 1024, "1mb": 1024 * 1024, "5mb": 5 * 1024 * 1024, "7mb": 7 * 1024 * 1024 };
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
const fileOpenLatency = new Trend("docuflow_file_open_latency", true);
const urlApiLatency = new Trend("docuflow_url_api_latency", true);
const directS3Latency = new Trend("docuflow_direct_s3_download_latency", true);
const streamingLatency = new Trend("docuflow_authenticated_stream_latency", true);
const responseBytes = new Trend("docuflow_response_bytes", true);
const requestErrors = new Counter("docuflow_request_errors");

const allowedScenarios = new Set(["inbox", "preview-file", "download-file"]);
if (!new Set(["dev", "staging"]).has(environment)) {
  throw new Error("PERF_ENVIRONMENT must be dev or staging; production is not permitted.");
}
if (!allowedScenarios.has(scenario)) {
  throw new Error("PERF_SCENARIO must be inbox, preview-file, or download-file.");
}
if (scenario !== "inbox" && !new Set(["streaming", "presigned"]).has(deliveryMode)) {
  throw new Error("PERF_DELIVERY must be streaming or presigned for file runs.");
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
let urlApiEndpoint = "";
if (scenario === "inbox") {
  if (!["1000", "5000"].includes(inboxDocuments)) {
    throw new Error("PERF_DOCUMENTS must be 1000 or 5000 for inbox runs.");
  }
  targetUrl = `${baseUrl}/documents`;
} else {
  if (!fileSizes[fileSize]) {
    throw new Error("PERF_FILE_SIZE must be 100kb, 1mb, 5mb, or 7mb for file runs.");
  }
  const docId = __ENV[`PERF_DOC_ID_${fileSize.toUpperCase()}`];
  if (!docId || !/^\d+$/.test(docId)) {
    throw new Error(`Set a synthetic numeric PERF_DOC_ID for ${fileSize}.`);
  }
  targetUrl = `${baseUrl}/documents/${docId}/${scenario}`;
  const urlEndpoint = scenario === "preview-file" ? "preview-url" : "download-url";
  urlApiEndpoint = `${baseUrl}/documents/${docId}/${urlEndpoint}`;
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
    ...(scenario === "inbox" ? { documents: inboxDocuments } : { file_size: fileSize, delivery: deliveryMode })
  }
};

export default function () {
  const authHeaders = { Authorization: `Bearer ${accessToken}` };
  const metricTags = { scenario, role, file_size: fileSize || "na", delivery: deliveryMode };
  let response;
  let totalOpenMs = 0;

  if (scenario !== "inbox" && deliveryMode === "presigned") {
    const urlApiResponse = http.get(urlApiEndpoint, {
      headers: authHeaders,
      tags: { name: `GET /api/documents/:id/${scenario === "preview-file" ? "preview-url" : "download-url"}`, phase: "url-api", delivery: "presigned" },
      timeout: "60s"
    });
    urlApiLatency.add(urlApiResponse.timings.duration, metricTags);

    const urlIssued = check(urlApiResponse, {
      "URL API returns 200": res => res.status === 200,
      "URL API returns a file URL": res => {
        if (res.status !== 200) return false;
        try {
          const data = res.json();
          return Boolean(scenario === "preview-file" ? data.preview_url : data.download_url);
        } catch (_) {
          return false;
        }
      }
    });

    if (!urlIssued) {
      requestErrors.add(1, metricTags);
      sleep(thinkTimeSeconds);
      return;
    }

    const urlData = urlApiResponse.json();
    const fileUrl = scenario === "preview-file" ? urlData.preview_url : urlData.download_url;
    const isAuthenticatedFallback = fileUrl.startsWith("/");
    const resolvedFileUrl = isAuthenticatedFallback
      ? `${baseUrl.replace(/\/api$/, "")}${fileUrl}`
      : fileUrl;
    response = http.get(resolvedFileUrl, {
      headers: isAuthenticatedFallback ? authHeaders : {},
      tags: {
        name: isAuthenticatedFallback
          ? `GET /api/documents/:id/${scenario === "preview-file" ? "preview-file" : "download-file"}`
          : "GET S3 object using pre-signed URL",
        phase: isAuthenticatedFallback ? "authenticated-fallback" : "s3-download",
        delivery: isAuthenticatedFallback ? "authenticated-fallback" : "presigned"
      },
      timeout: "60s"
    });
    const transferMs = response.timings.duration;
    totalOpenMs = urlApiResponse.timings.duration + transferMs;
    if (isAuthenticatedFallback) streamingLatency.add(transferMs, { ...metricTags, delivery: "authenticated-fallback" });
    else directS3Latency.add(transferMs, metricTags);
  } else {
    response = http.get(targetUrl, {
      headers: authHeaders,
      tags: { name: scenario === "inbox" ? "GET /api/documents" : `GET /api/documents/:id/${scenario}`, phase: scenario === "inbox" ? "api" : "authenticated-stream", delivery: scenario === "inbox" ? "na" : "streaming" },
      timeout: "60s"
    });
    totalOpenMs = response.timings.duration;
    if (scenario !== "inbox") streamingLatency.add(response.timings.duration, metricTags);
  }
  
  if (response.status !== 200) {
  console.log(`API ERROR STATUS: ${response.status}`);
  console.log(`API ERROR BODY: ${String(response.body).slice(0, 500)}`);
}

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
  if (!successful) requestErrors.add(1, metricTags);

  requestLatency.add(totalOpenMs, metricTags);
  if (scenario !== "inbox") fileOpenLatency.add(totalOpenMs, metricTags);
  responseBytes.add(Number(response.headers["Content-Length"] || response.body?.length || 0), metricTags);

  sleep(thinkTimeSeconds);
}

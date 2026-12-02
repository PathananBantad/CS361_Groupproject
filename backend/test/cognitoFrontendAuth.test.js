const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const frontendAuthPath = path.resolve(__dirname, "../../frontend/js/cognito-config.js");
const frontendAuthSource = fs.readFileSync(frontendAuthPath, "utf8");

function createFrontendAuthContext(storageValues = {}) {
    const values = new Map(Object.entries(storageValues));
    const calls = [];
    const localStorage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
    const window = {
        DOCUFLOW_ENV: {},
        location: { hostname: "docuflow.example", origin: "https://docuflow.example" }
    };
    const context = {
        window,
        localStorage,
        sessionStorage: { removeItem() {} },
        Headers,
        Request,
        fetch: async (input, options) => {
            calls.push({ input, options });
            return { status: 200 };
        }
    };

    vm.runInNewContext(frontendAuthSource, context, { filename: frontendAuthPath });
    return { window, localStorage, calls };
}

test("ID-token storage entries are not returned as API auth tokens", () => {
    const { window } = createFrontendAuthContext({
        docuflow_id_token: "id-token-only",
        id_token: "legacy-id-token"
    });

    assert.equal(window.getDocuFlowAuthToken(), "");
});

test("apiFetch does not send an ID token when no access token is stored", async () => {
    const { window, calls } = createFrontendAuthContext({
        docuflow_id_token: "id-token-only",
        id_token: "legacy-id-token"
    });

    await window.apiFetch("https://api.example/api/documents");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.headers.get("Authorization"), null);
});

test("apiFetch sends the stored Cognito access token", async () => {
    const { window, calls } = createFrontendAuthContext({
        docuflow_access_token: "access-token",
        docuflow_id_token: "id-token"
    });

    assert.equal(window.getDocuFlowAuthToken(), "access-token");
    await window.apiFetch("https://api.example/api/documents");

    assert.equal(calls[0].options.headers.get("Authorization"), "Bearer access-token");
});

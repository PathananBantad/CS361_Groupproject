const { AsyncLocalStorage } = require("node:async_hooks");

const requestStorage = new AsyncLocalStorage();
const NS_PER_MS = 1e6;
const TRACKED_PATHS = new Set([
    "/api/documents",
    "/api/documents/:id/preview-file",
    "/api/documents/:id/download-file"
]);

function now() {
    return process.hrtime.bigint();
}

function elapsedMs(startedAt) {
    return Number(now() - startedAt) / NS_PER_MS;
}

function addDuration(bucket, durationMs) {
    const context = requestStorage.getStore();
    if (context) context[bucket] += durationMs;
}

function timeAsync(bucket, operation) {
    if (!requestStorage.getStore()) return operation();
    const startedAt = now();
    let result;
    try {
        result = operation();
    } catch (error) {
        addDuration(bucket, elapsedMs(startedAt));
        throw error;
    }
    return Promise.resolve(result).finally(() => {
        addDuration(bucket, elapsedMs(startedAt));
    });
}

function measureMiddleware(bucket, middleware) {
    return function measuredMiddleware(req, res, next) {
        if (!requestStorage.getStore()) return middleware(req, res, next);
        const startedAt = now();
        let recorded = false;
        const recordOnce = () => {
            if (recorded) return;
            recorded = true;
            addDuration(bucket, elapsedMs(startedAt));
        };
        const measuredNext = error => {
            recordOnce();
            return next(error);
        };

        try {
            const result = middleware(req, res, measuredNext);
            if (result && typeof result.then === "function") {
                return result.finally(recordOnce);
            }
            if (middleware.length < 3) recordOnce();
            return result;
        } catch (error) {
            recordOnce();
            throw error;
        }
    };
}

function normalizedRoute(pathname) {
    if (pathname === "/api/documents") return pathname;
    return pathname.replace(/\/\d+(?=\/|$)/g, "/:id");
}

function requestTimingMiddleware(req, res, next) {
    const enabled = process.env.PERF_TIMING_LOGS === "true";
    const route = normalizedRoute(req.path || "");
    if (!enabled || req.method !== "GET" || !TRACKED_PATHS.has(route)) return next();

    const context = { authMs: 0, dbMs: 0, s3Ms: 0, startedAt: now() };
    return requestStorage.run(context, () => {
        res.once("finish", () => {
            const record = {
                event: "docuflow_performance",
                method: req.method,
                route,
                status: res.statusCode,
                auth_ms: Number(context.authMs.toFixed(2)),
                db_ms: Number(context.dbMs.toFixed(2)),
                s3_ms: Number(context.s3Ms.toFixed(2)),
                total_ms: Number(elapsedMs(context.startedAt).toFixed(2))
            };
            console.info(JSON.stringify(record));
        });
        return next();
    });
}

module.exports = {
    addDuration,
    measureMiddleware,
    requestTimingMiddleware,
    timeAsync
};

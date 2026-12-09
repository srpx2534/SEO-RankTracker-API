// STAGE_11_8_4_2
"use strict";

const createAuthMiddleware = require(
    "../middleware/auth.middleware"
);

const { ApiError } = require(
    "../middleware/error.middleware"
);

const {
    parsePagination,
    successResponse
} = require("../utils/helpers");

const {
    createSearchRequest
} = require("../search/search.request");

const {
    SEARCH_DEFAULTS,
    SEARCH_LIMITS
} = require("../search/search.constants");

const JOB_ID_PATTERN =
    "^job_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$";

const JOB_STATES = [
    "PENDING",
    "RUNNING",
    "COMPLETED",
    "FAILED",
    "CANCELLED"
];

const idSchema = {
    type: "object",
    required: ["id"],
    properties: {
        id: {
            type: "string",
            pattern: JOB_ID_PATTERN
        }
    }
};

const {
    createPublicSearchResult
} = require("../search/search.api.result");

function publicJob(job) {

    return {
        id: job.id,
        state: job.state,

        payload: {
            keyword: job.payload.keyword,
            targetDomain: job.payload.targetDomain,
            maxPages: job.payload.maxPages,
            language: job.payload.language,
            country: job.payload.country,
            includeSubdomains:
                job.payload.includeSubdomains
        },

        result: createPublicSearchResult(job),

        error: job.state === "FAILED"
            ? {
                code: "TASK_FAILED",
                message: "Search task failed."
            }
            : null,

        attempts: job.attempts,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        durationMs: job.durationMs
    };
}

async function searchRoutes(app, options = {}) {

    const queue = options.queueService;

    const requiredMethods = [
        "enqueue",
        "getJob",
        "listJobs",
        "cancelJob",
        "removeJob",
        "getStatus",
        "run"
    ];

    if (
        !queue ||
        requiredMethods.some(
            method => typeof queue[method] !== "function"
        )
    ) {
        throw new TypeError(
            "Valid queue service is required."
        );
    }

    const authenticate = createAuthMiddleware({
        apiKey: options.apiKey
    });

    let activeRun = null;
    let browserProvisioning = Promise.resolve();
    let lastRunState = "IDLE";

    function findJob(id) {

        try {
            const job = queue.getJob(id);

            if (!job) {
                throw new ApiError(404);
            }

            return job;

        } catch (error) {

            if (error?.message === "Job not found.") {
                throw new ApiError(404);
            }

            throw error;
        }
    }

    app.addHook("onRequest", authenticate);

    app.post("/api/search", {

        schema: {
            body: {
                type: "object",
                additionalProperties: false,
                required: [
                    "keyword",
                    "targetDomain"
                ],

                properties: {

                    keyword: {
                        type: "string",
                        minLength: 1,
                        maxLength: SEARCH_LIMITS.maxKeywordLength
                    },

                    targetDomain: {
                        type: "string",
                        minLength: 1,
                        maxLength: 253
                    },

                    maxPages: {
                        type: "integer",
                        minimum: SEARCH_LIMITS.minPages,
                        maximum: SEARCH_LIMITS.maxPages,
                        default: SEARCH_DEFAULTS.maxPages
                    },

                    language: {
                        type: "string",
                        pattern: "^[a-z]{2}(?:-[A-Z]{2})?$",
                        default: SEARCH_DEFAULTS.language
                    },

                    country: {
                        type: "string",
                        pattern: "^[A-Z]{2}$",
                        default: SEARCH_DEFAULTS.country
                    },

                    includeSubdomains: {
                        type: "boolean",
                        default: SEARCH_DEFAULTS.includeSubdomains
                    }
                }
            }
        }

    }, async (request, reply) => {

        let searchRequest;

        try {

            searchRequest = createSearchRequest(
                request.body
            );

        } catch {

            throw new ApiError(422);
        }

        const status = queue.getStatus();

        if (status.closing) {
            throw new ApiError(503);
        }

        if (status.queue.remainingCapacity < 1) {
            throw new ApiError(429);
        }

        let job;

        try {

            job = queue.enqueue({
                type: "SEO_SEARCH",
                ...searchRequest
            });

        } catch (error) {

            if (
                error?.message ===
                "Queue capacity reached."
            ) {
                throw new ApiError(429);
            }

            throw error;
        }

        reply.code(202);

        // Ortak otomatik fingerprint tarayici yonetimi
        browserProvisioning = browserProvisioning.then(async () => {

            // Ayni anda gelen isteklerin kuyruğa eklenmesine
            // kisa bir zaman tanı.
            await new Promise(resolve => setTimeout(resolve, 100));

            const deadline = Date.now() + 180000;

            while (Date.now() < deadline) {

                const status = queue.getStatus();
                const pool = status.browsers.pool;

                const pending = status.queue.pending;

                const required = Math.min(
                    status.concurrency,
                    pending
                );

                if (pending === 0 || pool.available >= required) {
                    break;
                }

                if (pool.closing) {
                    throw new Error("Browser pool is closing.");
                }

                if (
                    pool.starting === 0 &&
                    pool.totalBrowsers < pool.maxBrowsers
                ) {

                    console.log(
                        "[Queue] Missing browser. Starting fingerprint browser..."
                    );

                    await options.browserManager.startBrowser();

                    console.log(
                        "[Queue] Fingerprint browser started."
                    );

                    continue;
                }

                await new Promise(resolve => setTimeout(resolve, 500));
            }

            const finalStatus = queue.getStatus();
            const finalPool = finalStatus.browsers.pool;

            const required = Math.min(
                finalStatus.concurrency,
                finalStatus.queue.pending
            );

            if (
                finalStatus.queue.pending > 0 &&
                finalPool.available < required
            ) {
                throw new Error(
                    "Insufficient browser capacity. Required: " +
                    required +
                    ", available: " +
                    finalPool.available
                );
            }

            if (
                finalStatus.queue.pending > 0 &&
                activeRun === null &&
                finalStatus.scheduler.state !== "RUNNING" &&
                finalStatus.scheduler.state !== "STOPPING"
            ) {

                console.log(
                    "[Queue] Browser capacity ready: " +
                    finalPool.available
                );

                const operation = queue.run();

                lastRunState = "RUNNING";

                activeRun = Promise.resolve(operation)
                    .then(summary => {

                        lastRunState = summary.stopped
                            ? "STOPPED"
                            : "COMPLETED";

                    })
                    .catch(error => {

                        lastRunState = "FAILED";

                        console.error(
                            "[Queue] Execution error:",
                            error.message
                        );

                    })
                    .finally(() => {

                        activeRun = null;

                    });

                console.log(
                    "[Queue] Queue execution started."
                );
            }

        }).catch(error => {

            console.error(
                "[Queue] Automatic browser provisioning failed:",
                error.message
            );

        });
        return successResponse(
            publicJob(job),
            request.id
        );
    });

    app.get("/api/search/:id", {

        schema: {
            params: idSchema
        }

    }, async request => {

        return successResponse(
            publicJob(findJob(request.params.id)),
            request.id
        );
    });

    app.get("/api/queue/jobs", {

        schema: {
            querystring: {
                type: "object",

                properties: {

                    state: {
                        type: "string",
                        enum: JOB_STATES
                    },

                    offset: {
                        type: "integer",
                        minimum: 0,
                        maximum: Number.MAX_SAFE_INTEGER,
                        default: 0
                    },

                    limit: {
                        type: "integer",
                        minimum: 1,
                        maximum: 1000,
                        default: 100
                    }
                }
            }
        }

    }, async request => {

        const { offset, limit } = parsePagination(
            request.query
        );

        const state = request.query.state ?? null;

        const items = queue.listJobs({
            state,
            offset,
            limit
        }).map(publicJob);

        const status = queue.getStatus().queue;

        const total = state
            ? status[state.toLowerCase()]
            : status.totalJobs;

        return successResponse({

            items,

            pagination: {
                offset,
                limit,
                total,
                returned: items.length,
                hasMore: offset + items.length < total
            },

            execution: {
                active: activeRun !== null,
                lastRunState
            }

        }, request.id);
    });

    app.post("/api/queue/run", async (request, reply) => {

        if (
            request.body !== undefined &&
            (
                !request.body ||
                typeof request.body !== "object" ||
                Array.isArray(request.body) ||
                Object.keys(request.body).length > 0
            )
        ) {
            throw new ApiError(422);
        }

        const status = queue.getStatus();

        if (status.closing) {
            throw new ApiError(503);
        }

        if (
            activeRun ||
            status.scheduler.state === "RUNNING" ||
            status.scheduler.state === "STOPPING"
        ) {
            throw new ApiError(409);
        }

        if (status.queue.pending === 0) {

            return successResponse({
                accepted: false,
                reason: "QUEUE_EMPTY"
            }, request.id);
        }

        const requiredBrowsers = Math.min(
            status.concurrency,
            status.queue.pending
        );

        // Tarayici yoksa otomatik baslat
        if (status.browsers.pool.available < requiredBrowsers && !status.browsers.pool.closing) {
            try {
                console.log("[Queue] Tarayici yok, otomatik baslatiliyor...");
                await options.browserManager.startBrowser();
                await new Promise(r => setTimeout(r, 1500));
            } catch (e) {
                console.error("[Queue] Otomatik tarayici baslatma hatasi:", e.message);
            }
        }

        const freshStatus = queue.getStatus();

        let currentAvailable = freshStatus.browsers.pool.available;
        if (false && currentAvailable < requiredBrowsers && !freshStatus.browsers.pool.closing) {
            console.log("[Queue] Tarayici yetersiz, yeniden baslatiliyor...");
            try {
                const browsers = await options.browserManager.listBrowsers();
                for (const b of browsers) {
                    const id = b.id || b.workerId;
                    if (id) await options.browserManager.stopBrowser(id).catch(() => {});
                }
                await new Promise(r => setTimeout(r, 1000));
                await options.browserManager.startBrowser();
                await new Promise(r => setTimeout(r, 2000));
            } catch (e) {
                console.error("[Queue] Restart hatasi:", e.message);
            }
            currentAvailable = queue.getStatus().browsers.pool.available;
        }

        if (currentAvailable < requiredBrowsers) {
            throw new ApiError(503);
        }

        let operation;

        try {
            operation = queue.run();
        } catch {
            throw new ApiError(503);
        }

        lastRunState = "RUNNING";

        activeRun = Promise.resolve(operation)

            .then(summary => {

                lastRunState = summary.stopped
                    ? "STOPPED"
                    : "COMPLETED";
            })

            .catch(() => {

                lastRunState = "FAILED";
            })

            .finally(() => {

                activeRun = null;
            });

        reply.code(202);
        // Otomatik tarayici baslat
        try {
            const browserStatus = options.browserManager.getStatus().pool;
            if (browserStatus.remainingCapacity > 0 && browserStatus.starting === 0) {
                console.log("[Queue] Tarayici yok, otomatik baslatiliyor...");
                options.browserManager.startBrowser()
                    .then(async () => {
                        console.log("[Queue] Tarayici baslatildi, hazir olmasi bekleniyor...");
                        for (let i = 1; i <= 30; i++) {
                            await new Promise(r => setTimeout(r, 1000));
                            try {
                                const st = queue.getStatus();
                                const av = st.browsers.pool.available;
                                const pd = st.queue.pending;
                                console.log("[Queue] Kontrol " + i + ": Available=" + av + ", Pending=" + pd);
                                if (av > 0 && pd > 0) {
                                    queue.run();
                                    console.log("[Queue] Kuyruk calistirildi.");
                                    break;
                                }
                            } catch (e) {
                                console.error("[Queue] Kontrol hatasi:", e.message);
                            }
                        }
                    })
                    .catch(err => {
                        console.error("[Queue] Tarayici baslatma hatasi:", err.message);
                    });
            }
        } catch (e) {
            console.error("[Queue] Tarayici kontrol hatasi:", e.message);
        }

        return successResponse({
            accepted: true,
            pendingJobs: status.queue.pending,
            concurrency: status.concurrency
        }, request.id);
    });

    app.post("/api/queue/jobs/:id/cancel", {

        schema: {
            params: idSchema
        }

    }, async request => {

        const job = findJob(request.params.id);

        if (job.state !== "PENDING") {
            throw new ApiError(409);
        }

        return successResponse(

            publicJob(queue.cancelJob(job.id)),

            request.id
        );
    });

    app.delete("/api/queue/jobs/:id", {

        schema: {
            params: idSchema
        }

    }, async request => {

        const job = findJob(request.params.id);

        if (
            job.state === "PENDING" ||
            job.state === "RUNNING"
        ) {
            throw new ApiError(409);
        }

        queue.removeJob(job.id);

        return successResponse({
            id: job.id,
            removed: true
        }, request.id);
    });
}

module.exports = searchRoutes;








"use strict";

const { performance } = require("node:perf_hooks");
const { createSearchRequest } = require("./search.request");
const { createSearchService } = require("./search.service");

const REQUEST_FIELDS = Object.freeze(["keyword","targetDomain","maxPages","language","country","includeSubdomains"]);
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

function validateIdentifier(value, prefix) {
    if (typeof value !== "string" || !new RegExp("^" + prefix + UUID_PATTERN + "$", "i").test(value)) {
        throw new TypeError("Invalid queue identifier.");
    }
    return value;
}

function normalizeQueueContext(context) {
    if (!context || typeof context !== "object") throw new TypeError("Invalid queue context.");
    const { attempt, retryAttempt, maxAttempts } = context;
    if (!Number.isSafeInteger(attempt) || attempt < 1 || !Number.isSafeInteger(retryAttempt) || retryAttempt < 1 || !Number.isSafeInteger(maxAttempts) || maxAttempts < retryAttempt || maxAttempts > 10) {
        throw new TypeError("Invalid queue attempt.");
    }
    return Object.freeze({
        jobId: validateIdentifier(context.jobId, "job_"),
        queueWorkerId: validateIdentifier(context.workerId, "queue_worker_"),
        browserWorkerId: validateIdentifier(context.browserWorkerId, "worker_"),
        attempt, retryAttempt, maxAttempts
    });
}

function normalizeQueuePayload(payload) {
    if (!payload || payload.type !== "SEO_SEARCH") throw new TypeError("Invalid search queue payload.");
    const request = {};
    for (const key of REQUEST_FIELDS) if (Object.hasOwn(payload, key)) request[key] = payload[key];
    return createSearchRequest(request);
}

function createSearchQueueHandler(options = {}) {
    const service = options.service ?? createSearchService();
    const pageProvider = options.pageProvider;
    if (typeof pageProvider !== "function") throw new TypeError("Page provider is required.");

    return async function searchQueueHandler(browserPage, payload, context) {
        const started = performance.now();
        const request = normalizeQueuePayload(payload);
        const queue = normalizeQueueContext(context);

        let processed;
        try {
            const pages = await pageProvider(request, browserPage, queue);
            processed = await service.processPages(request, browserPage, pages);
        } catch (err) {
            console.error("[Queue]", err.message);
            throw new Error("Search queue processing failed.");
        }

        const status = processed?.status || "OK";
        const result = processed?.result || { status, keyword: request.keyword, targetDomain: request.targetDomain, match: null };

        return Object.freeze({
            status,
            taskStatus: "PROCESSED",
            queue,
            search: processed || {},
            rankingVerified: Boolean(result.match),
            domainVerified: false,
            destinationUrlsVerified: false,
            scanComplete: false,
            liveNavigationPerformed: true,
            durationMs: Number((performance.now() - started).toFixed(3))
        });
    };
}

module.exports = { normalizeQueuePayload, normalizeQueueContext, createSearchQueueHandler };

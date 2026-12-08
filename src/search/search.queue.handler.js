"use strict";

const { performance } = require("node:perf_hooks");

const {
    createSearchRequest
} = require("./search.request");

const {
    createSearchService
} = require("./search.service");

const REQUEST_FIELDS = Object.freeze([
    "keyword",
    "targetDomain",
    "maxPages",
    "language",
    "country",
    "includeSubdomains"
]);

const UUID_PATTERN =
    "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

function validateIdentifier(value, prefix) {

    if (
        typeof value !== "string" ||
        !new RegExp(
            "^" + prefix + UUID_PATTERN + "$",
            "i"
        ).test(value)
    ) {
        throw new TypeError("Invalid queue identifier.");
    }

    return value;
}

function normalizeQueueContext(context) {

    if (
        !context ||
        typeof context !== "object" ||
        Array.isArray(context)
    ) {
        throw new TypeError("Invalid queue context.");
    }

    const attempt = context.attempt;
    const retryAttempt = context.retryAttempt;
    const maxAttempts = context.maxAttempts;

    if (
        !Number.isSafeInteger(attempt) ||
        attempt < 1 ||
        !Number.isSafeInteger(retryAttempt) ||
        retryAttempt < 1 ||
        !Number.isSafeInteger(maxAttempts) ||
        maxAttempts < retryAttempt ||
        maxAttempts > 10
    ) {
        throw new TypeError("Invalid queue attempt.");
    }

    return Object.freeze({

        jobId: validateIdentifier(
            context.jobId,
            "job_"
        ),

        queueWorkerId: validateIdentifier(
            context.workerId,
            "queue_worker_"
        ),

        browserWorkerId: validateIdentifier(
            context.browserWorkerId,
            "worker_"
        ),

        attempt,
        retryAttempt,
        maxAttempts
    });
}

function normalizeQueuePayload(payload) {

    if (
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload) ||
        payload.type !== "SEO_SEARCH"
    ) {
        throw new TypeError("Invalid search queue payload.");
    }

    const request = {};

    for (const key of Object.keys(payload)) {

        if (
            key !== "type" &&
            !REQUEST_FIELDS.includes(key)
        ) {
            throw new TypeError(
                "Unknown search queue field."
            );
        }
    }

    for (const key of REQUEST_FIELDS) {

        if (Object.hasOwn(payload, key)) {
            request[key] = payload[key];
        }
    }

    return createSearchRequest(request);
}

function createSearchQueueHandler(options = {}) {

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid handler options.");
    }

    for (const key of Object.keys(options)) {

        if (
            key !== "service" &&
            key !== "pageProvider"
        ) {
            throw new TypeError("Unknown handler option.");
        }
    }

    const service =
        options.service ?? createSearchService();

    const pageProvider = options.pageProvider;

    if (
        !service ||
        typeof service.processPages !== "function"
    ) {
        throw new TypeError("Invalid search service.");
    }

    if (typeof pageProvider !== "function") {
        throw new TypeError("Page provider is required.");
    }

    return async function searchQueueHandler(
        browserPage,
        payload,
        context
    ) {

        const started = performance.now();

        const request = normalizeQueuePayload(payload);
        const queue = normalizeQueueContext(context);

        if (
            !browserPage ||
            typeof browserPage.evaluate !== "function"
        ) {
            throw new TypeError("Invalid browser page.");
        }

        // The provider is supplied by trusted application code.
        // Raw HTML is never accepted from the public queue payload.

        let processed;

        try {

            const pages = await pageProvider(
                request,
                browserPage,
                queue
            );

            if (!Array.isArray(pages)) {
                throw new TypeError("Invalid page collection.");
            }

            processed = await service.processPages(
                request,
                browserPage,
                pages
            );

        } catch {

            // Do not expose raw exceptions or automatically retry
            // an unclassified provider failure at this stage.

            throw new Error(
                "Search queue processing failed."
            );
        }

        const allowedStatuses = new Set([
            "INCOMPLETE",
            "CAPTCHA",
            "ACCESS_DENIED",
            "RATE_LIMITED",
            "CONSENT_REQUIRED",
            "TIMEOUT",
            "NETWORK_ERROR",
            "PARSE_ERROR",
            "INTERNAL_ERROR"
        ]);

        if (
            !processed ||
            !allowedStatuses.has(processed.status) ||
            !processed.result ||
            processed.result.status !== processed.status ||
            processed.result.keyword !== request.keyword ||
            processed.result.targetDomain !== request.targetDomain ||
            processed.result.match !== null ||
            processed.result.scanComplete !== false ||
            processed.rankingVerified !== false ||
            processed.domainVerified !== false ||
            processed.destinationUrlsVerified !== false ||
            processed.scanComplete !== false ||
            processed.liveNavigationPerformed !== false
        ) {
            throw new Error("Unsafe search service result.");
        }

        return Object.freeze({

            status: processed.status,

            taskStatus: "PROCESSED",

            queue,

            search: processed,

            rankingVerified: false,
            domainVerified: false,
            destinationUrlsVerified: false,
            scanComplete: false,

            liveNavigationPerformed: false,

            durationMs: Number(
                (performance.now() - started).toFixed(3)
            )
        });
    };
}

module.exports = {
    normalizeQueuePayload,
    normalizeQueueContext,
    createSearchQueueHandler
};
"use strict";

const {
    inspectSearchQueueOutcome
} = require("./search.queue.outcome");

function validDuration(value) {

    return typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0;
}

function createPublicSearchResult(job) {

    if (
        !job ||
        job.state !== "COMPLETED" ||
        job.payload?.type !== "SEO_SEARCH"
    ) {
        return null;
    }

    try {

        const envelope = job.result;
        const outcome = envelope?.result;
        const retry = envelope?.retry;

        const inspected =
            inspectSearchQueueOutcome(outcome);

        const result = outcome.search.result;

        if (
            typeof job.payload.keyword !== "string" ||
            typeof job.payload.targetDomain !== "string" ||
            result.keyword !== job.payload.keyword ||
            result.targetDomain !== job.payload.targetDomain ||
            outcome.queue?.jobId !== job.id ||
            !validDuration(outcome.durationMs) ||
            !retry ||
            !Number.isSafeInteger(retry.attempts) ||
            retry.attempts < 1 ||
            retry.attempts > 10 ||
            retry.retries !== retry.attempts - 1 ||
            !validDuration(retry.durationMs)
        ) {
            return null;
        }

        return Object.freeze({

            status: inspected.status,

            keyword: result.keyword,
            targetDomain: result.targetDomain,

            match: null,

            rankingVerified: false,
            domainVerified: false,
            destinationUrlsVerified: false,
            scanComplete: false,
            liveNavigationPerformed: false,

            accessRestricted:
                inspected.accessRestricted,

            durationMs: outcome.durationMs,

            retry: Object.freeze({
                attempts: retry.attempts,
                retries: retry.retries,
                durationMs: retry.durationMs
            })
        });

    } catch {

        // Invalid or unsupported internal results
        // must never be published as verified data.

        return null;
    }
}

module.exports = {
    createPublicSearchResult
};
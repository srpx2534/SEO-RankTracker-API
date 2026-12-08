"use strict";

const TERMINAL_STATUSES = new Set([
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

const RESTRICTED_STATUSES = new Set([
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED"
]);

function inspectSearchQueueOutcome(outcome) {

    if (
        !outcome ||
        typeof outcome !== "object" ||
        Array.isArray(outcome) ||
        !TERMINAL_STATUSES.has(outcome.status) ||
        outcome.taskStatus !== "PROCESSED" ||
        outcome.rankingVerified !== false ||
        outcome.domainVerified !== false ||
        outcome.destinationUrlsVerified !== false ||
        outcome.scanComplete !== false ||
        outcome.liveNavigationPerformed !== false
    ) {
        throw new Error("Unsafe queue outcome.");
    }

    const search = outcome.search;
    const result = search?.result;

    if (
        !search ||
        !result ||
        search.status !== outcome.status ||
        result.status !== outcome.status ||
        result.match !== null ||
        result.scanComplete !== false ||
        result.endOfResultsVerified !== false ||
        search.rankingVerified !== false ||
        search.domainVerified !== false ||
        search.destinationUrlsVerified !== false ||
        search.scanComplete !== false ||
        search.liveNavigationPerformed !== false
    ) {
        throw new Error("Unsafe nested search outcome.");
    }

    return Object.freeze({
        status: outcome.status,
        terminal: true,
        accessRestricted:
            RESTRICTED_STATUSES.has(outcome.status),
        retryAuthorized: false,
        rankingVerified: false,
        scanComplete: false
    });
}

function createGuardedSearchHandler(handler) {

    if (typeof handler !== "function") {
        throw new TypeError("Search handler is required.");
    }

    return async function guardedSearchHandler(
        page,
        payload,
        context
    ) {

        const outcome = await handler(
            page,
            payload,
            context
        );

        inspectSearchQueueOutcome(outcome);

        return outcome;
    };
}

module.exports = {
    inspectSearchQueueOutcome,
    createGuardedSearchHandler
};
"use strict";

const TERMINAL_STATUSES = new Set([
    "OK",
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
        outcome.taskStatus !== "PROCESSED"
    ) {
        throw new Error("Unsafe queue outcome.");
    }

    return Object.freeze({
        status: outcome.status,
        terminal: true,
        accessRestricted: RESTRICTED_STATUSES.has(outcome.status),
        retryAuthorized: false,
        rankingVerified: Boolean(outcome.rankingVerified),
        scanComplete: false
    });
}

function createGuardedSearchHandler(handler) {
    if (typeof handler !== "function") {
        throw new TypeError("Search handler is required.");
    }

    return async function guardedSearchHandler(page, payload, context) {
        const outcome = await handler(page, payload, context);
        inspectSearchQueueOutcome(outcome);
        return outcome;
    };
}

module.exports = {
    inspectSearchQueueOutcome,
    createGuardedSearchHandler
};

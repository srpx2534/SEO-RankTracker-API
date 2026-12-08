"use strict";

const { performance } = require("node:perf_hooks");

const ERROR_STATUS = Object.freeze({

    CAPTCHA: "CAPTCHA",

    ACCESS_DENIED: "ACCESS_DENIED",

    RATE_LIMITED: "RATE_LIMITED",

    CONSENT_REQUIRED: "CONSENT_REQUIRED",

    TIMEOUT: "TIMEOUT",

    NETWORK_ERROR: "NETWORK_ERROR",

    PARSE_ERROR: "PARSE_ERROR",

    INCOMPLETE: "INCOMPLETE",

    INTERNAL_ERROR: "INTERNAL_ERROR"
});

const TRANSIENT_NETWORK_CODES = new Set([

    "ECONNRESET",

    "ECONNREFUSED",

    "EAI_AGAIN",

    "ENETUNREACH",

    "EHOSTUNREACH"
]);

const PERMANENT_NETWORK_CODES = new Set([

    "ENOTFOUND",

    "ERR_TLS_CERT_ALTNAME_INVALID",

    "CERT_HAS_EXPIRED",

    "SELF_SIGNED_CERT_IN_CHAIN",

    "DEPTH_ZERO_SELF_SIGNED_CERT"
]);

const BLOCKING_STATUSES = new Set([

    ERROR_STATUS.CAPTCHA,

    ERROR_STATUS.ACCESS_DENIED,

    ERROR_STATUS.RATE_LIMITED,

    ERROR_STATUS.CONSENT_REQUIRED
]);

const PUBLIC_MESSAGES = Object.freeze({

    CAPTCHA: "Search verification is required.",

    ACCESS_DENIED: "Search access was denied.",

    RATE_LIMITED: "Search request limit was reached.",

    CONSENT_REQUIRED: "Search consent is required.",

    TIMEOUT: "Search operation timed out.",

    NETWORK_ERROR: "Search connection failed.",

    PARSE_ERROR: "Search results could not be parsed.",

    INCOMPLETE: "Search operation is incomplete.",

    INTERNAL_ERROR: "An internal search error occurred."
});

function readField(input, field) {

    if (!input || typeof input !== "object") {
        return undefined;
    }

    try {
        return input[field];
    } catch {
        return undefined;
    }
}

function normalizeHttpStatus(value) {

    return Number.isInteger(value) &&
        value >= 100 &&
        value <= 599

        ? value

        : null;
}

function classifySearchError(input) {

    const started = performance.now();

    const code = readField(input, "code");

    const name = readField(input, "name");

    const suppliedStatus = readField(input, "status");

    const httpStatus = normalizeHttpStatus(
        readField(input, "httpStatus")
    );

    function result(status, reason, retryable = false) {

        return Object.freeze({

            status,

            reason,

            message: PUBLIC_MESSAGES[status],

            httpStatus,

            retryable,

            stopSearch: true,

            accessRestriction:
                BLOCKING_STATUSES.has(status),

            scanComplete: false,

            rankingVerified: false,

            destinationUrlsVerified: false,

            domainVerified: false,

            durationMs: Number(
                (performance.now() - started).toFixed(3)
            )
        });
    }

    // Access restrictions take priority over retryable errors.

    if (
        httpStatus === 429 ||
        code === "RATE_LIMITED" ||
        suppliedStatus === "RATE_LIMITED"
    ) {

        return result(
            ERROR_STATUS.RATE_LIMITED,
            "REQUEST_LIMIT_REACHED"
        );
    }

    if (
        [401, 403, 407, 451].includes(httpStatus) ||
        code === "ACCESS_DENIED" ||
        suppliedStatus === "ACCESS_DENIED"
    ) {

        return result(
            ERROR_STATUS.ACCESS_DENIED,
            "ACCESS_RESTRICTED"
        );
    }

    if (
        code === "CAPTCHA" ||
        suppliedStatus === "CAPTCHA"
    ) {

        return result(
            ERROR_STATUS.CAPTCHA,
            "VERIFICATION_REQUIRED"
        );
    }

    if (
        code === "CONSENT_REQUIRED" ||
        suppliedStatus === "CONSENT_REQUIRED"
    ) {

        return result(
            ERROR_STATUS.CONSENT_REQUIRED,
            "CONSENT_REQUIRED"
        );
    }

    if (
        code === "PARSE_ERROR" ||
        suppliedStatus === "PARSE_ERROR"
    ) {

        return result(
            ERROR_STATUS.PARSE_ERROR,
            "RESULT_PARSING_FAILED"
        );
    }

    if (
        code === "INCOMPLETE" ||
        suppliedStatus === "INCOMPLETE"
    ) {

        return result(
            ERROR_STATUS.INCOMPLETE,
            "SEARCH_INCOMPLETE"
        );
    }

    // Certificate and permanent DNS errors are not retried.

    if (PERMANENT_NETWORK_CODES.has(code)) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "PERMANENT_CONNECTION_FAILURE"
        );
    }

    if (
        httpStatus !== null &&
        httpStatus >= 400 &&
        httpStatus < 500 &&
        httpStatus !== 408
    ) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "HTTP_CLIENT_ERROR"
        );
    }

    if (
        httpStatus === 408 ||
        code === "ETIMEDOUT" ||
        code === "TIMEOUT" ||
        name === "TimeoutError" ||
        suppliedStatus === "TIMEOUT"
    ) {

        return result(
            ERROR_STATUS.TIMEOUT,
            "OPERATION_TIMEOUT",
            true
        );
    }

    if ([502, 503, 504].includes(httpStatus)) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "TEMPORARY_HTTP_FAILURE",
            true
        );
    }

    if (TRANSIENT_NETWORK_CODES.has(code)) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "TEMPORARY_CONNECTION_FAILURE",
            true
        );
    }

    if (
        httpStatus !== null &&
        httpStatus >= 500
    ) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "HTTP_SERVER_ERROR"
        );
    }

    if (
        code === "NETWORK_ERROR" ||
        suppliedStatus === "NETWORK_ERROR"
    ) {

        return result(
            ERROR_STATUS.NETWORK_ERROR,
            "UNCLASSIFIED_CONNECTION_FAILURE"
        );
    }

    return result(
        ERROR_STATUS.INTERNAL_ERROR,
        "UNCLASSIFIED_ERROR"
    );
}

module.exports = {

    ERROR_STATUS,

    classifySearchError
};
"use strict";

const { performance } = require("node:perf_hooks");

const {
    classifySearchError
} = require("./search.error");

const GOOGLE_HOSTS = new Set([
    "google.com",
    "www.google.com",
    "google.com.tr",
    "www.google.com.tr"
]);

const CONSENT_HOSTS = new Set([
    "consent.google.com",
    "consent.google.com.tr"
]);

const SIGNALS = [
    "captchaDetected",
    "consentDetected",
    "accessDeniedDetected",
    "rateLimitDetected",
    "resultsStructureRecognized",
    "emptyResultsRecognized"
];

function evaluateSearchPage(input) {

    const started = performance.now();

    let httpStatus = null;
    let finalHost = null;

    function result(status, reason, error = null) {

        const ready = status === "READY_FOR_PARSING";

        return Object.freeze({
            status,
            reason,
            httpStatus,
            finalHost,
            readyForParsing: ready,
            stopSearch: !ready,
            retryable: error?.retryable ?? false,
            accessRestriction:
                error?.accessRestriction ?? false,
            error,
            scanComplete: false,
            rankingVerified: false,
            domainVerified: false,
            destinationUrlsVerified: false,
            emptyResultsVerified: false,
            durationMs: Number(
                (performance.now() - started).toFixed(3)
            )
        });
    }

    function fail(code, reason) {

        const error = classifySearchError({
            code,
            httpStatus
        });

        return result(
            error.status,
            reason,
            error
        );
    }

    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        return fail(
            "INTERNAL_ERROR",
            "INVALID_PAGE_INPUT"
        );
    }

    if (
        Number.isInteger(input.httpStatus) &&
        input.httpStatus >= 100 &&
        input.httpStatus <= 599
    ) {
        httpStatus = input.httpStatus;
    }

    // Explicit HTTP restrictions always take priority.

    if (httpStatus === 429) {
        return fail(
            "RATE_LIMITED",
            "HTTP_RATE_LIMIT"
        );
    }

    if ([401, 403, 407, 451].includes(httpStatus)) {
        return fail(
            "ACCESS_DENIED",
            "HTTP_ACCESS_RESTRICTED"
        );
    }

    for (const key of SIGNALS) {
        if (
            input[key] !== undefined &&
            typeof input[key] !== "boolean"
        ) {
            return fail(
                "PARSE_ERROR",
                "INVALID_PAGE_SIGNAL"
            );
        }
    }

    if (input.rateLimitDetected === true) {
        return fail(
            "RATE_LIMITED",
            "PAGE_RATE_LIMIT"
        );
    }

    if (input.accessDeniedDetected === true) {
        return fail(
            "ACCESS_DENIED",
            "PAGE_ACCESS_RESTRICTED"
        );
    }

    if (input.captchaDetected === true) {
        return fail(
            "CAPTCHA",
            "PAGE_VERIFICATION_REQUIRED"
        );
    }

    if (input.consentDetected === true) {
        return fail(
            "CONSENT_REQUIRED",
            "PAGE_CONSENT_REQUIRED"
        );
    }

    if (httpStatus === null) {
        return fail(
            "INCOMPLETE",
            "HTTP_STATUS_UNAVAILABLE"
        );
    }

    let url;

    try {

        if (
            typeof input.finalUrl !== "string" ||
            !/^https:\/\//i.test(input.finalUrl) ||
            /[\s\\\u0000-\u001f\u007f]/u.test(
                input.finalUrl
            )
        ) {
            throw new Error("Invalid URL");
        }

        url = new URL(input.finalUrl);

        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password ||
            url.port
        ) {
            throw new Error("Unsupported URL");
        }

        finalHost = url.hostname;

    } catch {

        return fail(
            "PARSE_ERROR",
            "INVALID_FINAL_URL"
        );
    }

    if (CONSENT_HOSTS.has(finalHost)) {
        return fail(
            "CONSENT_REQUIRED",
            "CONSENT_PAGE_URL"
        );
    }

    if (!GOOGLE_HOSTS.has(finalHost)) {
        return fail(
            "ACCESS_DENIED",
            "UNEXPECTED_FINAL_HOST"
        );
    }

    if (
        url.pathname === "/sorry" ||
        url.pathname.startsWith("/sorry/")
    ) {
        return fail(
            "CAPTCHA",
            "VERIFICATION_PAGE_URL"
        );
    }

    if (httpStatus >= 400) {

        const error = classifySearchError({
            httpStatus
        });

        return result(
            error.status,
            "HTTP_RESPONSE_ERROR",
            error
        );
    }

    if (httpStatus !== 200) {
        return fail(
            "INCOMPLETE",
            "UNEXPECTED_HTTP_STATUS"
        );
    }

    if (url.pathname !== "/search") {
        return fail(
            "PARSE_ERROR",
            "UNEXPECTED_PAGE_PATH"
        );
    }

    if (
        typeof input.html !== "string" ||
        !input.html.trim()
    ) {
        return fail(
            "PARSE_ERROR",
            "EMPTY_OR_INVALID_HTML"
        );
    }

    if (
        input.resultsStructureRecognized === true &&
        input.emptyResultsRecognized === true
    ) {
        return fail(
            "PARSE_ERROR",
            "CONFLICTING_RESULT_SIGNALS"
        );
    }

    if (input.emptyResultsRecognized === true) {
        return fail(
            "INCOMPLETE",
            "EMPTY_RESULTS_UNCONFIRMED"
        );
    }

    if (input.resultsStructureRecognized !== true) {
        return fail(
            "PARSE_ERROR",
            "UNRECOGNIZED_PAGE_STRUCTURE"
        );
    }

    return result(
        "READY_FOR_PARSING",
        null
    );
}

module.exports = {
    evaluateSearchPage
};
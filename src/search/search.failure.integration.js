"use strict";

const { performance } = require("node:perf_hooks");

const {
    classifySearchError
} = require("./search.error");

const {
    evaluateSearchPage
} = require("./search.page.status");

const {
    normalizeOperationError
} = require("./search.timeout");

const {
    createSearchRequest
} = require("./search.request");

const {
    createSearchResult
} = require("./search.result");

const RETRY_POLICY = Object.freeze({
    maxAttempts: 3,
    baseDelayMs: 1000,
    maxDelayMs: 30000,
    minimumOperationBudgetMs: 1000
});

function integer(value, min, max, name) {

    if (
        !Number.isInteger(value) ||
        value < min ||
        value > max
    ) {
        throw new TypeError(`Invalid ${name}.`);
    }

    return value;
}

function validateContext(context = {}) {

    if (
        !context ||
        typeof context !== "object" ||
        Array.isArray(context)
    ) {
        throw new TypeError("Invalid context.");
    }

    const allowed = [
        "attempt",
        "remainingMs",
        "operationSettled",
        "cleanupConfirmed",
        "cancelled"
    ];

    for (const key of Object.keys(context)) {

        if (!allowed.includes(key)) {
            throw new TypeError("Unknown context field.");
        }
    }

    const attempt = integer(
        context.attempt ?? 1,
        1,
        RETRY_POLICY.maxAttempts,
        "attempt"
    );

    const remainingMs = integer(
        context.remainingMs ?? 0,
        0,
        600000,
        "remaining time"
    );

    for (const key of [
        "operationSettled",
        "cleanupConfirmed",
        "cancelled"
    ]) {

        if (
            context[key] !== undefined &&
            typeof context[key] !== "boolean"
        ) {
            throw new TypeError(`Invalid ${key}.`);
        }
    }

    return Object.freeze({
        attempt,
        remainingMs,
        operationSettled:
            context.operationSettled === true,
        cleanupConfirmed:
            context.cleanupConfirmed === true,
        cancelled:
            context.cancelled === true
    });
}

function decideFailureRetry(errorInput, context = {}) {

    const state = validateContext(context);

    const error = normalizeOperationError(errorInput);

    function result(allowed, reason, delayMs = null) {

        return Object.freeze({
            allowed,
            reason,
            delayMs,
            attempt: state.attempt,
            nextAttempt:
                allowed ? state.attempt + 1 : null,
            maxAttempts: RETRY_POLICY.maxAttempts,
            remainingMs: state.remainingMs,
            operationSettled: state.operationSettled,
            cleanupConfirmed: state.cleanupConfirmed,
            retryExecuted: false
        });
    }

    if (error.accessRestriction) {

        return result(
            false,
            "ACCESS_RESTRICTION"
        );
    }

    if (state.cancelled) {

        return result(
            false,
            "OPERATION_CANCELLED"
        );
    }

    if (!error.retryable) {

        return result(
            false,
            "NON_RETRYABLE_ERROR"
        );
    }

    if (!state.operationSettled) {

        return result(
            false,
            "OPERATION_NOT_SETTLED"
        );
    }

    if (!state.cleanupConfirmed) {

        return result(
            false,
            "CLEANUP_UNCONFIRMED"
        );
    }

    if (
        state.attempt >= RETRY_POLICY.maxAttempts
    ) {

        return result(
            false,
            "ATTEMPT_LIMIT_REACHED"
        );
    }

    const delayMs = Math.min(
        RETRY_POLICY.maxDelayMs,
        RETRY_POLICY.baseDelayMs *
            (2 ** (state.attempt - 1))
    );

    if (
        state.remainingMs <
        delayMs +
        RETRY_POLICY.minimumOperationBudgetMs
    ) {

        return result(
            false,
            "INSUFFICIENT_TIME_BUDGET"
        );
    }

    return result(
        true,
        "TEMPORARY_FAILURE",
        delayMs
    );
}

function buildFailureResult(
    requestInput,
    errorInput,
    context = {},
    durationMs = 0
) {

    const started = performance.now();

    const request = createSearchRequest(requestInput);

    if (
        !Number.isFinite(durationMs) ||
        durationMs < 0
    ) {
        throw new TypeError("Invalid duration.");
    }

    const state = validateContext(context);

    let error = normalizeOperationError(errorInput);

    if (
        state.cancelled &&
        !error.accessRestriction
    ) {

        error = classifySearchError({
            code: "INCOMPLETE"
        });
    }

    const retryDecision = decideFailureRetry(
        errorInput,
        state
    );

    const searchResult = createSearchResult(
        request,
        {
            status: error.status,
            pagesScanned: 0,
            organicResultsScanned: 0,
            scanComplete: false,
            endOfResultsVerified: false,
            match: null,
            history: [],
            durationMs: Math.ceil(durationMs)
        }
    );

    return Object.freeze({
        status: error.status,
        error,
        retryDecision,
        result: searchResult,
        rankingVerified: false,
        domainVerified: false,
        destinationUrlsVerified: false,
        scanComplete: false,
        retryExecuted: false,
        integrationDurationMs: Number(
            (performance.now() - started)
                .toFixed(3)
        )
    });
}

function integratePageFailure(
    requestInput,
    pageInput,
    context = {},
    durationMs = 0
) {

    const pageStatus = evaluateSearchPage(pageInput);

    if (pageStatus.readyForParsing) {

        return Object.freeze({
            status: "READY_FOR_PARSING",
            pageStatus,
            failure: null,
            rankingVerified: false,
            scanComplete: false,
            retryExecuted: false
        });
    }

    const failure = buildFailureResult(
        requestInput,
        {
            code: pageStatus.status,
            httpStatus: pageStatus.httpStatus
        },
        context,
        durationMs
    );

    return Object.freeze({
        status: failure.status,
        pageStatus,
        failure,
        rankingVerified: false,
        scanComplete: false,
        retryExecuted: false
    });
}

function integrateOperationFailure(
    requestInput,
    operationOutput,
    context = {}
) {

    if (
        !operationOutput ||
        typeof operationOutput !== "object" ||
        Array.isArray(operationOutput)
    ) {
        throw new TypeError(
            "Invalid operation output."
        );
    }

    if (
        operationOutput.status ===
        "OPERATION_COMPLETED"
    ) {

        return Object.freeze({
            status: "OPERATION_COMPLETED",
            failure: null,
            rankingVerified: false,
            scanComplete: false,
            retryExecuted: false
        });
    }

    const state = validateContext(context);

    const errorInput = {
        code: operationOutput.status,
        httpStatus:
            operationOutput.error?.httpStatus
    };

    // Preserve only recognized error reasons.

    if (
        operationOutput.error?.reason ===
        "TEMPORARY_CONNECTION_FAILURE"
    ) {
        errorInput.code = "ECONNRESET";
    }

    if (
        operationOutput.error?.reason ===
        "PERMANENT_CONNECTION_FAILURE"
    ) {
        errorInput.code = "ENOTFOUND";
    }

    if (
        operationOutput.error?.reason ===
        "TEMPORARY_HTTP_FAILURE" &&
        [502, 503, 504].includes(
            operationOutput.error?.httpStatus
        )
    ) {

        errorInput.httpStatus =
            operationOutput.error.httpStatus;
    }

    const effectiveContext = {
        ...state,

        operationSettled:
            state.operationSettled &&
            operationOutput.operationSettled === true,

        cancelled:
            state.cancelled ||
            operationOutput.cancelled === true
    };

    if (operationOutput.timedOut === true) {

        effectiveContext.operationSettled = false;
    }

    const failure = buildFailureResult(
        requestInput,
        errorInput,
        effectiveContext,
        operationOutput.durationMs ?? 0
    );

    return Object.freeze({
        status: failure.status,
        failure,
        rankingVerified: false,
        scanComplete: false,
        retryExecuted: false
    });
}

module.exports = {
    RETRY_POLICY,
    validateContext,
    decideFailureRetry,
    buildFailureResult,
    integratePageFailure,
    integrateOperationFailure
};
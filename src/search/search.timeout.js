"use strict";

const { performance } = require("node:perf_hooks");

const {
    classifySearchError
} = require("./search.error");

const TIMEOUT_LIMITS = Object.freeze({
    minimumMs: 1,
    maximumMs: 600000,
    defaultMs: 60000
});

function validateTimeout(value) {

    if (
        !Number.isInteger(value) ||
        value < TIMEOUT_LIMITS.minimumMs ||
        value > TIMEOUT_LIMITS.maximumMs
    ) {
        throw new TypeError("Invalid timeout.");
    }

    return value;
}

function createDeadline(
    timeoutMs = TIMEOUT_LIMITS.defaultMs
) {

    validateTimeout(timeoutMs);

    const started = performance.now();

    const deadline = started + timeoutMs;

    return Object.freeze({

        timeoutMs,

        elapsedMs() {
            return Math.max(
                0,
                performance.now() - started
            );
        },

        remainingMs() {
            return Math.max(
                0,
                Math.ceil(
                    deadline - performance.now()
                )
            );
        },

        expired() {
            return performance.now() >= deadline;
        }
    });
}

function normalizeOperationError(error) {

    const input = {};

    function read(object, key) {

        try {
            return object?.[key];
        } catch {
            return undefined;
        }
    }

    for (const key of [
        "code",
        "name",
        "status",
        "httpStatus"
    ]) {

        const value = read(error, key);

        if (value !== undefined) {
            input[key] = value;
        }
    }

    const cause = read(error, "cause");

    const causeCode = read(cause, "code");

    const causeStatus = read(cause, "status");

    const causeHttpStatus = read(
        cause,
        "httpStatus"
    );

    const primary = classifySearchError(input);

    const secondary = classifySearchError({
        code: causeCode,
        status: causeStatus,
        httpStatus: causeHttpStatus
    });

    if (primary.accessRestriction) {
        return primary;
    }

    if (secondary.accessRestriction) {
        return secondary;
    }

    if (
        secondary.reason ===
        "PERMANENT_CONNECTION_FAILURE"
    ) {
        return secondary;
    }

    if (
        primary.status === "INTERNAL_ERROR" &&
        secondary.status !== "INTERNAL_ERROR"
    ) {
        return secondary;
    }

    return primary;
}

async function executeWithTimeout(
    operation,
    options = {}
) {

    if (typeof operation !== "function") {
        throw new TypeError("Invalid operation.");
    }

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid options.");
    }

    for (const key of Object.keys(options)) {

        if (
            !["timeoutMs", "signal"].includes(key)
        ) {
            throw new TypeError("Unknown option.");
        }
    }

    const timeoutMs = validateTimeout(
        options.timeoutMs === undefined
            ? TIMEOUT_LIMITS.defaultMs
            : options.timeoutMs
    );

    const externalSignal = options.signal;

    if (
        externalSignal !== undefined &&
        !(externalSignal instanceof AbortSignal)
    ) {
        throw new TypeError("Invalid abort signal.");
    }

    const started = performance.now();

    const controller = new AbortController();

    let timer = null;

    let externalListener = null;

    let operationSettled = false;

    function result(
        status,
        value,
        error,
        timedOut = false,
        cancelled = false
    ) {

        return Object.freeze({

            status,

            value,

            error,

            timedOut,

            cancelled,

            retryable:
                !cancelled &&
                !timedOut &&
                operationSettled &&
                (error?.retryable ?? false),

            operationSettled,

            cancellationRequested:
                controller.signal.aborted,

            cleanupConfirmed: false,

            timeoutMs,

            durationMs: Number(
                (performance.now() - started)
                    .toFixed(3)
            ),

            rankingVerified: false,

            scanComplete: false
        });
    }

    if (externalSignal?.aborted) {

        controller.abort();

        return result(
            "INCOMPLETE",
            null,
            classifySearchError({
                code: "INCOMPLETE"
            }),
            false,
            true
        );
    }

    try {

        const interruption = new Promise(resolve => {

            timer = setTimeout(() => {

                resolve({
                    kind: "TIMEOUT"
                });

                controller.abort();

            }, timeoutMs);

            if (externalSignal) {

                externalListener = () => {

                    resolve({
                        kind: "CANCELLED"
                    });

                    controller.abort();
                };

                externalSignal.addEventListener(
                    "abort",
                    externalListener,
                    { once: true }
                );

                if (externalSignal.aborted) {
                    externalListener();
                }
            }
        });

        const execution = Promise.resolve()

            .then(() => {

                if (controller.signal.aborted) {
                    return undefined;
                }

                return operation(controller.signal);
            })

            .then(

                value => {

                    operationSettled = true;

                    return {
                        kind: "SUCCESS",
                        value
                    };
                },

                error => {

                    operationSettled = true;

                    return {
                        kind: "ERROR",
                        error
                    };
                }
            );

        const outcome = await Promise.race([
            interruption,
            execution
        ]);

        if (outcome.kind === "TIMEOUT") {

            return result(
                "TIMEOUT",
                null,
                classifySearchError({
                    code: "TIMEOUT"
                }),
                true
            );
        }

        if (outcome.kind === "CANCELLED") {

            return result(
                "INCOMPLETE",
                null,
                classifySearchError({
                    code: "INCOMPLETE"
                }),
                false,
                true
            );
        }

        if (outcome.kind === "ERROR") {

            const error = normalizeOperationError(
                outcome.error
            );

            return result(
                error.status,
                null,
                error
            );
        }

        if (
            performance.now() - started >= timeoutMs
        ) {

            controller.abort();

            return result(
                "TIMEOUT",
                null,
                classifySearchError({
                    code: "TIMEOUT"
                }),
                true
            );
        }

        return result(
            "OPERATION_COMPLETED",
            outcome.value,
            null
        );

    } finally {

        if (timer !== null) {
            clearTimeout(timer);
        }

        if (
            externalSignal &&
            externalListener
        ) {

            externalSignal.removeEventListener(
                "abort",
                externalListener
            );
        }
    }
}

module.exports = {

    TIMEOUT_LIMITS,

    validateTimeout,

    createDeadline,

    normalizeOperationError,

    executeWithTimeout
};
"use strict";

const { performance } = require("node:perf_hooks");

const DEFAULT_TOTAL_MS = 60000;
const MAX_TOTAL_MS = 600000;
const MIN_OPERATION_MS = 1000;

function validateInteger(value, min, max, name) {

    if (
        !Number.isSafeInteger(value) ||
        value < min ||
        value > max
    ) {
        throw new RangeError(`Invalid ${name}.`);
    }

    return value;
}

function createSearchBudget(options = {}) {

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid budget options.");
    }

    const allowed = [
        "totalMs",
        "minimumOperationMs",
        "clock"
    ];

    for (const key of Object.keys(options)) {
        if (!allowed.includes(key)) {
            throw new TypeError("Unknown budget option.");
        }
    }

    const totalMs = validateInteger(
        options.totalMs ?? DEFAULT_TOTAL_MS,
        1,
        MAX_TOTAL_MS,
        "total budget"
    );

    const minimumOperationMs = validateInteger(
        options.minimumOperationMs ?? MIN_OPERATION_MS,
        1,
        totalMs,
        "minimum operation budget"
    );

    const clock = options.clock ?? (() => performance.now());

    if (typeof clock !== "function") {
        throw new TypeError("Invalid clock.");
    }

    function readClock() {

        const value = clock();

        if (
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            value < 0 ||
            value > Number.MAX_SAFE_INTEGER
        ) {
            throw new Error("Invalid clock value.");
        }

        return value;
    }

    const startedAt = readClock();

    let lastObserved = startedAt;
    let cancelled = false;

    function snapshot() {

        const current = readClock();

        if (current < lastObserved) {
            throw new Error("Non-monotonic clock.");
        }

        lastObserved = current;

        const elapsedMs = Math.ceil(
            current - startedAt
        );

        const remainingMs = Math.max(
            0,
            totalMs - elapsedMs
        );

        return Object.freeze({
            totalMs,
            elapsedMs,
            remainingMs,
            minimumOperationMs,
            expired: remainingMs === 0,
            cancelled,
            canStartOperation:
                !cancelled &&
                remainingMs >= minimumOperationMs
        });
    }

    function cancel() {

        cancelled = true;

        return snapshot();
    }

    function checkOperation(
        requiredMs = minimumOperationMs
    ) {

        validateInteger(
            requiredMs,
            1,
            MAX_TOTAL_MS,
            "required operation time"
        );

        const state = snapshot();

        const allowed =
            !state.cancelled &&
            state.remainingMs >= Math.max(
                requiredMs,
                minimumOperationMs
            );

        const reason = state.cancelled
            ? "OPERATION_CANCELLED"
            : state.expired
                ? "BUDGET_EXPIRED"
                : allowed
                    ? "BUDGET_AVAILABLE"
                    : "INSUFFICIENT_BUDGET";

        return Object.freeze({
            allowed,
            reason,
            requiredMs,
            remainingMs: state.remainingMs,
            cancelled: state.cancelled
        });
    }

    return Object.freeze({
        snapshot,
        cancel,
        checkOperation
    });
}

module.exports = {
    createSearchBudget,
    DEFAULT_TOTAL_MS,
    MAX_TOTAL_MS,
    MIN_OPERATION_MS
};
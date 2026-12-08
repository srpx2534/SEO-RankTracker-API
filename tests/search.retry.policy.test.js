"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const QueueRetry = require("../src/queue/queue.retry");

const {
    decideFailureRetry
} = require("../src/search/search.failure.integration");

let passed = 0;
let total = 0;

function test(name, operation) {

    total++;

    try {
        operation();
        passed++;
        console.log(`[OK] ${name}`);
    } catch (error) {
        console.error(`[FAIL] ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}

const context = Object.freeze({
    attempt: 1,
    remainingMs: 60000,
    operationSettled: true,
    cleanupConfirmed: true,
    cancelled: false
});

const queueRetry = new QueueRetry();

const restrictions = [
    { code: "CAPTCHA" },
    { code: "ACCESS_DENIED" },
    { code: "RATE_LIMITED" },
    { code: "CONSENT_REQUIRED" },
    { statusCode: 401 },
    { statusCode: 403 },
    { statusCode: 407 },
    { statusCode: 429 },
    { statusCode: 451 }
];

for (const error of restrictions) {

    test("Queue restriction denied", () => {
        assert.equal(
            queueRetry.classifyError(error).retryable,
            false
        );
    });

    test("Search restriction denied", () => {

        const result = decideFailureRetry({
            ...error,
            httpStatus: error.statusCode
        }, context);

        assert.equal(result.allowed, false);
        assert.equal(result.retryExecuted, false);
    });
}

const temporaryErrors = [
    "ETIMEDOUT",
    "ECONNRESET",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "ENETUNREACH",
    "EHOSTUNREACH",
    "TIMEOUT"
];

for (const code of temporaryErrors) {

    test(`Queue temporary error: ${code}`, () => {
        assert.equal(
            queueRetry.classifyError({ code }).retryable,
            true
        );
    });

    test(`Search temporary error: ${code}`, () => {

        const result = decideFailureRetry(
            { code },
            context
        );

        assert.equal(result.allowed, true);
        assert.equal(result.retryExecuted, false);
    });
}

for (const status of [408, 502, 503, 504]) {

    test(`Queue HTTP ${status}`, () => {

        assert.equal(
            queueRetry.classifyError({
                statusCode: status
            }).retryable,
            true
        );
    });

    test(`Search HTTP ${status}`, () => {

        const result = decideFailureRetry({
            httpStatus: status
        }, context);

        assert.equal(result.allowed, true);
    });
}

for (const code of [
    "ENOTFOUND",
    "CERT_HAS_EXPIRED",
    "SELF_SIGNED_CERT_IN_CHAIN",
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "PARSE_ERROR",
    "INTERNAL_ERROR",
    "UNKNOWN_ERROR"
]) {

    test(`Permanent error: ${code}`, () => {

        assert.equal(
            queueRetry.classifyError({ code }).retryable,
            false
        );

        assert.equal(
            decideFailureRetry({ code }, context).allowed,
            false
        );
    });
}

for (const state of [
    { operationSettled: false },
    { cleanupConfirmed: false },
    { cancelled: true },
    { remainingMs: 0 },
    { attempt: 3 }
]) {

    test("Unsafe retry context denied", () => {

        const result = decideFailureRetry(
            { code: "ECONNRESET" },
            { ...context, ...state }
        );

        assert.equal(result.allowed, false);
        assert.equal(result.retryExecuted, false);
    });
}

test("Restriction overrides temporary error", () => {

    const result = queueRetry.classifyError({
        code: "ECONNRESET",
        statusCode: 429
    });

    assert.equal(result.retryable, false);
});

test("Retry decision is immutable", () => {

    const result = decideFailureRetry(
        { code: "ECONNRESET" },
        context
    );

    assert.ok(Object.isFrozen(result));
});

test("Retry decision does not execute retry", () => {

    const result = decideFailureRetry(
        { code: "TIMEOUT" },
        context
    );

    assert.equal(result.retryExecuted, false);
});

const started = performance.now();

let allowed = 0;
let denied = 0;
let unsafeResults = 0;

test("100000 local policy evaluations", () => {

    for (let i = 0; i < 100000; i++) {

        const temporary = i % 2 === 0;

        const error = temporary
            ? { code: "ECONNRESET" }
            : { code: "CAPTCHA" };

        const result = decideFailureRetry(
            error,
            context
        );

        if (result.allowed) {
            allowed++;
        } else {
            denied++;
        }

        if (
            result.allowed !== temporary ||
            result.retryExecuted !== false
        ) {
            unsafeResults++;
        }
    }

    assert.equal(allowed, 50000);
    assert.equal(denied, 50000);
    assert.equal(unsafeResults, 0);
});

console.log("CAPACITY_JSON=" + JSON.stringify({
    evaluations: 100000,
    allowed,
    denied,
    unsafeResults,
    retriesExecuted: 0,
    durationMs: Number(
        (performance.now() - started).toFixed(3)
    )
}));

console.log(`TEST_RESULT=${passed}/${total}`);

if (passed !== total) {
    process.exitCode = 1;
}
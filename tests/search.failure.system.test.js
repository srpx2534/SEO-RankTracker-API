"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { setTimeout: sleep } = require("node:timers/promises");

const {
    classifySearchError
} = require("../src/search/search.error");

const {
    evaluateSearchPage
} = require("../src/search/search.page.status");

const {
    executeWithTimeout,
    createDeadline
} = require("../src/search/search.timeout");

const {
    decideFailureRetry,
    buildFailureResult,
    integratePageFailure,
    integrateOperationFailure
} = require("../src/search/search.failure.integration");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const request = Object.freeze({
    keyword: "local system test",
    targetDomain: "example.com",
    maxPages: 10
});

function context(overrides = {}) {
    return {
        attempt: 1,
        remainingMs: 60000,
        operationSettled: true,
        cleanupConfirmed: true,
        cancelled: false,
        ...overrides
    };
}

function page(overrides = {}) {
    return {
        httpStatus: 200,
        finalUrl:
            "https://www.google.com/search?q=local-test",
        html: "<html>Local test fixture</html>",
        captchaDetected: false,
        consentDetected: false,
        accessDeniedDetected: false,
        rateLimitDetected: false,
        resultsStructureRecognized: true,
        emptyResultsRecognized: false,
        ...overrides
    };
}

function assertFailure(output, status) {

    assert.equal(output.status, status);
    assert.equal(output.result.status, status);

    assert.equal(output.result.match, null);
    assert.equal(output.result.scanComplete, false);
    assert.equal(output.result.endOfResultsVerified, false);

    assert.equal(output.result.pagesScanned, 0);
    assert.equal(output.result.organicResultsScanned, 0);

    assert.deepEqual(output.result.history, []);

    assert.equal(output.rankingVerified, false);
    assert.equal(output.domainVerified, false);
    assert.equal(output.destinationUrlsVerified, false);
    assert.equal(output.retryExecuted, false);

    assert.ok(
        Number.isInteger(output.result.durationMs)
    );

    assert.ok(output.result.durationMs >= 0);

    assert.notEqual(output.status, "FOUND");
    assert.notEqual(output.status, "NOT_FOUND");
}

function assertRestriction(output, status) {

    assertFailure(output, status);

    assert.equal(
        output.error.accessRestriction,
        true
    );

    assert.equal(
        output.retryDecision.allowed,
        false
    );

    assert.equal(
        output.retryDecision.nextAttempt,
        null
    );

    assert.equal(
        output.retryDecision.delayMs,
        null
    );
}

// ==================================================
// GROUP 1: HTTP AND PAGE INTEGRATION - 16 TESTS
// ==================================================

const pageCases = [
    {
        name: "HTTP 401",
        input: { httpStatus: 401 },
        status: "ACCESS_DENIED",
        retry: false
    },
    {
        name: "HTTP 403",
        input: { httpStatus: 403 },
        status: "ACCESS_DENIED",
        retry: false
    },
    {
        name: "HTTP 407",
        input: { httpStatus: 407 },
        status: "ACCESS_DENIED",
        retry: false
    },
    {
        name: "HTTP 451",
        input: { httpStatus: 451 },
        status: "ACCESS_DENIED",
        retry: false
    },
    {
        name: "HTTP 429",
        input: { httpStatus: 429 },
        status: "RATE_LIMITED",
        retry: false
    },
    {
        name: "HTTP 502",
        input: { httpStatus: 502 },
        status: "NETWORK_ERROR",
        retry: true
    },
    {
        name: "HTTP 503",
        input: { httpStatus: 503 },
        status: "NETWORK_ERROR",
        retry: true
    },
    {
        name: "HTTP 504",
        input: { httpStatus: 504 },
        status: "NETWORK_ERROR",
        retry: true
    },
    {
        name: "CAPTCHA signal",
        input: { captchaDetected: true },
        status: "CAPTCHA",
        retry: false
    },
    {
        name: "Consent signal",
        input: { consentDetected: true },
        status: "CONSENT_REQUIRED",
        retry: false
    },
    {
        name: "Verification page",
        input: {
            finalUrl:
                "https://www.google.com/sorry/index"
        },
        status: "CAPTCHA",
        retry: false
    },
    {
        name: "Unexpected host",
        input: {
            finalUrl:
                "https://example.com/search"
        },
        status: "ACCESS_DENIED",
        retry: false
    },
    {
        name: "Empty HTML",
        input: { html: "" },
        status: "PARSE_ERROR",
        retry: false
    },
    {
        name: "Unknown structure",
        input: {
            resultsStructureRecognized: false
        },
        status: "PARSE_ERROR",
        retry: false
    },
    {
        name: "Unconfirmed empty results",
        input: {
            resultsStructureRecognized: false,
            emptyResultsRecognized: true
        },
        status: "INCOMPLETE",
        retry: false
    },
    {
        name: "Conflicting result signals",
        input: {
            emptyResultsRecognized: true
        },
        status: "PARSE_ERROR",
        retry: false
    }
];

for (const item of pageCases) {

    test(`Page integration: ${item.name}`, () => {

        const input = page(item.input);

        const evaluated = evaluateSearchPage(input);

        const output = integratePageFailure(
            request,
            input,
            context(),
            12.345
        );

        assert.equal(
            evaluated.status,
            item.status
        );

        assert.equal(
            output.status,
            item.status
        );

        assertFailure(
            output.failure,
            item.status
        );

        assert.equal(
            output.failure.retryDecision.allowed,
            item.retry
        );

        assert.equal(
            output.failure.result.durationMs,
            13
        );

        if (evaluated.accessRestriction) {
            assertRestriction(
                output.failure,
                item.status
            );
        }
    });
}

// ==================================================
// GROUP 2: OPERATION INTEGRATION - 12 TESTS
// ==================================================

const operationCases = [
    ["ECONNRESET", "NETWORK_ERROR", true],
    ["ECONNREFUSED", "NETWORK_ERROR", true],
    ["EAI_AGAIN", "NETWORK_ERROR", true],
    ["ENETUNREACH", "NETWORK_ERROR", true],
    ["EHOSTUNREACH", "NETWORK_ERROR", true],
    ["ENOTFOUND", "NETWORK_ERROR", false],
    ["CERT_HAS_EXPIRED", "NETWORK_ERROR", false],
    ["SELF_SIGNED_CERT_IN_CHAIN", "NETWORK_ERROR", false],
    ["CAPTCHA", "CAPTCHA", false],
    ["ACCESS_DENIED", "ACCESS_DENIED", false],
    ["RATE_LIMITED", "RATE_LIMITED", false],
    ["CONSENT_REQUIRED", "CONSENT_REQUIRED", false]
];

for (const [code, status, retry] of operationCases) {

    test(`Operation integration: ${code}`, async () => {

        const operation = await executeWithTimeout(
            () => {
                throw Object.assign(
                    new Error("Local test error"),
                    { code }
                );
            },
            { timeoutMs: 1000 }
        );

        const output = integrateOperationFailure(
            request,
            operation,
            context()
        );

        assertFailure(output.failure, status);

        assert.equal(
            output.failure.retryDecision.allowed,
            retry
        );

        assert.equal(
            output.failure.result.durationMs,
            Math.ceil(operation.durationMs)
        );

        assert.equal(
            operation.operationSettled,
            true
        );

        if (operation.error.accessRestriction) {
            assertRestriction(
                output.failure,
                status
            );
        }
    });
}

// ==================================================
// GROUP 3: PERMANENT DURATION TESTS - 6 TESTS
// ==================================================

const durationCases = [
    [0, 0],
    [0.125, 1],
    [0.999, 1],
    [10.347, 11],
    [100, 100],
    [128.118, 129]
];

for (const [input, expected] of durationCases) {

    test(`Duration conversion: ${input}`, () => {

        const output = buildFailureResult(
            request,
            { code: "TIMEOUT" },
            {},
            input
        );

        assertFailure(output, "TIMEOUT");

        assert.equal(
            output.result.durationMs,
            expected
        );

        assert.equal(
            output.retryDecision.allowed,
            false
        );
    });
}

// ==================================================
// GROUP 4: RETRY SAFEGUARDS - 8 TESTS
// ==================================================

const retryCases = [
    {
        name: "First attempt",
        context: {},
        allowed: true,
        reason: "TEMPORARY_FAILURE",
        delay: 1000
    },
    {
        name: "Second attempt",
        context: { attempt: 2 },
        allowed: true,
        reason: "TEMPORARY_FAILURE",
        delay: 2000
    },
    {
        name: "Attempt limit",
        context: { attempt: 3 },
        allowed: false,
        reason: "ATTEMPT_LIMIT_REACHED"
    },
    {
        name: "Unsettled operation",
        context: { operationSettled: false },
        allowed: false,
        reason: "OPERATION_NOT_SETTLED"
    },
    {
        name: "Unconfirmed cleanup",
        context: { cleanupConfirmed: false },
        allowed: false,
        reason: "CLEANUP_UNCONFIRMED"
    },
    {
        name: "Insufficient budget",
        context: { remainingMs: 1999 },
        allowed: false,
        reason: "INSUFFICIENT_TIME_BUDGET"
    },
    {
        name: "Exact budget",
        context: { remainingMs: 2000 },
        allowed: true,
        reason: "TEMPORARY_FAILURE",
        delay: 1000
    },
    {
        name: "Cancelled operation",
        context: { cancelled: true },
        allowed: false,
        reason: "OPERATION_CANCELLED"
    }
];

for (const item of retryCases) {

    test(`Retry safeguard: ${item.name}`, () => {

        const output = decideFailureRetry(
            { code: "ECONNRESET" },
            context(item.context)
        );

        assert.equal(
            output.allowed,
            item.allowed
        );

        assert.equal(
            output.reason,
            item.reason
        );

        assert.equal(
            output.delayMs,
            item.delay ?? null
        );

        assert.equal(
            output.retryExecuted,
            false
        );
    });
}

// ==================================================
// GROUP 5: TIMEOUT AND CANCELLATION - 8 TESTS
// ==================================================

test("Unsettled timeout integration", async () => {

    const operation = await executeWithTimeout(
        () => new Promise(() => {}),
        { timeoutMs: 10 }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assertFailure(output.failure, "TIMEOUT");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );

    assert.equal(
        output.failure.retryDecision.operationSettled,
        false
    );
});

test("Cooperative cancellation signal", async () => {

    let abortReceived = false;

    const operation = await executeWithTimeout(
        signal => new Promise(resolve => {

            signal.addEventListener(
                "abort",
                () => {
                    abortReceived = true;
                    resolve(null);
                },
                { once: true }
            );
        }),
        { timeoutMs: 20 }
    );

    assert.equal(operation.status, "TIMEOUT");
    assert.equal(abortReceived, true);
    assert.equal(operation.cleanupConfirmed, false);

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Late successful result suppression", async () => {

    const operation = await executeWithTimeout(
        async () => {
            await sleep(50);
            return {
                status: "FOUND",
                rankingVerified: true
            };
        },
        { timeoutMs: 5 }
    );

    await sleep(60);

    assert.equal(operation.value, null);

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assertFailure(output.failure, "TIMEOUT");
});

test("Late rejection suppression", async () => {

    const operation = await executeWithTimeout(
        async () => {
            await sleep(40);
            throw new Error("Late rejection");
        },
        { timeoutMs: 5 }
    );

    await sleep(50);

    assert.equal(operation.status, "TIMEOUT");
    assert.equal(operation.value, null);
});

test("Pre-cancelled operation", async () => {

    const controller = new AbortController();

    controller.abort();

    let executed = false;

    const operation = await executeWithTimeout(
        () => {
            executed = true;
        },
        { signal: controller.signal }
    );

    assert.equal(executed, false);

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assertFailure(output.failure, "INCOMPLETE");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("External cancellation during operation", async () => {

    const controller = new AbortController();

    const pending = executeWithTimeout(
        () => new Promise(() => {}),
        {
            signal: controller.signal,
            timeoutMs: 1000
        }
    );

    await sleep(5);

    controller.abort();

    const operation = await pending;

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assertFailure(output.failure, "INCOMPLETE");

    assert.equal(operation.cancelled, true);

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Expired deadline blocks retry", async () => {

    const deadline = createDeadline(5);

    await sleep(20);

    assert.equal(deadline.expired(), true);

    const decision = decideFailureRetry(
        { code: "ECONNRESET" },
        context({
            remainingMs: deadline.remainingMs()
        })
    );

    assert.equal(decision.allowed, false);

    assert.equal(
        decision.reason,
        "INSUFFICIENT_TIME_BUDGET"
    );
});

test("Completed operation is not verified ranking", async () => {

    const operation = await executeWithTimeout(
        () => ({
            status: "FOUND",
            rankingVerified: true
        })
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    assert.equal(
        output.status,
        "OPERATION_COMPLETED"
    );

    assert.equal(output.rankingVerified, false);
    assert.equal(output.scanComplete, false);
    assert.equal(output.failure, null);
});

// ==================================================
// GROUP 6: RESULT SAFETY - 8 TESTS
// ==================================================

test("HTTP restriction priority", () => {

    const output = integratePageFailure(
        request,
        page({
            httpStatus: 429,
            resultsStructureRecognized: true,
            captchaDetected: true
        }),
        context()
    );

    assertRestriction(
        output.failure,
        "RATE_LIMITED"
    );
});

test("Restriction with temporary HTTP failure", () => {

    const output = integratePageFailure(
        request,
        page({
            httpStatus: 503,
            captchaDetected: true
        }),
        context()
    );

    assertRestriction(
        output.failure,
        "CAPTCHA"
    );
});

test("Ready page remains unverified", () => {

    const output = integratePageFailure(
        request,
        page(),
        context()
    );

    assert.equal(
        output.status,
        "READY_FOR_PARSING"
    );

    assert.equal(output.failure, null);
    assert.equal(output.rankingVerified, false);
    assert.equal(output.scanComplete, false);
});

test("False success error status rejection", () => {

    for (const status of ["FOUND", "NOT_FOUND"]) {

        const output = buildFailureResult(
            request,
            { status },
            context()
        );

        assertFailure(output, "INTERNAL_ERROR");
    }
});

test("Sensitive error content isolation", () => {

    const output = buildFailureResult(
        request,
        {
            code: "ECONNRESET",
            message: "private-password-test",
            stack: "private-api-key-test"
        },
        context()
    );

    const serialized = JSON.stringify(output);

    assert.ok(
        !serialized.includes("private-password-test")
    );

    assert.ok(
        !serialized.includes("private-api-key-test")
    );
});

test("Input preservation", () => {

    const input = page({ httpStatus: 403 });
    const state = context();

    const before = JSON.stringify({
        request,
        input,
        state
    });

    integratePageFailure(
        request,
        input,
        state
    );

    assert.equal(
        JSON.stringify({ request, input, state }),
        before
    );
});

test("Immutable failure output", () => {

    const output = buildFailureResult(
        request,
        { code: "TIMEOUT" },
        context()
    );

    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.result));
    assert.ok(Object.isFrozen(output.error));
    assert.ok(Object.isFrozen(output.retryDecision));
});

test("Invalid durations rejected", () => {

    for (const duration of [
        -1,
        NaN,
        Infinity,
        "100",
        null
    ]) {

        assert.throws(
            () => buildFailureResult(
                request,
                { code: "TIMEOUT" },
                context(),
                duration
            ),
            TypeError
        );
    }
});

// ==================================================
// GROUP 7: CONCURRENCY AND CAPACITY - 2 TESTS
// ==================================================

let concurrencyReport = null;
let capacityReport = null;

test("100 independent concurrent operations", async () => {

    const operations = Array.from(
        { length: 100 },
        (_, index) => {

            const type = index % 5;

            return executeWithTimeout(
                () => {

                    if (type === 0) {
                        return index;
                    }

                    if (type === 1) {
                        return new Promise(() => {});
                    }

                    const code = [
                        null,
                        null,
                        "ECONNRESET",
                        "CAPTCHA",
                        "CERT_HAS_EXPIRED"
                    ][type];

                    throw Object.assign(
                        new Error("Local concurrent test"),
                        { code }
                    );
                },
                {
                    timeoutMs:
                        type === 1 ? 20 : 5000
                }
            );
        }
    );

    const outputs = await Promise.all(operations);

    const counts = {
        completed: 0,
        timeouts: 0,
        temporaryErrors: 0,
        accessRestrictions: 0,
        permanentErrors: 0
    };

    for (let i = 0; i < outputs.length; i++) {

        const operation = outputs[i];

        const output = integrateOperationFailure(
            request,
            operation,
            context()
        );

        switch (i % 5) {

            case 0:
                assert.equal(operation.value, i);

                assert.equal(
                    output.status,
                    "OPERATION_COMPLETED"
                );

                counts.completed++;
                break;

            case 1:
                assertFailure(
                    output.failure,
                    "TIMEOUT"
                );

                assert.equal(
                    output.failure.retryDecision.allowed,
                    false
                );

                counts.timeouts++;
                break;

            case 2:
                assertFailure(
                    output.failure,
                    "NETWORK_ERROR"
                );

                assert.equal(
                    output.failure.retryDecision.allowed,
                    true
                );

                counts.temporaryErrors++;
                break;

            case 3:
                assertRestriction(
                    output.failure,
                    "CAPTCHA"
                );

                counts.accessRestrictions++;
                break;

            case 4:
                assertFailure(
                    output.failure,
                    "NETWORK_ERROR"
                );

                assert.equal(
                    output.failure.retryDecision.allowed,
                    false
                );

                counts.permanentErrors++;
                break;
        }

        assert.equal(output.rankingVerified, false);
        assert.equal(output.scanComplete, false);
        assert.equal(output.retryExecuted, false);
    }

    for (const count of Object.values(counts)) {
        assert.equal(count, 20);
    }

    concurrencyReport = {
        operations: 100,
        ...counts
    };
});

test("100000 failure integration capacity", () => {

    const workload = [
        { code: "CAPTCHA" },
        { httpStatus: 429 },
        { httpStatus: 403 },
        { code: "CONSENT_REQUIRED" },
        { code: "ECONNRESET" },
        { httpStatus: 503 },
        { code: "TIMEOUT" },
        { code: "PARSE_ERROR" },
        { code: "CERT_HAS_EXPIRED" },
        { code: "INCOMPLETE" }
    ];

    const iterations = 100000;

    const state = context();

    let allowed = 0;
    let restricted = 0;
    let unsafe = 0;

    const workloadStarted = performance.now();

    for (let i = 0; i < iterations; i++) {

        const input = workload[i % workload.length];

        const classified = classifySearchError(input);

        const output = buildFailureResult(
            request,
            input,
            state,
            12.345
        );

        if (output.retryDecision.allowed) {
            allowed++;
        }

        if (output.error.accessRestriction) {
            restricted++;
        }

        if (
            output.status !== classified.status ||
            output.rankingVerified ||
            output.domainVerified ||
            output.destinationUrlsVerified ||
            output.scanComplete ||
            output.retryExecuted ||
            output.result.match !== null ||
            output.result.scanComplete ||
            output.result.durationMs !== 13 ||
            output.status === "FOUND" ||
            output.status === "NOT_FOUND" ||
            (
                output.error.accessRestriction &&
                output.retryDecision.allowed
            )
        ) {
            unsafe++;
        }
    }

    const durationMs = Number(
        (performance.now() - workloadStarted)
            .toFixed(3)
    );

    assert.equal(allowed, 30000);
    assert.equal(restricted, 40000);
    assert.equal(unsafe, 0);

    capacityReport = {
        integrations: iterations,
        retryAllowed: allowed,
        retryDenied: iterations - allowed,
        accessRestrictions: restricted,
        unsafeResults: unsafe,
        retriesExecuted: 0,
        durationMs
    };
});

// ==================================================
// TEST EXECUTION
// ==================================================

async function main() {

    // Explicitly verify the registered test count.
    assert.equal(tests.length, 60);

    let passed = 0;

    const failures = [];

    for (const item of tests) {

        try {

            await item.operation();

            passed++;

            console.log(`[OK] ${item.name}`);

        } catch (error) {

            failures.push({
                name: item.name,
                message: error.message
            });

            console.error(`[FAIL] ${item.name}`);
            console.error(error.stack);
        }
    }

    const report = {
        status:
            failures.length === 0
                ? "SUCCESS"
                : "FAILED",

        tests: {
            total: tests.length,
            passed,
            failed: failures.length
        },

        concurrencyTest: concurrencyReport,
        capacityTest: capacityReport,

        durationMs: Number(
            (performance.now() - started)
                .toFixed(3)
        ),

        failures,
        syntheticData: true,
        browserLaunches: 0,
        googleRequests: 0,
        retriesExecuted: 0
    };

    console.log(
        "COMPACT_REPORT=" + JSON.stringify(report)
    );

    console.log(
        `FAILURE SYSTEM TEST: ${passed}/${tests.length} ${report.status}`
    );

    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(error.stack);

    process.exitCode = 1;
});
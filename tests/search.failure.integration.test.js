"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    RETRY_POLICY,
    validateContext,
    decideFailureRetry,
    buildFailureResult,
    integratePageFailure,
    integrateOperationFailure
} = require(
    "../src/search/search.failure.integration"
);

const {
    executeWithTimeout
} = require("../src/search/search.timeout");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const request = {
    keyword: "test keyword",
    targetDomain: "example.com",
    maxPages: 10
};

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
            "https://www.google.com/search?q=test",
        html: "<html>Local fixture</html>",
        resultsStructureRecognized: true,
        ...overrides
    };
}

function checkFailure(output, status) {

    assert.equal(output.status, status);

    assert.equal(output.result.status, status);

    assert.equal(output.result.match, null);

    assert.equal(output.result.pagesScanned, 0);

    assert.equal(
        output.result.organicResultsScanned,
        0
    );

    assert.equal(output.result.scanComplete, false);

    assert.equal(output.rankingVerified, false);

    assert.equal(output.domainVerified, false);

    assert.equal(
        output.destinationUrlsVerified,
        false
    );

    assert.equal(output.retryExecuted, false);

    assert.notEqual(output.status, "FOUND");

    assert.notEqual(output.status, "NOT_FOUND");
}

// 01-05: Policy and context.

test("Retry policy", () => {

    assert.equal(RETRY_POLICY.maxAttempts, 3);

    assert.equal(RETRY_POLICY.baseDelayMs, 1000);

    assert.ok(Object.isFrozen(RETRY_POLICY));
});

test("Default context is conservative", () => {

    const output = validateContext();

    assert.equal(output.attempt, 1);

    assert.equal(output.remainingMs, 0);

    assert.equal(output.cleanupConfirmed, false);

    assert.equal(output.operationSettled, false);
});

test("Invalid attempt", () => {

    for (const attempt of [0, 4, 1.5, "1"]) {

        assert.throws(
            () => validateContext({ attempt }),
            TypeError
        );
    }
});

test("Invalid remaining budget", () => {

    for (const remainingMs of [-1, 600001, NaN]) {

        assert.throws(
            () => validateContext({ remainingMs }),
            TypeError
        );
    }
});

test("Invalid context fields", () => {

    assert.throws(
        () => validateContext({ unknown: true }),
        TypeError
    );

    assert.throws(
        () => validateContext({
            cleanupConfirmed: "true"
        }),
        TypeError
    );

    assert.throws(
        () => validateContext(null),
        TypeError
    );
});

// 06-09: Access restrictions.

for (const code of [
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED"
]) {

    test(`Restriction ${code}`, () => {

        const output = decideFailureRetry(
            { code },
            context()
        );

        assert.equal(output.allowed, false);

        assert.equal(
            output.reason,
            "ACCESS_RESTRICTION"
        );

        assert.equal(output.nextAttempt, null);
    });
}

// 10-14: Temporary network errors.

for (const code of [
    "ECONNRESET",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "ENETUNREACH",
    "EHOSTUNREACH"
]) {

    test(`Temporary error ${code}`, () => {

        const output = decideFailureRetry(
            { code },
            context()
        );

        assert.equal(output.allowed, true);

        assert.equal(output.delayMs, 1000);

        assert.equal(output.nextAttempt, 2);

        assert.equal(output.retryExecuted, false);
    });
}

// 15-17: Temporary HTTP errors.

for (const httpStatus of [502, 503, 504]) {

    test(`Temporary HTTP ${httpStatus}`, () => {

        const output = decideFailureRetry(
            { httpStatus },
            context()
        );

        assert.equal(output.allowed, true);
    });
}

// 18-20: Permanent network errors.

for (const code of [
    "ENOTFOUND",
    "CERT_HAS_EXPIRED",
    "SELF_SIGNED_CERT_IN_CHAIN"
]) {

    test(`Permanent error ${code}`, () => {

        const output = decideFailureRetry(
            { code },
            context()
        );

        assert.equal(output.allowed, false);

        assert.equal(
            output.reason,
            "NON_RETRYABLE_ERROR"
        );
    });
}

// 21-30: Retry safeguards.

test("Second attempt delay", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ attempt: 2 })
    );

    assert.equal(output.allowed, true);

    assert.equal(output.delayMs, 2000);

    assert.equal(output.nextAttempt, 3);
});

test("Attempt limit", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ attempt: 3 })
    );

    assert.equal(output.allowed, false);

    assert.equal(
        output.reason,
        "ATTEMPT_LIMIT_REACHED"
    );
});

test("Insufficient time budget", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ remainingMs: 1999 })
    );

    assert.equal(output.allowed, false);

    assert.equal(
        output.reason,
        "INSUFFICIENT_TIME_BUDGET"
    );
});

test("Exact minimum budget", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ remainingMs: 2000 })
    );

    assert.equal(output.allowed, true);
});

test("Unsettled operation", () => {

    const output = decideFailureRetry(
        { code: "TIMEOUT" },
        context({ operationSettled: false })
    );

    assert.equal(output.allowed, false);

    assert.equal(
        output.reason,
        "OPERATION_NOT_SETTLED"
    );
});

test("Unconfirmed cleanup", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ cleanupConfirmed: false })
    );

    assert.equal(output.allowed, false);

    assert.equal(
        output.reason,
        "CLEANUP_UNCONFIRMED"
    );
});

test("Cancelled operation", () => {

    const output = decideFailureRetry(
        { code: "ECONNRESET" },
        context({ cancelled: true })
    );

    assert.equal(output.allowed, false);

    assert.equal(
        output.reason,
        "OPERATION_CANCELLED"
    );
});

test("Parse failure is not retried", () => {

    assert.equal(
        decideFailureRetry(
            { code: "PARSE_ERROR" },
            context()
        ).allowed,
        false
    );
});

test("Unknown failure is not retried", () => {

    assert.equal(
        decideFailureRetry(
            new Error("Unknown"),
            context()
        ).allowed,
        false
    );
});

test("Untrusted retry flag ignored", () => {

    assert.equal(
        decideFailureRetry(
            {
                code: "CAPTCHA",
                retryable: true
            },
            context()
        ).allowed,
        false
    );
});

// 31-39: Result model integration.

for (const code of [
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED",
    "TIMEOUT",
    "NETWORK_ERROR",
    "PARSE_ERROR",
    "INCOMPLETE",
    "INTERNAL_ERROR"
]) {

    test(`Failure result ${code}`, () => {

        const output = buildFailureResult(
            request,
            { code },
            context(),
            100
        );

        checkFailure(output, code);

        assert.equal(output.result.durationMs, 100);

        assert.equal(
            output.result.targetDomain,
            "example.com"
        );
    });
}

// 40-46: Page integration.

test("Ready page integration", () => {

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
});

test("CAPTCHA page integration", () => {

    const output = integratePageFailure(
        request,
        page({ captchaDetected: true }),
        context()
    );

    checkFailure(output.failure, "CAPTCHA");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("HTTP 429 page integration", () => {

    const output = integratePageFailure(
        request,
        page({ httpStatus: 429 }),
        context()
    );

    checkFailure(output.failure, "RATE_LIMITED");
});

test("HTTP 403 page integration", () => {

    const output = integratePageFailure(
        request,
        page({ httpStatus: 403 }),
        context()
    );

    checkFailure(output.failure, "ACCESS_DENIED");
});

test("HTTP 503 page integration", () => {

    const output = integratePageFailure(
        request,
        page({ httpStatus: 503 }),
        context()
    );

    checkFailure(output.failure, "NETWORK_ERROR");

    assert.equal(
        output.failure.retryDecision.allowed,
        true
    );
});

test("Empty page integration", () => {

    const output = integratePageFailure(
        request,
        page({ html: "" }),
        context()
    );

    checkFailure(output.failure, "PARSE_ERROR");
});

test("Unconfirmed empty results", () => {

    const output = integratePageFailure(
        request,
        page({
            resultsStructureRecognized: false,
            emptyResultsRecognized: true
        }),
        context()
    );

    checkFailure(output.failure, "INCOMPLETE");
});

// 47-53: Operation integration.

test("Completed operation", async () => {

    const operation = await executeWithTimeout(
        () => 42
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

    assert.equal(output.failure, null);

    assert.equal(output.rankingVerified, false);
});

test("Actual local timeout", async () => {

    const operation = await executeWithTimeout(
        () => new Promise(() => {}),
        { timeoutMs: 10 }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    checkFailure(output.failure, "TIMEOUT");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Temporary operation error", async () => {

    const operation = await executeWithTimeout(
        () => {
            throw Object.assign(
                new Error("Network"),
                { code: "ECONNRESET" }
            );
        }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    checkFailure(output.failure, "NETWORK_ERROR");

    assert.equal(
        output.failure.retryDecision.allowed,
        true
    );
});

test("Permanent operation error", async () => {

    const operation = await executeWithTimeout(
        () => {
            throw Object.assign(
                new Error("Certificate"),
                { code: "CERT_HAS_EXPIRED" }
            );
        }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    checkFailure(output.failure, "NETWORK_ERROR");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Cancelled operation integration", async () => {

    const controller = new AbortController();

    controller.abort();

    const operation = await executeWithTimeout(
        () => true,
        { signal: controller.signal }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    checkFailure(output.failure, "INCOMPLETE");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Restriction operation integration", async () => {

    const operation = await executeWithTimeout(
        () => {
            throw Object.assign(
                new Error("Restricted"),
                { code: "CAPTCHA" }
            );
        }
    );

    const output = integrateOperationFailure(
        request,
        operation,
        context()
    );

    checkFailure(output.failure, "CAPTCHA");

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );
});

test("Invalid operation output", () => {

    assert.throws(
        () => integrateOperationFailure(
            request,
            null
        ),
        TypeError
    );
});

// 54-60: Safety and capacity.

test("False success status protection", () => {

    for (const status of ["FOUND", "NOT_FOUND"]) {

        const output = buildFailureResult(
            request,
            { status },
            context()
        );

        checkFailure(output, "INTERNAL_ERROR");
    }
});

test("Sensitive information isolation", () => {

    const output = buildFailureResult(
        request,
        {
            code: "NETWORK_ERROR",
            message: "private-password",
            stack: "private-api-key"
        },
        context()
    );

    const serialized = JSON.stringify(output);

    assert.ok(
        !serialized.includes("private-password")
    );

    assert.ok(
        !serialized.includes("private-api-key")
    );
});

test("Invalid duration rejection", () => {

    assert.throws(
        () => buildFailureResult(
            request,
            { code: "TIMEOUT" },
            context(),
            -1
        ),
        TypeError
    );
});

test("Original input preservation", () => {

    const input = { code: "ECONNRESET" };

    const state = context();

    const before = JSON.stringify({
        input,
        state
    });

    buildFailureResult(request, input, state);

    assert.equal(
        JSON.stringify({ input, state }),
        before
    );
});

test("Immutable integration result", () => {

    const output = buildFailureResult(
        request,
        { code: "TIMEOUT" },
        context()
    );

    assert.ok(Object.isFrozen(output));

    assert.ok(Object.isFrozen(output.error));

    assert.ok(Object.isFrozen(output.retryDecision));

    assert.ok(Object.isFrozen(output.result));
});

test("Duration measurement", () => {

    const output = buildFailureResult(
        request,
        { code: "TIMEOUT" }
    );

    assert.ok(
        Number.isFinite(
            output.integrationDurationMs
        )
    );

    assert.ok(output.integrationDurationMs >= 0);
});

let capacity = null;

test("Failure integration capacity", () => {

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

    const iterations = 10000;

    let allowed = 0;

    let unsafe = 0;

    let restricted = 0;

    const workloadStarted = performance.now();

    for (let i = 0; i < iterations; i++) {

        const output = buildFailureResult(
            request,
            workload[i % workload.length],
            context()
        );

        if (output.retryDecision.allowed) {
            allowed++;
        }

        if (output.error.accessRestriction) {
            restricted++;
        }

        if (
            output.rankingVerified ||
            output.scanComplete ||
            output.retryExecuted ||
            output.result.match !== null ||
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

    assert.equal(allowed, 3000);

    assert.equal(restricted, 4000);

    assert.equal(unsafe, 0);

    capacity = {
        integrations: iterations,
        retryAllowed: allowed,
        retryDenied: iterations - allowed,
        accessRestrictions: restricted,
        unsafeResults: unsafe,
        retriesExecuted: 0,
        durationMs: Number(
            (performance.now() - workloadStarted)
                .toFixed(3)
        )
    };
});

async function main() {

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
        status: failures.length === 0
            ? "SUCCESS"
            : "FAILED",
        tests: {
            total: tests.length,
            passed,
            failed: failures.length
        },
        capacityTest: capacity,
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
        `FAILURE INTEGRATION TEST: ${passed}/${tests.length} ${report.status}`
    );

    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(error.stack);

    process.exitCode = 1;
});
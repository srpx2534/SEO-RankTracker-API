"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    TIMEOUT_LIMITS,
    validateTimeout,
    createDeadline,
    normalizeOperationError,
    executeWithTimeout
} = require("../src/search/search.timeout");

const tests = [];

const started = performance.now();

function test(name, operation) {
    tests.push({ name, operation });
}

test("Minimum timeout", () => {
    assert.equal(validateTimeout(1), 1);
});

test("Maximum timeout", () => {
    assert.equal(
        validateTimeout(600000),
        600000
    );
});

for (const value of [
    0, -1, 600001, 1.5,
    "1000", null, NaN, Infinity
]) {

    test(`Invalid timeout ${String(value)}`, () => {

        assert.throws(
            () => validateTimeout(value),
            TypeError
        );
    });
}

test("Default deadline", () => {

    const deadline = createDeadline();

    assert.equal(
        deadline.timeoutMs,
        TIMEOUT_LIMITS.defaultMs
    );
});

test("Deadline remaining time", () => {

    const deadline = createDeadline(1000);

    assert.ok(deadline.remainingMs() > 0);

    assert.ok(deadline.remainingMs() <= 1000);
});

test("Deadline expiration", async () => {

    const deadline = createDeadline(10);

    await sleep(30);

    assert.equal(deadline.expired(), true);

    assert.equal(deadline.remainingMs(), 0);
});

test("Deadline elapsed time", async () => {

    const deadline = createDeadline(1000);

    await sleep(10);

    assert.ok(deadline.elapsedMs() > 0);
});

test("Immutable deadline", () => {

    assert.ok(
        Object.isFrozen(createDeadline())
    );

    assert.ok(Object.isFrozen(TIMEOUT_LIMITS));
});

test("Synchronous success", async () => {

    const output = await executeWithTimeout(
        () => 42,
        { timeoutMs: 1000 }
    );

    assert.equal(
        output.status,
        "OPERATION_COMPLETED"
    );

    assert.equal(output.value, 42);

    assert.equal(output.operationSettled, true);
});

test("Asynchronous success", async () => {

    const output = await executeWithTimeout(
        async () => {
            await sleep(5);
            return "success";
        },
        { timeoutMs: 1000 }
    );

    assert.equal(
        output.status,
        "OPERATION_COMPLETED"
    );

    assert.equal(output.value, "success");
});

test("Default operation timeout", async () => {

    const output = await executeWithTimeout(
        () => true
    );

    assert.equal(output.timeoutMs, 60000);
});

test("Operation receives abort signal", async () => {

    const output = await executeWithTimeout(
        signal => signal instanceof AbortSignal
    );

    assert.equal(output.value, true);
});

test("Never settling operation timeout", async () => {

    const output = await executeWithTimeout(
        () => new Promise(() => {}),
        { timeoutMs: 10 }
    );

    assert.equal(output.status, "TIMEOUT");

    assert.equal(output.timedOut, true);

    assert.equal(output.operationSettled, false);

    assert.equal(output.retryable, false);

    assert.equal(output.cleanupConfirmed, false);
});

test("Timeout requests cancellation", async () => {

    let aborted = false;

    const output = await executeWithTimeout(

        signal => new Promise(resolve => {

            signal.addEventListener(
                "abort",
                () => {
                    aborted = true;
                    resolve(null);
                },
                { once: true }
            );
        }),

        { timeoutMs: 10 }
    );

    assert.equal(output.status, "TIMEOUT");

    assert.equal(aborted, true);

    assert.equal(
        output.cancellationRequested,
        true
    );
});

test("Late result suppression", async () => {

    const output = await executeWithTimeout(

        async () => {
            await sleep(30);
            return "late";
        },

        { timeoutMs: 5 }
    );

    assert.equal(output.status, "TIMEOUT");

    assert.equal(output.value, null);

    await sleep(40);

    assert.equal(output.value, null);
});

test("Late rejection handling", async () => {

    const output = await executeWithTimeout(

        async () => {
            await sleep(30);
            throw new Error("Late error");
        },

        { timeoutMs: 5 }
    );

    assert.equal(output.status, "TIMEOUT");

    await sleep(40);
});

test("Synchronous exception", async () => {

    const output = await executeWithTimeout(
        () => {
            throw new Error("Failure");
        }
    );

    assert.equal(
        output.status,
        "INTERNAL_ERROR"
    );

    assert.equal(output.value, null);
});

test("Asynchronous rejection", async () => {

    const output = await executeWithTimeout(
        async () => {
            throw new Error("Failure");
        }
    );

    assert.equal(
        output.status,
        "INTERNAL_ERROR"
    );
});

for (const code of [
    "ECONNRESET",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "ENETUNREACH",
    "EHOSTUNREACH"
]) {

    test(`Transient network ${code}`, async () => {

        const output = await executeWithTimeout(
            () => {
                throw Object.assign(
                    new Error("Network"),
                    { code }
                );
            }
        );

        assert.equal(
            output.status,
            "NETWORK_ERROR"
        );

        assert.equal(output.retryable, true);

        assert.equal(
            output.operationSettled,
            true
        );
    });
}

for (const code of [
    "ENOTFOUND",
    "CERT_HAS_EXPIRED",
    "SELF_SIGNED_CERT_IN_CHAIN"
]) {

    test(`Permanent network ${code}`, async () => {

        const output = await executeWithTimeout(
            () => {
                throw Object.assign(
                    new Error("Network"),
                    { code }
                );
            }
        );

        assert.equal(
            output.status,
            "NETWORK_ERROR"
        );

        assert.equal(output.retryable, false);
    });
}

for (const code of [
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED"
]) {

    test(`Restriction ${code}`, async () => {

        const output = await executeWithTimeout(
            () => {
                throw Object.assign(
                    new Error("Restricted"),
                    { code }
                );
            }
        );

        assert.equal(output.status, code);

        assert.equal(output.retryable, false);

        assert.equal(
            output.error.accessRestriction,
            true
        );
    });
}

test("Nested network cause", () => {

    const error = new Error("Outer", {
        cause: Object.assign(
            new Error("Inner"),
            { code: "ECONNRESET" }
        )
    });

    const output = normalizeOperationError(error);

    assert.equal(output.status, "NETWORK_ERROR");

    assert.equal(output.retryable, true);
});

test("Nested restriction priority", () => {

    const output = normalizeOperationError({

        code: "ETIMEDOUT",

        cause: {
            httpStatus: 429
        }
    });

    assert.equal(output.status, "RATE_LIMITED");

    assert.equal(output.retryable, false);
});

test("Nested permanent failure priority", () => {

    const output = normalizeOperationError({

        code: "ETIMEDOUT",

        cause: {
            code: "CERT_HAS_EXPIRED"
        }
    });

    assert.equal(output.status, "NETWORK_ERROR");

    assert.equal(output.retryable, false);
});

test("Pre-aborted operation", async () => {

    const controller = new AbortController();

    controller.abort();

    let executed = false;

    const output = await executeWithTimeout(

        () => {
            executed = true;
        },

        { signal: controller.signal }
    );

    assert.equal(executed, false);

    assert.equal(output.cancelled, true);

    assert.equal(output.retryable, false);
});

test("External cancellation", async () => {

    const controller = new AbortController();

    const pending = executeWithTimeout(

        () => new Promise(() => {}),

        {
            timeoutMs: 1000,
            signal: controller.signal
        }
    );

    controller.abort();

    const output = await pending;

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(output.cancelled, true);

    assert.equal(output.retryable, false);
});

test("Invalid operation", async () => {

    await assert.rejects(
        executeWithTimeout(null),
        TypeError
    );
});

test("Invalid options", async () => {

    await assert.rejects(
        executeWithTimeout(() => true, null),
        TypeError
    );
});

test("Unknown options", async () => {

    await assert.rejects(

        executeWithTimeout(
            () => true,
            { unknown: true }
        ),

        TypeError
    );
});

test("Invalid signal", async () => {

    await assert.rejects(

        executeWithTimeout(
            () => true,
            { signal: {} }
        ),

        TypeError
    );
});

test("Invalid operation timeout", async () => {

    await assert.rejects(

        executeWithTimeout(
            () => true,
            { timeoutMs: 0 }
        ),

        TypeError
    );
});

test("Sensitive error isolation", async () => {

    const output = await executeWithTimeout(
        () => {
            throw new Error(
                "password=private-secret"
            );
        }
    );

    assert.ok(
        !JSON.stringify(output)
            .includes("private-secret")
    );
});

test("Ranking verification isolation", async () => {

    const output = await executeWithTimeout(
        () => ({
            rankingVerified: true
        })
    );

    assert.equal(output.rankingVerified, false);

    assert.equal(output.scanComplete, false);
});

test("Immutable operation output", async () => {

    const output = await executeWithTimeout(
        () => {
            throw new Error("Failure");
        }
    );

    assert.ok(Object.isFrozen(output));

    assert.ok(Object.isFrozen(output.error));
});

test("Duration measurement", async () => {

    const output = await executeWithTimeout(
        () => true
    );

    assert.ok(Number.isFinite(output.durationMs));

    assert.ok(output.durationMs >= 0);
});

test("Successful operation timer cleanup", async () => {

    let signal;

    const output = await executeWithTimeout(

        input => {
            signal = input;
            return true;
        },

        { timeoutMs: 100 }
    );

    assert.equal(
        output.status,
        "OPERATION_COMPLETED"
    );

    await sleep(130);

    assert.equal(signal.aborted, false);
});

test("Independent concurrent operations", async () => {

    const results = await Promise.all([

        executeWithTimeout(
            () => 1,
            { timeoutMs: 1000 }
        ),

        executeWithTimeout(
            () => new Promise(() => {}),
            { timeoutMs: 10 }
        ),

        executeWithTimeout(
            () => 3,
            { timeoutMs: 1000 }
        )
    ]);

    assert.equal(results[0].value, 1);

    assert.equal(results[1].status, "TIMEOUT");

    assert.equal(results[2].value, 3);
});

let capacity = null;

test("Operation management capacity", async () => {

    const iterations = 10000;

    let completed = 0;

    let unsafe = 0;

    const workloadStarted = performance.now();

    for (let index = 0; index < iterations; index++) {

        const output = await executeWithTimeout(
            () => index,
            { timeoutMs: 1000 }
        );

        if (
            output.status === "OPERATION_COMPLETED"
        ) {
            completed++;
        }

        if (
            output.rankingVerified ||
            output.scanComplete ||
            output.cleanupConfirmed ||
            output.retryable
        ) {
            unsafe++;
        }
    }

    assert.equal(completed, iterations);

    assert.equal(unsafe, 0);

    capacity = {

        operations: iterations,

        completed,

        unsafeResults: unsafe,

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
        `SEARCH TIMEOUT TEST: ${passed}/${tests.length} ${report.status}`
    );

    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(error.stack);

    process.exitCode = 1;
});
"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const {
    decideFailureRetry
} = require("../src/search/search.failure.integration");

const {
    createSearchBudget
} = require("../src/search/search.budget");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const BrowserPool = require(
    "../src/browsers/browser.pool"
);

let passed = 0;
let total = 0;

async function test(name, operation) {

    total++;

    try {

        await operation();

        passed++;

        console.log(`[OK] ${name}`);

    } catch (error) {

        console.error(`[FAIL] ${name}: ${error.message}`);

        process.exitCode = 1;
    }
}

function createResourceFixture() {

    const active = new Set();

    const metrics = {
        created: 0,
        closed: 0,
        operations: 0,
        failed: 0,
        peakActive: 0
    };

    function createPage(options = {}) {

        const page = {

            async close() {

                if (options.closeFails) {
                    throw new Error("Local cleanup failure");
                }

                if (active.delete(page)) {
                    metrics.closed++;
                }
            },

            isClosed() {
                return !active.has(page);
            }
        };

        active.add(page);

        metrics.created++;

        metrics.peakActive = Math.max(
            metrics.peakActive,
            active.size
        );

        return page;
    }

    async function execute(operation, options = {}) {

        let page = null;
        let operationSettled = false;
        let cleanupConfirmed = false;
        let error = null;
        let value = null;

        try {

            if (options.createFails) {
                throw new Error("Local page creation failure");
            }

            page = createPage(options);

            metrics.operations++;

            try {

                value = await operation(page);

            } finally {

                operationSettled = true;
            }

        } catch (failure) {

            metrics.failed++;

            error = failure;

        } finally {

            if (page) {

                try {

                    await page.close();

                    cleanupConfirmed = page.isClosed();

                } catch {

                    cleanupConfirmed = false;
                }
            }
        }

        return Object.freeze({
            value,
            error,
            operationSettled,
            cleanupConfirmed
        });
    }

    return {
        active,
        metrics,
        execute
    };
}

function failureContext(result, budget) {

    const state = budget.snapshot();

    return {
        attempt: 1,
        remainingMs: state.remainingMs,
        operationSettled: result.operationSettled,
        cleanupConfirmed: result.cleanupConfirmed,
        cancelled: state.cancelled
    };
}

async function main() {

    await test("BrowserManager constructor available", () => {
        assert.equal(typeof BrowserManager, "function");
    });

    await test("BrowserManager task interface available", () => {
        assert.equal(
            typeof BrowserManager.prototype.executeTask,
            "function"
        );
    });

    await test("BrowserPool constructor available", () => {
        assert.equal(typeof BrowserPool, "function");
    });

    await test("Successful operation closes local page", async () => {

        const f = createResourceFixture();

        const result = await f.execute(async () => 123);

        assert.equal(result.value, 123);
        assert.equal(result.error, null);
        assert.equal(result.cleanupConfirmed, true);
        assert.equal(f.active.size, 0);
        assert.equal(f.metrics.closed, 1);
    });

    await test("Failed operation closes local page", async () => {

        const f = createResourceFixture();

        const result = await f.execute(async () => {
            throw new Error("Local operation failure");
        });

        assert.ok(result.error);
        assert.equal(result.operationSettled, true);
        assert.equal(result.cleanupConfirmed, true);
        assert.equal(f.active.size, 0);
    });

    await test("Creation failure is not cleanup confirmation", async () => {

        const f = createResourceFixture();

        const result = await f.execute(
            async () => 123,
            { createFails: true }
        );

        assert.ok(result.error);
        assert.equal(result.operationSettled, false);
        assert.equal(result.cleanupConfirmed, false);
        assert.equal(f.metrics.operations, 0);
        assert.equal(f.active.size, 0);
    });

    await test("Cleanup failure is detected", async () => {

        const f = createResourceFixture();

        const result = await f.execute(
            async () => 123,
            { closeFails: true }
        );

        assert.equal(result.cleanupConfirmed, false);
        assert.equal(f.active.size, 1);

        // Remove the deliberately leaked test object.
        f.active.clear();
    });

    await test("Unsettled operation cannot authorize continuation", () => {

        const result = decideFailureRetry(
            { code: "TIMEOUT" },
            {
                attempt: 1,
                remainingMs: 60000,
                operationSettled: false,
                cleanupConfirmed: true,
                cancelled: false
            }
        );

        assert.equal(result.allowed, false);
    });

    await test("Failed cleanup prevents continuation", async () => {

        const f = createResourceFixture();

        const result = await f.execute(
            async () => {
                throw new Error("Local operation failure");
            },
            { closeFails: true }
        );

        const decision = decideFailureRetry(
            { code: "TIMEOUT" },
            failureContext(
                result,
                createSearchBudget()
            )
        );

        assert.equal(decision.allowed, false);
        assert.equal(decision.retryExecuted, false);

        f.active.clear();
    });

    await test("Cancelled budget prevents continuation", async () => {

        const f = createResourceFixture();
        const budget = createSearchBudget();

        const result = await f.execute(async () => 123);

        budget.cancel();

        const decision = decideFailureRetry(
            { code: "TIMEOUT" },
            failureContext(result, budget)
        );

        assert.equal(decision.allowed, false);
    });

    await test("Expired budget prevents continuation", async () => {

        let now = 10000;

        const budget = createSearchBudget({
            totalMs: 60000,
            clock: () => now
        });

        const f = createResourceFixture();

        const result = await f.execute(async () => 123);

        now += 60000;

        const decision = decideFailureRetry(
            { code: "TIMEOUT" },
            failureContext(result, budget)
        );

        assert.equal(decision.allowed, false);
    });

    for (const code of [
        "CAPTCHA",
        "ACCESS_DENIED",
        "RATE_LIMITED",
        "CONSENT_REQUIRED",
        "PARSE_ERROR",
        "ENOTFOUND",
        "CERT_HAS_EXPIRED"
    ]) {

        await test(`Terminal state remains terminal: ${code}`, async () => {

            const f = createResourceFixture();

            const result = await f.execute(async () => 123);

            const decision = decideFailureRetry(
                { code },
                failureContext(
                    result,
                    createSearchBudget()
                )
            );

            assert.equal(decision.allowed, false);
            assert.equal(decision.retryExecuted, false);
            assert.equal(f.active.size, 0);
        });
    }

    await test("Resource result is immutable", async () => {

        const f = createResourceFixture();

        const result = await f.execute(async () => 123);

        assert.ok(Object.isFrozen(result));
    });

    await test("Independent resource fixtures", async () => {

        const a = createResourceFixture();
        const b = createResourceFixture();

        await a.execute(async () => 123);

        assert.equal(a.metrics.created, 1);
        assert.equal(b.metrics.created, 0);
    });

    await test("Cleanup follows operation completion", async () => {

        const f = createResourceFixture();

        let operationFinished = false;

        const result = await f.execute(async page => {

            assert.equal(page.isClosed(), false);

            await Promise.resolve();

            assert.equal(page.isClosed(), false);

            operationFinished = true;
        });

        assert.equal(operationFinished, true);
        assert.equal(result.operationSettled, true);
        assert.equal(result.cleanupConfirmed, true);
    });

    const capacity = createResourceFixture();

    const started = performance.now();

    let successful = 0;
    let failed = 0;

    await test("1000 local operations with concurrency 10", async () => {

        for (let batch = 0; batch < 100; batch++) {

            const results = await Promise.all(
                Array.from({ length: 10 }, (_, index) => {

                    return capacity.execute(async page => {

                        assert.equal(page.isClosed(), false);

                        await Promise.resolve();

                        if (index % 2 !== 0) {
                            throw new Error("Local fixture failure");
                        }

                        return index;
                    });
                })
            );

            for (const result of results) {

                assert.equal(result.operationSettled, true);
                assert.equal(result.cleanupConfirmed, true);

                if (result.error) {
                    failed++;
                } else {
                    successful++;
                }
            }

            assert.equal(capacity.active.size, 0);
        }

        assert.equal(successful, 500);
        assert.equal(failed, 500);
        assert.equal(capacity.metrics.created, 1000);
        assert.equal(capacity.metrics.closed, 1000);
        assert.equal(capacity.metrics.peakActive, 10);
        assert.equal(capacity.active.size, 0);
    });

    console.log("CAPACITY_JSON=" + JSON.stringify({
        operations: capacity.metrics.operations,
        successful,
        failed,
        createdPages: capacity.metrics.created,
        closedPages: capacity.metrics.closed,
        peakActivePages: capacity.metrics.peakActive,
        remainingPages: capacity.active.size,
        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),
        simulatedResources: true
    }));

    console.log(`TEST_RESULT=${passed}/${total}`);

    if (passed !== total) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(`[FAIL] Fatal: ${error.message}`);
    process.exitCode = 1;
});
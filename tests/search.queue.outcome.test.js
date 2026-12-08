"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { randomUUID } = require("node:crypto");

const QueueRetry = require("../src/queue/queue.retry");

const {
    createSearchQueueHandler
} = require("../src/search/search.queue.handler");

const {
    inspectSearchQueueOutcome,
    createGuardedSearchHandler
} = require("../src/search/search.queue.outcome");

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

function fixture(status = "INCOMPLETE") {

    const flags = {
        rankingVerified: false,
        domainVerified: false,
        destinationUrlsVerified: false,
        scanComplete: false,
        liveNavigationPerformed: false
    };

    return {
        status,
        taskStatus: "PROCESSED",
        ...flags,
        search: {
            status,
            ...flags,
            result: {
                status,
                match: null,
                scanComplete: false,
                endOfResultsVerified: false
            }
        }
    };
}

async function main() {

    for (const status of [
        "INCOMPLETE",
        "CAPTCHA",
        "ACCESS_DENIED",
        "RATE_LIMITED",
        "CONSENT_REQUIRED",
        "TIMEOUT",
        "NETWORK_ERROR",
        "PARSE_ERROR",
        "INTERNAL_ERROR"
    ]) {

        await test(`Terminal outcome: ${status}`, () => {

            const decision = inspectSearchQueueOutcome(
                fixture(status)
            );

            assert.equal(decision.status, status);
            assert.equal(decision.terminal, true);
            assert.equal(decision.retryAuthorized, false);
            assert.equal(decision.rankingVerified, false);
        });
    }

    for (const status of [
        "CAPTCHA",
        "ACCESS_DENIED",
        "RATE_LIMITED",
        "CONSENT_REQUIRED"
    ]) {

        await test(`Access restriction preserved: ${status}`, () => {

            assert.equal(
                inspectSearchQueueOutcome(
                    fixture(status)
                ).accessRestricted,
                true
            );
        });
    }

    for (const status of [
        "FOUND",
        "NOT_FOUND",
        "SUCCESS",
        "UNKNOWN"
    ]) {

        await test(`Unverified status rejected: ${status}`, () => {

            assert.throws(() => {
                inspectSearchQueueOutcome(fixture(status));
            });
        });
    }

    for (const field of [
        "rankingVerified",
        "domainVerified",
        "destinationUrlsVerified",
        "scanComplete",
        "liveNavigationPerformed"
    ]) {

        await test(`Unsafe outer flag: ${field}`, () => {

            const outcome = fixture();
            outcome[field] = true;

            assert.throws(() => {
                inspectSearchQueueOutcome(outcome);
            });
        });

        await test(`Unsafe nested flag: ${field}`, () => {

            const outcome = fixture();
            outcome.search[field] = true;

            assert.throws(() => {
                inspectSearchQueueOutcome(outcome);
            });
        });
    }

    await test("Nested status mismatch rejected", () => {

        const outcome = fixture();
        outcome.search.status = "TIMEOUT";

        assert.throws(() => {
            inspectSearchQueueOutcome(outcome);
        });
    });

    await test("Result status mismatch rejected", () => {

        const outcome = fixture();
        outcome.search.result.status = "FOUND";

        assert.throws(() => {
            inspectSearchQueueOutcome(outcome);
        });
    });

    await test("Unverified match rejected", () => {

        const outcome = fixture();
        outcome.search.result.match = {};

        assert.throws(() => {
            inspectSearchQueueOutcome(outcome);
        });
    });

    await test("Verified end of results rejected", () => {

        const outcome = fixture();
        outcome.search.result.endOfResultsVerified = true;

        assert.throws(() => {
            inspectSearchQueueOutcome(outcome);
        });
    });

    await test("Missing result rejected", () => {

        const outcome = fixture();
        delete outcome.search.result;

        assert.throws(() => {
            inspectSearchQueueOutcome(outcome);
        });
    });

    await test("Invalid input rejected", () => {

        for (const value of [null, [], {}, 123, "invalid"]) {
            assert.throws(() => {
                inspectSearchQueueOutcome(value);
            });
        }
    });

    await test("Decision is immutable", () => {

        assert.ok(Object.isFrozen(
            inspectSearchQueueOutcome(fixture())
        ));
    });

    await test("Guard preserves original outcome", async () => {

        const outcome = fixture();

        const handler = createGuardedSearchHandler(
            async () => outcome
        );

        assert.equal(await handler(), outcome);
    });

    await test("Guard rejects unsafe outcome", async () => {

        const handler = createGuardedSearchHandler(
            async () => fixture("FOUND")
        );

        await assert.rejects(handler());
    });

    await test("Guard rejects invalid handler", () => {

        assert.throws(() => {
            createGuardedSearchHandler(null);
        });
    });

    const page = {
        evaluate: async () => {
            throw new Error("Unexpected evaluation.");
        }
    };

    const payload = {
        type: "SEO_SEARCH",
        keyword: "local fixture",
        targetDomain: "example.com",
        maxPages: 1
    };

    const context = {
        jobId: `job_${randomUUID()}`,
        workerId: `queue_worker_${randomUUID()}`,
        browserWorkerId: `worker_${randomUUID()}`,
        attempt: 1
    };

    let executions = 0;
    let sleeps = 0;

    const handler = createGuardedSearchHandler(
        createSearchQueueHandler({
            pageProvider: async () => {
                executions++;
                return [];
            }
        })
    );

    const retry = new QueueRetry({
        maxAttempts: 3,
        baseDelayMs: 0,
        sleep: async () => { sleeps++; }
    });

    const execute = retry.wrap(
        (input, ctx) => handler(page, input, ctx)
    );

    await test("Actual search handler and QueueRetry integration", async () => {

        const output = await execute(payload, context);

        assert.equal(output.result.status, "INCOMPLETE");
        assert.equal(output.retry.attempts, 1);
        assert.equal(output.retry.retries, 0);
        assert.equal(executions, 1);
        assert.equal(sleeps, 0);
    });

    await test("Actual restriction result remains terminal", async () => {

        let calls = 0;

        const restrictedHandler = createGuardedSearchHandler(
            createSearchQueueHandler({
                pageProvider: async () => {
                    calls++;

                    return [{
                        page: 1,
                        html: "<html><body>Local fixture</body></html>",
                        httpStatus: 429,
                        finalUrl: "https://www.google.com/search?q=test",
                        captchaDetected: false,
                        consentDetected: false,
                        accessDeniedDetected: false,
                        rateLimitDetected: false,
                        resultsStructureRecognized: false,
                        emptyResultsRecognized: false
                    }];
                }
            })
        );

        const output = await retry.execute(
            (input, ctx) => restrictedHandler(page, input, ctx),
            payload,
            context
        );

        assert.equal(output.result.status, "RATE_LIMITED");
        assert.equal(output.retry.retries, 0);
        assert.equal(calls, 1);
        assert.equal(sleeps, 0);
    });

    executions = 0;
    sleeps = 0;

    const started = performance.now();

    let completed = 0;
    let invalidResults = 0;

    await test("1000 local integrated search outcomes", async () => {

        for (let batch = 0; batch < 100; batch++) {

            const results = await Promise.all(
                Array.from({ length: 10 }, () => {

                    return execute(payload, {
                        ...context,
                        jobId: `job_${randomUUID()}`
                    });
                })
            );

            for (const output of results) {

                completed++;

                if (
                    output.result.status !== "INCOMPLETE" ||
                    output.result.rankingVerified !== false ||
                    output.retry.retries !== 0
                ) {
                    invalidResults++;
                }
            }
        }

        assert.equal(completed, 1000);
        assert.equal(executions, 1000);
        assert.equal(invalidResults, 0);
        assert.equal(sleeps, 0);
    });

    console.log("CAPACITY_JSON=" + JSON.stringify({
        jobs: completed,
        handlerExecutions: executions,
        invalidResults,
        retriesExecuted: sleeps,
        durationMs: Number(
            (performance.now() - started).toFixed(3)
        )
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
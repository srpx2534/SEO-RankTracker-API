"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { randomUUID } = require("node:crypto");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const BrowserQueueService = require(
    "../src/queue/browser.queue.service"
);

const {
    createSearchQueueHandler
} = require("../src/search/search.queue.handler");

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

function createFixture(handler) {

    const activePages = new Set();

    const metrics = {
        created: 0,
        closed: 0,
        executions: 0,
        peakActive: 0,
        sleeps: 0
    };

    const manager = Object.create(
        BrowserManager.prototype
    );

    manager.getStatus = () => ({
        pool: {
            maxBrowsers: 10,
            available: 10 - activePages.size,
            closing: false
        }
    });

    manager.executeTask = async operation => {

        const page = {
            evaluate: async () => {
                throw new Error("Unexpected evaluation.");
            }
        };

        activePages.add(page);

        metrics.created++;
        metrics.executions++;

        metrics.peakActive = Math.max(
            metrics.peakActive,
            activePages.size
        );

        try {

            return await operation(page, {
                workerId: `worker_${randomUUID()}`
            });

        } finally {

            activePages.delete(page);
            metrics.closed++;
        }
    };

    const service = new BrowserQueueService({
        browserManager: manager,
        concurrency: 10,
        maxJobs: 1100,
        handler,
        retryOptions: {
            maxAttempts: 3,
            baseDelayMs: 0,
            sleep: async () => {
                metrics.sleeps++;
            }
        }
    });

    return {
        service,
        metrics,
        activePages
    };
}

function payload(keyword = "local fixture") {

    return {
        type: "SEO_SEARCH",
        keyword,
        targetDomain: "example.com",
        maxPages: 1
    };
}

function restrictedPage(status) {

    return {
        page: 1,
        html: "<html><body>Local fixture</body></html>",
        httpStatus: status,
        finalUrl: "https://www.google.com/search?q=test",
        captchaDetected: false,
        consentDetected: false,
        accessDeniedDetected: false,
        rateLimitDetected: false,
        resultsStructureRecognized: false,
        emptyResultsRecognized: false
    };
}

async function main() {

    const searchHandler = createSearchQueueHandler({
        pageProvider: async request => {

            if (request.keyword === "restricted") {
                return [restrictedPage(429)];
            }

            return [];
        }
    });

    await test("Actual BrowserQueueService accepts safe result", async () => {

        const f = createFixture(searchHandler);

        const job = f.service.enqueue(payload());

        const summary = await f.service.run();

        const output = f.service.getJob(job.id);

        assert.equal(summary.completed, 1);
        assert.equal(output.result.result.status, "INCOMPLETE");
        assert.equal(output.result.result.rankingVerified, false);
        assert.equal(output.result.retry.retries, 0);
        assert.equal(f.activePages.size, 0);
    });

    await test("Access restriction remains terminal", async () => {

        const f = createFixture(searchHandler);

        const job = f.service.enqueue(
            payload("restricted")
        );

        await f.service.run();

        const output = f.service.getJob(job.id);

        assert.equal(output.result.result.status, "RATE_LIMITED");
        assert.equal(output.result.retry.retries, 0);
        assert.equal(f.metrics.executions, 1);
        assert.equal(f.metrics.sleeps, 0);
        assert.equal(f.activePages.size, 0);
    });

    for (const unsafe of [
        null,
        {},
        { status: "FOUND" },
        { status: "NOT_FOUND" },
        { status: "SUCCESS" }
    ]) {

        await test("Unsafe search outcome rejected", async () => {

            const f = createFixture(
                async () => unsafe
            );

            f.service.enqueue(payload());

            const summary = await f.service.run();

            assert.equal(summary.failed, 1);
            assert.equal(summary.completed, 0);
            assert.equal(f.metrics.executions, 1);
            assert.equal(f.metrics.sleeps, 0);
            assert.equal(f.activePages.size, 0);
        });
    }

    await test("Non-search task behavior preserved", async () => {

        const f = createFixture(
            async () => ({ value: 123 })
        );

        const job = f.service.enqueue({
            type: "LOCAL_TEST"
        });

        const summary = await f.service.run();

        const output = f.service.getJob(job.id);

        assert.equal(summary.completed, 1);
        assert.equal(output.result.result.value, 123);
        assert.equal(f.activePages.size, 0);
    });

    await test("Handler exception releases simulated resource", async () => {

        const f = createFixture(async () => {
            throw new Error("Local fixture failure.");
        });

        f.service.enqueue(payload());

        const summary = await f.service.run();

        assert.equal(summary.failed, 1);
        assert.equal(f.metrics.created, 1);
        assert.equal(f.metrics.closed, 1);
        assert.equal(f.activePages.size, 0);
    });

    await test("Cleanup error is not retried", async () => {

        const f = createFixture(async () => {
            throw Object.assign(
                new Error("Browser cleanup failed."),
                { code: "BROWSER_CLEANUP_FAILED" }
            );
        });

        f.service.enqueue(payload());

        const summary = await f.service.run();

        assert.equal(summary.failed, 1);
        assert.equal(f.metrics.executions, 1);
        assert.equal(f.metrics.sleeps, 0);
        assert.equal(f.activePages.size, 0);
    });

    await test("Task identity is preserved", async () => {

        const f = createFixture(searchHandler);

        const job = f.service.enqueue(
            payload("identity fixture")
        );

        await f.service.run();

        const result =
            f.service.getJob(job.id).result.result;

        assert.equal(result.queue.jobId, job.id);
        assert.equal(
            result.search.result.keyword,
            "identity fixture"
        );
        assert.equal(
            result.search.result.targetDomain,
            "example.com"
        );
    });

    const capacity = createFixture(
        createSearchQueueHandler({
            pageProvider: async request => {

                await new Promise(resolve =>
                    setImmediate(resolve)
                );

                return request.keyword.startsWith("restricted")
                    ? [restrictedPage(429)]
                    : [];
            }
        })
    );

    const jobs = [];

    let incomplete = 0;
    let restricted = 0;
    let invalidResults = 0;

    const started = performance.now();

    await test("1000 jobs through actual BrowserQueueService", async () => {

        for (let i = 0; i < 1000; i++) {

            jobs.push(capacity.service.enqueue(
                payload(
                    i % 2 === 0
                        ? `restricted ${i}`
                        : `normal ${i}`
                )
            ));
        }

        const summary = await capacity.service.run();

        assert.equal(summary.completed, 1000);
        assert.equal(summary.failed, 0);
        assert.equal(summary.processed, 1000);
    });

    await test("All capacity results remain unverified", () => {

        for (const submitted of jobs) {

            const job = capacity.service.getJob(
                submitted.id
            );

            const outcome = job.result.result;

            if (outcome.status === "INCOMPLETE") {
                incomplete++;
            } else if (outcome.status === "RATE_LIMITED") {
                restricted++;
            }

            if (
                outcome.rankingVerified !== false ||
                outcome.scanComplete !== false ||
                outcome.queue.jobId !== submitted.id ||
                job.result.retry.retries !== 0
            ) {
                invalidResults++;
            }
        }

        assert.equal(incomplete, 500);
        assert.equal(restricted, 500);
        assert.equal(invalidResults, 0);
    });

    await test("All simulated pages released", () => {

        assert.equal(capacity.metrics.created, 1000);
        assert.equal(capacity.metrics.closed, 1000);
        assert.equal(capacity.activePages.size, 0);
        assert.equal(capacity.metrics.peakActive, 10);
        assert.equal(capacity.metrics.sleeps, 0);
    });

    await test("Completed jobs can be removed", () => {

        for (const job of jobs) {
            assert.equal(
                capacity.service.removeJob(job.id),
                true
            );
        }

        for (const job of jobs) {
            assert.throws(
                () => capacity.service.getJob(job.id),
                /Job not found\./
            );
        }
    });

    console.log("CAPACITY_JSON=" + JSON.stringify({
        jobs: jobs.length,
        incomplete,
        restricted,
        invalidResults,
        handlerExecutions: capacity.metrics.executions,
        createdPages: capacity.metrics.created,
        closedPages: capacity.metrics.closed,
        peakActivePages: capacity.metrics.peakActive,
        remainingPages: capacity.activePages.size,
        retriesExecuted: capacity.metrics.sleeps,
        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),
        simulatedBrowserManager: true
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
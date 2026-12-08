"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const QueueManager = require(
    "../src/queue/queue.manager"
);

const QueueScheduler = require(
    "../src/queue/queue.scheduler"
);

const QueueRetry = require(
    "../src/queue/queue.retry"
);

const {
    createSearchService
} = require("../src/search/search.service");

const {
    normalizeQueuePayload,
    normalizeQueueContext,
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

const payload = Object.freeze({
    type: "SEO_SEARCH",
    keyword: "local queue test",
    targetDomain: "example.com",
    maxPages: 10,
    language: "tr",
    country: "TR",
    includeSubdomains: false
});

function context() {

    return {
        jobId: `job_${randomUUID()}`,
        workerId: `queue_worker_${randomUUID()}`,
        browserWorkerId: `worker_${randomUUID()}`,
        attempt: 1,
        retryAttempt: 1,
        maxAttempts: 3
    };
}

const page = Object.freeze({
    evaluate: async () => {
        throw new Error("Unexpected evaluation.");
    }
});

const service = createSearchService();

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

function makeHandler(pages = []) {

    return createSearchQueueHandler({
        service,
        pageProvider: async () => pages
    });
}

async function run() {

    await test("Valid queue payload", () => {
        const request = normalizeQueuePayload(payload);
        assert.equal(request.keyword, payload.keyword);
        assert.equal(request.targetDomain, "example.com");
        assert.equal(request.type, undefined);
        assert.ok(Object.isFrozen(request));
    });

    await test("Valid queue context", () => {
        const input = context();
        const result = normalizeQueueContext(input);
        assert.equal(result.jobId, input.jobId);
        assert.equal(result.queueWorkerId, input.workerId);
        assert.equal(result.browserWorkerId, input.browserWorkerId);
        assert.ok(Object.isFrozen(result));
    });

    for (const invalid of [
        null,
        [],
        "invalid",
        {},
        { ...payload, type: "UNKNOWN" },
        { ...payload, keyword: "" },
        { ...payload, targetDomain: "invalid domain" },
        { ...payload, maxPages: 101 },
        { ...payload, html: "<html></html>" },
        { ...payload, pages: [] }
    ]) {

        await test("Reject invalid payload", () => {
            assert.throws(() => normalizeQueuePayload(invalid));
        });
    }

    for (const invalid of [
        null,
        [],
        {},
        { ...context(), jobId: "invalid" },
        { ...context(), workerId: "invalid" },
        { ...context(), browserWorkerId: "invalid" },
        { ...context(), attempt: 0 },
        { ...context(), retryAttempt: 0 },
        { ...context(), maxAttempts: 11 },
        { ...context(), retryAttempt: 4 }
    ]) {

        await test("Reject invalid context", () => {
            assert.throws(() => normalizeQueueContext(invalid));
        });
    }

    for (const invalid of [
        null,
        [],
        {},
        { pageProvider: true },
        { pageProvider: async () => [], service: {} },
        { pageProvider: async () => [], unknown: true }
    ]) {

        await test("Reject invalid handler configuration", () => {
            assert.throws(() => createSearchQueueHandler(invalid));
        });
    }

    await test("Reject invalid browser page", async () => {
        await assert.rejects(
            makeHandler()(null, payload, context())
        );
    });

    await test("Empty page collection remains incomplete", async () => {

        const result = await makeHandler()(
            page, payload, context()
        );

        assert.equal(result.status, "INCOMPLETE");
        assert.equal(result.rankingVerified, false);
        assert.equal(result.scanComplete, false);
        assert.equal(result.search.result.match, null);
    });

    for (const [httpStatus, expected] of [
        [401, "ACCESS_DENIED"],
        [403, "ACCESS_DENIED"],
        [429, "RATE_LIMITED"]
    ]) {

        await test(`HTTP ${httpStatus} restriction`, async () => {

            const result = await makeHandler([
                restrictedPage(httpStatus)
            ])(page, payload, context());

            assert.equal(result.status, expected);
            assert.equal(result.search.result.match, null);
            assert.equal(result.rankingVerified, false);
        });
    }

    await test("Provider exception is sanitized", async () => {

        const handler = createSearchQueueHandler({
            service,
            pageProvider: async () => {
                throw new Error("PRIVATE_TEST_VALUE");
            }
        });

        await assert.rejects(
            handler(page, payload, context()),
            error =>
                error.message === "Search queue processing failed."
        );
    });

    await test("Invalid provider response rejected", async () => {

        const handler = createSearchQueueHandler({
            service,
            pageProvider: async () => null
        });

        await assert.rejects(
            handler(page, payload, context())
        );
    });

    const baseline = await service.processPages(
        normalizeQueuePayload(payload),
        page,
        []
    );

    for (const invalid of [
        null,
        { ...baseline, status: "FOUND" },
        { ...baseline, rankingVerified: true },
        { ...baseline, domainVerified: true },
        { ...baseline, destinationUrlsVerified: true },
        { ...baseline, scanComplete: true },
        { ...baseline, liveNavigationPerformed: true },
        {
            ...baseline,
            result: {
                ...baseline.result,
                keyword: "different task"
            }
        },
        {
            ...baseline,
            result: {
                ...baseline.result,
                match: {}
            }
        }
    ]) {

        await test("Unsafe service output rejected", async () => {

            const handler = createSearchQueueHandler({
                pageProvider: async () => [],
                service: {
                    processPages: async () => invalid
                }
            });

            await assert.rejects(
                handler(page, payload, context()),
                /Unsafe search service result/
            );
        });
    }

    const queue = new QueueManager({
        maxJobs: 1100
    });

    let active = 0;
    let peak = 0;
    let executions = 0;
    let sleeps = 0;

    const browserWorkerId = `worker_${randomUUID()}`;

    const handler = createSearchQueueHandler({
        service,

        pageProvider: async request => {

            executions++;
            active++;
            peak = Math.max(peak, active);

            try {

                await new Promise(resolve =>
                    setImmediate(resolve)
                );

                return request.keyword.startsWith("restricted")
                    ? [restrictedPage(429)]
                    : [];

            } finally {
                active--;
            }
        }
    });

    const retry = new QueueRetry({
        maxAttempts: 3,
        baseDelayMs: 0,
        sleep: async () => { sleeps++; }
    });

    const scheduler = new QueueScheduler({
        queue,
        concurrency: 10,

        handler: retry.wrap(
            (input, ctx) => handler(
                page,
                input,
                { ...ctx, browserWorkerId }
            )
        )
    });

    const jobs = [];

    await test("Submit 1000 queue jobs", () => {

        for (let index = 0; index < 1000; index++) {

            const keyword = index % 2 === 0
                ? `restricted ${index}`
                : `normal ${index}`;

            jobs.push(queue.enqueue({
                ...payload,
                keyword
            }));
        }

        assert.equal(queue.getStatus().pending, 1000);
    });

    const started = performance.now();

    let summary;

    await test("Execute queue through real scheduler", async () => {

        summary = await scheduler.run();

        assert.equal(summary.processed, 1000);
        assert.equal(summary.completed, 1000);
        assert.equal(summary.failed, 0);
    });

    const capacityDurationMs = Number(
        (performance.now() - started).toFixed(3)
    );

    let incomplete = 0;
    let restricted = 0;

    await test("All queue results preserve task identity", () => {

        for (const submitted of jobs) {

            const job = queue.getJob(submitted.id);
            const result = job.result.result;

            assert.equal(job.state, "COMPLETED");
            assert.equal(result.queue.jobId, job.id);
            assert.equal(
                result.search.result.keyword,
                submitted.payload.keyword
            );

            assert.equal(
                result.queue.browserWorkerId,
                browserWorkerId
            );

            assert.match(
                result.queue.queueWorkerId,
                /^queue_worker_/
            );
        }
    });

    await test("All search outcomes remain unverified", () => {

        for (const submitted of jobs) {

            const result =
                queue.getJob(submitted.id).result.result;

            assert.equal(result.rankingVerified, false);
            assert.equal(result.scanComplete, false);
            assert.equal(result.search.result.match, null);

            if (result.status === "INCOMPLETE") {
                incomplete++;
            } else if (result.status === "RATE_LIMITED") {
                restricted++;
            } else {
                assert.fail("Unexpected search status.");
            }
        }

        assert.equal(incomplete, 500);
        assert.equal(restricted, 500);
    });

    await test("No automatic restriction retries", () => {

        for (const submitted of jobs) {

            const job = queue.getJob(submitted.id);

            assert.equal(job.result.retry.attempts, 1);
            assert.equal(job.result.retry.retries, 0);
        }

        assert.equal(executions, 1000);
        assert.equal(sleeps, 0);
    });

    await test("Parallel capacity and isolation", () => {
        assert.equal(peak, 10);
        assert.equal(active, 0);
    });

    await test("Queue final state", () => {

        const status = queue.getStatus();

        assert.equal(status.pending, 0);
        assert.equal(status.running, 0);
        assert.equal(status.completed, 1000);
        assert.equal(status.failed, 0);
    });

    await test("Queue result mutation isolation", () => {

        const job = queue.getJob(jobs[0].id);

        job.result.result.rankingVerified = true;

        assert.equal(
            queue.getJob(jobs[0].id)
                .result.result.rankingVerified,
            false
        );
    });

    await test("Completed task cleanup", () => {

        for (const job of jobs) {
            assert.equal(queue.removeJob(job.id), true);
        }

        assert.equal(queue.getStatus().totalJobs, 0);
    });

    await test("Scheduler shutdown", async () => {

        const status = await scheduler.stop();

        assert.equal(status.state, "STOPPED");
        assert.equal(status.busyWorkers, 0);
        assert.equal(status.stoppedWorkers, 10);
    });

    console.log("CAPACITY_JSON=" + JSON.stringify({
        jobs: 1000,
        incomplete,
        restricted,
        handlerExecutions: executions,
        peakConcurrentOperations: peak,
        retriesExecuted: sleeps,
        remainingJobs: queue.getStatus().totalJobs,
        durationMs: capacityDurationMs
    }));

    console.log(`TEST_RESULT=${passed}/${total}`);

    if (passed !== total) {
        process.exitCode = 1;
    }
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
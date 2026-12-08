"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const { performance } = require("node:perf_hooks");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const BrowserQueueService = require(
    "../src/queue/browser.queue.service"
);

const ConnectionManager = require(
    "../src/proxies/connection.manager"
);

const {
    createBrowserLauncher,
    getBrowserSession
} = require("../src/browsers/browser.launcher");

const {
    collectBrowserMetadata
} = require("../src/browsers/browser.metadata");

const {
    createSearchRequest
} = require("../src/search/search.request");

const {
    createSearchResult
} = require("../src/search/search.result");

let passed = 0;
let total = 0;

async function test(name, operation) {
    total++;
    await operation();
    passed++;
    console.log(`[OK] ${name}`);
}

function freeMemoryMB() {
    return Math.round(os.freemem() / 1024 ** 2);
}

async function run() {

    const started = performance.now();
    const initialFreeMB = freeMemoryMB();

    let manager = null;
    let queue = null;
    let browser = null;
    let worker = null;
    let launchCount = 0;
    let handlerExecutions = 0;
    let baselinePages = 0;
    let summary = null;

    const jobs = [];
    const results = [];

    try {

        await test("Available system memory", () => {
            assert.ok(initialFreeMB >= 512);
        });

        const connection = new ConnectionManager();

        await test("Connection manager initialization", async () => {
            await connection.initialize();
            assert.equal(connection.getStatus().ready, true);
        });

        await test("Direct connection configuration", () => {
            assert.equal(connection.getStatus().mode, "DIRECT");
        });

        const launcher = createBrowserLauncher();

        manager = new BrowserManager({
            maxBrowsers: 1,

            launcher: async context => {
                browser = await launcher(context);
                launchCount++;
                return browser;
            }
        });

        queue = new BrowserQueueService({

            browserManager: manager,
            concurrency: 1,
            maxJobs: 20,

            handler: async (page, payload, context) => {

                handlerExecutions++;

                const taskStarted = performance.now();

                const request = createSearchRequest(payload);

                await page.setContent(
                    "<html><head>" +
                    "<title>Integration Test</title>" +
                    "</head><body>" +
                    "<h1>Local browser test</h1>" +
                    "</body></html>"
                );

                const metadata = await collectBrowserMetadata(
                    page,
                    { workerId: context.browserWorkerId }
                );

                return createSearchResult(request, {

                    status: "INCOMPLETE",

                    browser: metadata.browser,
                    profile: metadata.profile,
                    device: metadata.device,

                    connection: {
                        mode: connection.getStatus().mode
                    },

                    pagesScanned: 0,
                    organicResultsScanned: 0,

                    history: [],

                    timing: {
                        browserLaunchMs:
                            metadata.collection.browserLaunchMs
                    },

                    durationMs: Math.round(
                        performance.now() - taskStarted
                    )
                });
            }
        });

        await test("Browser queue initialization", () => {
            assert.equal(queue.getStatus().queue.totalJobs, 0);
            assert.equal(queue.getStatus().concurrency, 1);
        });

        await test("Real browser startup", async () => {
            worker = await manager.startBrowser();
            assert.equal(worker.state, "READY");
            assert.equal(launchCount, 1);
        });

        baselinePages = (await browser.pages()).length;

        await test("Five search model jobs submitted", () => {

            for (let index = 1; index <= 5; index++) {

                const job = queue.enqueue({
                    keyword: `local integration test ${index}`,
                    targetDomain: "example.com",
                    maxPages: 10,
                    language: "tr",
                    country: "TR",
                    includeSubdomains: false
                });

                jobs.push(job.id);
            }

            assert.equal(jobs.length, 5);
            assert.equal(queue.getStatus().queue.pending, 5);
        });

        await test("Real browser queue execution", async () => {

            summary = await queue.run();

            assert.equal(summary.processed, 5);
            assert.equal(summary.completed, 5);
            assert.equal(summary.failed, 0);
        });

        await test("Completed job retrieval", () => {

            for (const id of jobs) {

                const job = queue.getJob(id);

                assert.equal(job.state, "COMPLETED");
                assert.ok(job.result);
                assert.ok(job.result.result);

                results.push({
                    jobId: id,
                    result: job.result.result,
                    retry: job.result.retry
                });
            }

            assert.equal(results.length, 5);
        });

        await test("Search result status integrity", () => {

            for (const item of results) {
                assert.equal(item.result.status, "INCOMPLETE");
                assert.equal(item.result.match, null);
                assert.equal(item.result.scanComplete, false);
            }
        });

        await test("Worker association across all jobs", () => {

            for (const item of results) {
                assert.equal(
                    item.result.browser.workerId,
                    worker.id
                );
            }
        });

        await test("Real User-Agent across all jobs", async () => {

            const expected = await browser.userAgent();

            for (const item of results) {
                assert.equal(
                    item.result.browser.userAgent,
                    expected
                );
            }
        });

        await test("Browser version consistency", () => {

            const expected = getBrowserSession(browser)
                .version.split("/")[1];

            for (const item of results) {
                assert.equal(
                    item.result.browser.version,
                    expected
                );
            }
        });

        await test("Browser reuse verification", () => {
            assert.equal(launchCount, 1);
            assert.equal(handlerExecutions, 5);
        });

        await test("Temporary profile consistency", () => {

            for (const item of results) {
                assert.equal(item.result.profile.id, null);
                assert.equal(item.result.profile.persistent, false);
            }
        });

        await test("Connection metadata integrity", () => {

            for (const item of results) {
                assert.equal(item.result.connection.mode, "DIRECT");
                assert.equal(item.result.connection.ip, null);
                assert.equal(item.result.connection.country, null);
            }
        });

        await test("Device metadata consistency", () => {

            for (const item of results) {
                assert.equal(item.result.device.type, "DESKTOP");
            }
        });

        await test("Search timing consistency", () => {

            for (const item of results) {

                assert.ok(item.result.durationMs >= 0);

                assert.equal(
                    item.result.durationMs,
                    item.result.timing.totalMs
                );
            }
        });

        await test("Queue retry metadata availability", () => {

            for (const item of results) {
                assert.ok(item.retry);
                assert.equal(item.retry.attempts, 1);
                assert.equal(item.retry.retries, 0);
            }
        });

        await test("Unmeasured ranking protection", () => {

            for (const item of results) {

                assert.equal(item.result.pagesScanned, 0);
                assert.equal(item.result.organicResultsScanned, 0);
                assert.equal(item.result.search.httpStatus, null);
                assert.equal(item.result.search.finalSearchUrl, null);
                assert.equal(item.result.match, null);
            }
        });

        await test("Automatic task page cleanup", async () => {

            assert.equal(
                (await browser.pages()).length,
                baselinePages
            );
        });

        await test("Queue final state consistency", () => {

            const status = queue.getStatus().queue;

            assert.equal(status.pending, 0);
            assert.equal(status.running, 0);
            assert.equal(status.completed, 5);
            assert.equal(status.failed, 0);
        });

        await test("Browser health after queue execution", async () => {

            const health = await manager.checkHealth();

            assert.equal(health.total, 1);
            assert.equal(health.healthy, 1);
        });

        await test("Completed job cleanup", () => {

            for (const id of jobs) {
                queue.removeJob(id);
            }

            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

        await test("Integrated graceful shutdown", async () => {

            const shutdown = await queue.shutdown();

            assert.equal(shutdown.success, true);
            assert.equal(
                manager.getStatus().pool.totalBrowsers,
                0
            );
        });

        await test("Browser session cleanup", () => {
            assert.equal(getBrowserSession(browser), null);
        });

        console.log("\n=== INTEGRATED SEARCH RESULT ===");

        console.log(JSON.stringify(
            results[0],
            null,
            4
        ));

        const durations = results.map(
            item => item.result.durationMs
        );

        const averageDurationMs = Math.round(
            durations.reduce((sum, value) => sum + value, 0) /
            durations.length
        );

        console.log("\n=== INTEGRATION PERFORMANCE ===");

        console.log(JSON.stringify({

            jobs: results.length,
            browserLaunches: launchCount,
            handlerExecutions,

            batchDurationMs: summary.durationMs,

            averageTaskDurationMs: averageDurationMs,

            minTaskDurationMs: Math.min(...durations),

            maxTaskDurationMs: Math.max(...durations),

            jobsPerSecond: summary.durationMs > 0
                ? Number(
                    (results.length * 1000 / summary.durationMs)
                        .toFixed(2)
                )
                : null,

            memory: {
                initialFreeMB,
                finalFreeMB: freeMemoryMB()
            }

        }, null, 4));

        console.log("\n=== FINAL BROWSER INTEGRATION REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total,
                passed,
                failed: total - passed
            },

            realBrowser: true,
            realBrowserMetadata: true,
            queueIntegration: true,
            searchModelIntegration: true,
            browserReuse: true,

            completedJobs: results.length,

            remainingJobs:
                queue.getStatus().queue.totalJobs,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers,

            persistentProfile: false,
            connectionIpMeasured: false,
            realRankingVerified: false,

            externalTestRequests: 0,
            googleRequests: 0,

            durationMs: Math.round(
                performance.now() - started
            )

        }, null, 4));

        console.log(
            `\nBROWSER INTEGRATION TEST: ${passed}/${total} SUCCESS`
        );

    } finally {

        if (queue) {
            await queue.shutdown();
        } else if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== BROWSER INTEGRATION ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
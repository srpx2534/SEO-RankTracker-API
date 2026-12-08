"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const BrowserQueueService = require(
    "../src/queue/browser.queue.service"
);

const {
    createBrowserLauncher
} = require("../src/browsers/browser.launcher");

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

        console.error(
            `[FAIL] ${name}: ${error.message}`
        );

        process.exitCode = 1;
    }
}

function payload(keyword) {

    return {
        type: "SEO_SEARCH",
        keyword,
        targetDomain: "example.com",
        maxPages: 1
    };
}

function restrictedPage(html) {

    return {
        page: 1,
        html,
        httpStatus: 429,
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

    const started = performance.now();

    let browser = null;
    let manager = null;
    let service = null;

    let browserVersion = null;
    let launchMs = null;
    let initialPageCount = null;
    let finalPageCount = null;

    let sleeps = 0;
    let providerCalls = 0;
    let handlerCalls = 0;
    let shutdownVerified = false;

    const observedPages = [];

    const capacity = {
        jobs: 0,
        incomplete: 0,
        restricted: 0,
        failed: 0,
        invalidResults: 0,
        closedPages: 0,
        remainingPages: 0,
        durationMs: null
    };

    const launcher = createBrowserLauncher({
        headless: true
    });

    try {

        manager = new BrowserManager({

            maxBrowsers: 1,

            launcher: async context => {

                const launchStarted = performance.now();

                browser = await launcher(context);

                launchMs = Number(
                    (
                        performance.now() -
                        launchStarted
                    ).toFixed(3)
                );

                return browser;
            }
        });

        await test("Real Chrome browser starts", async () => {

            await manager.startBrowser();

            assert.ok(browser);

            browserVersion = await browser.version();

            assert.ok(
                /Chrome|Chromium/i.test(browserVersion)
            );
        });

        if (!browser) {
            throw new Error("Browser startup prerequisite failed.");
        }

        await test("Initial browser capacity", async () => {

            const status = manager.getStatus();

            assert.equal(status.pool.totalBrowsers, 1);
            assert.equal(status.pool.available, 1);
            assert.equal(status.metrics.activeTasks, 0);

            initialPageCount = (
                await browser.pages()
            ).length;
        });

        const searchHandler = createSearchQueueHandler({

            pageProvider: async (request, page) => {

                providerCalls++;

                await page.setContent(
                    "<!doctype html>" +
                    "<html><head>" +
                    "<title>Local integration fixture</title>" +
                    "</head><body>" +
                    "<main id='fixture'>Local test</main>" +
                    "</body></html>"
                );

                const value = await page.evaluate(() => {

                    return document
                        .querySelector("#fixture")
                        .textContent;
                });

                assert.equal(value, "Local test");

                if (
                    request.keyword.startsWith("restricted")
                ) {

                    return [
                        restrictedPage(
                            await page.content()
                        )
                    ];
                }

                return [];
            }
        });

        service = new BrowserQueueService({

            browserManager: manager,

            concurrency: 1,

            maxJobs: 200,

            retryOptions: {

                maxAttempts: 3,

                baseDelayMs: 0,

                sleep: async () => {
                    sleeps++;
                }
            },

            handler: async (page, input, context) => {

                handlerCalls++;

                observedPages.push(page);

                if (input.keyword === "local failure") {

                    throw new Error(
                        "Intentional local task failure."
                    );
                }

                if (input.keyword === "unsafe outcome") {

                    return {
                        status: "FOUND"
                    };
                }

                return searchHandler(
                    page,
                    input,
                    context
                );
            }
        });

        const normal = service.enqueue(
            payload("normal fixture")
        );

        const restricted = service.enqueue(
            payload("restricted fixture")
        );

        const failed = service.enqueue(
            payload("local failure")
        );

        const unsafe = service.enqueue(
            payload("unsafe outcome")
        );

        let firstSummary = null;

        await test("Real browser queue execution", async () => {

            firstSummary = await service.run();

            assert.equal(firstSummary.processed, 4);
            assert.equal(firstSummary.completed, 2);
            assert.equal(firstSummary.failed, 2);
        });

        await test("Normal result remains incomplete", () => {

            const job = service.getJob(normal.id);

            assert.equal(
                job.result.result.status,
                "INCOMPLETE"
            );

            assert.equal(
                job.result.result.rankingVerified,
                false
            );

            assert.equal(job.result.retry.retries, 0);
        });

        await test("Restriction result remains terminal", () => {

            const job = service.getJob(restricted.id);

            assert.equal(
                job.result.result.status,
                "RATE_LIMITED"
            );

            assert.equal(job.result.retry.attempts, 1);
            assert.equal(job.result.retry.retries, 0);
        });

        await test("Failed task is isolated", () => {

            const job = service.getJob(failed.id);

            assert.equal(job.state, "FAILED");
        });

        await test("Unsafe search result is rejected", () => {

            const job = service.getJob(unsafe.id);

            assert.equal(job.state, "FAILED");
        });

        await test("All initial real pages are closed", () => {

            assert.equal(observedPages.length, 4);

            for (const page of observedPages) {

                assert.equal(page.isClosed(), true);
            }
        });

        await test("Browser lease is released", () => {

            const status = manager.getStatus();

            assert.equal(status.metrics.activeTasks, 0);
            assert.equal(status.pool.available, 1);
        });

        await test("Browser page count returns to baseline", async () => {

            const count = (
                await browser.pages()
            ).length;

            assert.equal(count, initialPageCount);
        });

        await test("Actual browser task metrics", () => {

            const metrics = manager.getStatus().metrics;

            assert.equal(metrics.totalTasks, 4);
            assert.equal(metrics.successfulTasks, 2);
            assert.equal(metrics.failedTasks, 2);
            assert.equal(metrics.activeTasks, 0);
        });

        await test("No automatic retries", () => {

            assert.equal(sleeps, 0);
            assert.equal(handlerCalls, 4);
            assert.equal(providerCalls, 2);
        });

        await test("Initial job cleanup", () => {

            for (const job of [
                normal,
                restricted,
                failed,
                unsafe
            ]) {

                assert.equal(
                    service.removeJob(job.id),
                    true
                );

                assert.throws(
                    () => service.getJob(job.id),
                    /Job not found\./
                );
            }

            assert.equal(
                service.getStatus().queue.totalJobs,
                0
            );
        });

        const jobs = [];

        const capacityStarted = performance.now();

        await test("100 real browser jobs submitted", () => {

            for (let i = 0; i < 100; i++) {

                jobs.push(
                    service.enqueue(
                        payload(
                            i % 2 === 0
                                ? `restricted ${i}`
                                : `normal ${i}`
                        )
                    )
                );
            }

            capacity.jobs = jobs.length;

            assert.equal(capacity.jobs, 100);
        });

        await test("100 real browser jobs executed", async () => {

            const summary = await service.run();

            capacity.failed = summary.failed;

            assert.equal(summary.processed, 100);
            assert.equal(summary.completed, 100);
            assert.equal(summary.failed, 0);
        });

        capacity.durationMs = Number(
            (
                performance.now() -
                capacityStarted
            ).toFixed(3)
        );

        await test("Capacity result integrity", () => {

            for (const submitted of jobs) {

                const job = service.getJob(
                    submitted.id
                );

                const outcome = job.result.result;

                if (outcome.status === "INCOMPLETE") {

                    capacity.incomplete++;

                } else if (
                    outcome.status === "RATE_LIMITED"
                ) {

                    capacity.restricted++;

                } else {

                    capacity.invalidResults++;
                }

                if (
                    outcome.rankingVerified !== false ||
                    outcome.scanComplete !== false ||
                    outcome.queue.jobId !== submitted.id ||
                    outcome.search.result.match !== null ||
                    job.result.retry.retries !== 0
                ) {

                    capacity.invalidResults++;
                }
            }

            assert.equal(capacity.incomplete, 50);
            assert.equal(capacity.restricted, 50);
            assert.equal(capacity.invalidResults, 0);
        });

        await test("All 100 capacity pages are closed", () => {

            const pages = observedPages.slice(4);

            assert.equal(pages.length, 100);

            capacity.closedPages = pages.filter(
                page => page.isClosed()
            ).length;

            capacity.remainingPages =
                pages.length - capacity.closedPages;

            assert.equal(capacity.closedPages, 100);
            assert.equal(capacity.remainingPages, 0);
        });

        await test("Final browser page count", async () => {

            finalPageCount = (
                await browser.pages()
            ).length;

            assert.equal(
                finalPageCount,
                initialPageCount
            );
        });

        await test("Final browser metrics", () => {

            const status = manager.getStatus();

            assert.equal(
                status.metrics.totalTasks,
                104
            );

            assert.equal(
                status.metrics.successfulTasks,
                102
            );

            assert.equal(
                status.metrics.failedTasks,
                2
            );

            assert.equal(status.metrics.activeTasks, 0);
            assert.equal(status.pool.available, 1);
            assert.equal(handlerCalls, 104);
            assert.equal(providerCalls, 102);
            assert.equal(sleeps, 0);
        });

        await test("Capacity job cleanup", () => {

            for (const job of jobs) {

                assert.equal(
                    service.removeJob(job.id),
                    true
                );

                assert.throws(
                    () => service.getJob(job.id),
                    /Job not found\./
                );
            }

            assert.equal(
                service.getStatus().queue.totalJobs,
                0
            );
        });

    } finally {

        await test("Real browser shutdown", async () => {

            if (service) {

                const result = await service.shutdown();

                assert.equal(result.success, true);
                assert.equal(result.remainingBrowsers, 0);
                assert.equal(result.pendingJobs, 0);

            } else if (manager) {

                await manager.shutdown();
            }

            assert.ok(browser);

            assert.equal(
                manager.getStatus().pool.totalBrowsers,
                0
            );

            assert.equal(browser.connected, false);

            shutdownVerified = true;
        });

        if (browser?.connected) {

            await browser.close();
        }
    }

    console.log(
        "CAPACITY_JSON=" +
        JSON.stringify({

            ...capacity,

            browserVersion,
            launchMs,

            initialPageCount,
            finalPageCount,

            totalHandlerCalls: handlerCalls,
            totalProviderCalls: providerCalls,

            totalObservedPages: observedPages.length,

            totalClosedPages: observedPages.filter(
                page => page.isClosed()
            ).length,

            retriesExecuted: sleeps,

            shutdownVerified,

            realBrowserUsed: true,

            durationTotalMs: Number(
                (
                    performance.now() -
                    started
                ).toFixed(3)
            )
        })
    );

    console.log(`TEST_RESULT=${passed}/${total}`);

    if (passed !== total) {

        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(`[FAIL] Fatal: ${error.message}`);

    process.exitCode = 1;
});
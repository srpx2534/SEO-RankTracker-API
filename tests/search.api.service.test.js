"use strict";

const assert = require("node:assert/strict");
const { createServer } = require("../src/server");
const config = require("../src/config/server.config");

const {
    createBrowserLauncher
} = require("../src/browsers/browser.launcher");

let passed = 0;

async function test(name, operation) {
    try {
        await operation();
        passed++;
        console.log(`[OK] ${name}`);
    } catch (error) {
        console.error(`[FAIL] ${name}: ${error.message}`);
        process.exitCode = 1;
    }
}

async function main() {

    let server;
    let browser;
    let providerCalls = 0;
    let initialPageCount = 0;

    const pages = [];
    const requests = [];
    const ids = [];

    const launcher = createBrowserLauncher({
        headless: true
    });

    await test("Invalid provider rejected", async () => {
        await assert.rejects(
            createServer({ pageProvider: "invalid" }),
            /Page provider is required/
        );
    });

    try {

        await test("Central service server initialization", async () => {

            server = await createServer({

                maxBrowsers: 1,

                launcher: async context => {
                    browser = await launcher(context);
                    return browser;
                },

                pageProvider: async (request, page, queue) => {

                    providerCalls++;

                    pages.push(page);

                    requests.push({
                        request,
                        queue
                    });

                    await page.setContent(
                        "<html><body>" +
                        "<main id='fixture'>Local fixture</main>" +
                        "</body></html>"
                    );

                    assert.equal(
                        await page.evaluate(() =>
                            document.querySelector("#fixture").textContent
                        ),
                        "Local fixture"
                    );

                    if (request.keyword.startsWith("restricted")) {

                        return [{
                            page: 1,
                            html: await page.content(),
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

                    if (request.keyword === "provider failure") {
                        throw new Error("Private provider error");
                    }

                    return [];
                }
            });

            assert.ok(server.services.queueService);
        });

        if (!server) {
            throw new Error("Server initialization prerequisite failed.");
        }

        async function request(method, url, payload, auth = true) {

            return server.app.inject({
                method,
                url,
                headers: auth
                    ? { "x-api-key": config.apiKey }
                    : {},
                ...(payload === undefined ? {} : { payload })
            });
        }

        async function submit(keyword) {

            const response = await request(
                "POST",
                "/api/search",
                {
                    keyword,
                    targetDomain: "EXAMPLE.COM",
                    maxPages: 1,
                    language: "tr-TR",
                    country: "TR"
                }
            );

            assert.equal(response.statusCode, 202);

            const job = response.json().data;

            assert.equal(job.state, "PENDING");
            assert.equal(job.result, null);

            ids.push(job.id);

            return job.id;
        }

        const queue = server.services.queueService;

        await test("Real Chrome starts", async () => {

            await server.services.browserManager.startBrowser();

            assert.ok(browser);

            assert.match(
                await browser.version(),
                /Chrome|Chromium/i
            );

            initialPageCount = (await browser.pages()).length;
        });

        await test("Unauthorized request isolated", async () => {

            const response = await request(
                "POST",
                "/api/search",
                {
                    keyword: "unauthorized",
                    targetDomain: "example.com"
                },
                false
            );

            assert.equal(response.statusCode, 401);
            assert.equal(providerCalls, 0);
            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

        await test("External provider injection rejected", async () => {

            const response = await request(
                "POST",
                "/api/search",
                {
                    keyword: "invalid",
                    targetDomain: "example.com",
                    pageProvider: "external"
                }
            );

            assert.equal(response.statusCode, 422);
            assert.equal(providerCalls, 0);
        });

        let normal;
        let restricted;
        let failed;

        await test("API submits central service jobs", async () => {

            normal = await submit("normal fixture");
            restricted = await submit("restricted fixture");
            failed = await submit("provider failure");

            assert.equal(new Set(ids).size, 3);
            assert.equal(providerCalls, 0);
        });

        await test("API starts actual browser queue", async () => {

            const response = await request(
                "POST",
                "/api/queue/run",
                {}
            );

            assert.equal(response.statusCode, 202);
            assert.equal(response.json().data.accepted, true);

            const deadline = Date.now() + 30000;

            while (Date.now() < deadline) {

                const status = queue.getStatus().queue;

                if (status.pending === 0 && status.running === 0) {
                    return;
                }

                await new Promise(resolve => setTimeout(resolve, 25));
            }

            throw new Error("Queue completion timeout.");
        });

        await test("Central service receives normalized request", () => {

            assert.equal(requests.length, 3);

            for (const item of requests) {

                assert.equal(item.request.targetDomain, "example.com");
                assert.equal(item.request.language, "tr-TR");
                assert.equal(item.request.country, "TR");
                assert.equal(item.request.maxPages, 1);
                assert.ok(ids.includes(item.queue.jobId));
            }
        });

        await test("Normal outcome remains unverified", () => {

            const job = queue.getJob(normal);
            const outcome = job.result.result;

            assert.equal(job.state, "COMPLETED");
            assert.equal(outcome.status, "INCOMPLETE");
            assert.equal(outcome.rankingVerified, false);
            assert.equal(outcome.scanComplete, false);
            assert.equal(outcome.search.result.match, null);
        });

        await test("Restriction remains terminal", () => {

            const job = queue.getJob(restricted);

            assert.equal(job.state, "COMPLETED");
            assert.equal(job.result.result.status, "RATE_LIMITED");
            assert.equal(job.result.retry.attempts, 1);
            assert.equal(job.result.retry.retries, 0);
        });

        await test("Provider failure isolated", () => {

            assert.equal(queue.getJob(failed).state, "FAILED");
            assert.equal(providerCalls, 3);
        });

        await test("Public result contract safely integrated", async () => {

            for (const id of ids) {

                const response = await request(
                    "GET",
                    "/api/search/" + id
                );

                assert.equal(response.statusCode, 200);
                const publicResult =
                    response.json().data.result;

                if (id === failed) {

                    assert.equal(publicResult, null);

                } else {

                    assert.ok(publicResult);

                    assert.equal(
                        publicResult.status,
                        id === restricted
                            ? "RATE_LIMITED"
                            : "INCOMPLETE"
                    );

                    assert.equal(
                        publicResult.rankingVerified,
                        false
                    );

                    assert.equal(publicResult.match, null);
                    assert.equal(publicResult.scanComplete, false);

                    assert.equal(
                        publicResult.accessRestricted,
                        id === restricted
                    );

                    assert.equal(publicResult.retry.attempts, 1);
                    assert.equal(publicResult.retry.retries, 0);
                }

                assert.equal(
                    response.body.includes("Private provider error"),
                    false
                );
            }
        });

        await test("Browser pages and leases released", async () => {

            assert.equal(pages.length, 3);

            assert.ok(pages.every(page => page.isClosed()));

            assert.equal(
                (await browser.pages()).length,
                initialPageCount
            );

            const status =
                server.services.browserManager.getStatus();

            assert.equal(status.metrics.activeTasks, 0);
            assert.equal(status.pool.available, 1);
        });

        await test("Completed jobs removable through API", async () => {

            for (const id of ids) {

                const response = await request(
                    "DELETE",
                    "/api/queue/jobs/" + id
                );

                assert.equal(response.statusCode, 200);
                assert.equal(response.json().data.removed, true);
            }

            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

    } finally {

        await test("Real browser and server shutdown", async () => {

            assert.ok(server);

            const result = await server.shutdown();

            assert.equal(result.success, true);
            assert.equal(result.remainingBrowsers, 0);
            assert.equal(result.pendingJobs, 0);
            assert.equal(browser.connected, false);
        });

        if (browser?.connected) {
            await browser.close();
        }
    }

    console.log(`TEST_RESULT=${passed}/15`);

    if (passed !== 15) {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(`[FAIL] Fatal: ${error.message}`);
    process.exitCode = 1;
});
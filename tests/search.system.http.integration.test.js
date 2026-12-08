"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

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

        throw error;
    }
}

async function main() {

    let server;
    let browser;
    let initialPages = 0;
    let capacity;
    let baseUrl;
    let httpRequests = 0;
    let activeHttpRequests = 0;
    let peakHttpRequests = 0;
    let httpServerStarted = false;
    let httpServerClosed = false;

    const observedPages = [];
    const providerCalls = new Map();
    const jobs = [];

    const launcher = createBrowserLauncher({
        headless: true
    });

    const privateMarker = "PRIVATE_PROVIDER_FAILURE";

    try {

        await test("Central API initialization", async () => {

            server = await createServer({

                maxBrowsers: 1,

                launcher: async context => {

                    browser = await launcher(context);

                    return browser;
                },

                pageProvider: async (request, page) => {

                    observedPages.push(page);

                    providerCalls.set(
                        request.keyword,
                        (providerCalls.get(request.keyword) || 0) + 1
                    );

                    await page.setContent(
                        "<html><body>" +
                        "<main id='fixture'>Local API test</main>" +
                        "</body></html>"
                    );

                    assert.equal(
                        await page.evaluate(() =>
                            document.querySelector("#fixture").textContent
                        ),
                        "Local API test"
                    );

                    if (request.keyword.startsWith("failure-")) {

                        throw new Error(privateMarker);
                    }

                    if (request.keyword.startsWith("restricted-")) {

                        return [{
                            page: 1,
                            html: await page.content(),
                            httpStatus: 429,
                            finalUrl:
                                "https://www.google.com/search?q=test",
                            captchaDetected: false,
                            consentDetected: false,
                            accessDeniedDetected: false,
                            rateLimitDetected: false,
                            resultsStructureRecognized: false,
                            emptyResultsRecognized: false
                        }];
                    }

                    return [];
                }
            });

            assert.ok(server.app);
            assert.ok(server.services.queueService);
            assert.ok(server.services.browserManager);
        });

        await test("Real HTTP server starts on loopback", async () => {

            baseUrl = await server.app.listen({
                host: "127.0.0.1",
                port: 0
            });

            const address = server.app.server.address();

            assert.ok(address);
            assert.equal(address.address, "127.0.0.1");
            assert.ok(address.port > 0);
            assert.equal(server.app.server.listening, true);

            assert.equal(
                new URL(baseUrl).hostname,
                "127.0.0.1"
            );

            httpServerStarted = true;
        });

        const queue = server.services.queueService;

        async function request(method, url, payload, auth = true) {

            const headers = {};

            if (auth) {
                headers["x-api-key"] = config.apiKey;
            }

            const options = {
                method,
                headers,
                signal: AbortSignal.timeout(30000)
            };

            if (payload !== undefined) {

                headers["content-type"] = "application/json";

                options.body = JSON.stringify(payload);
            }

            httpRequests++;
            activeHttpRequests++;

            peakHttpRequests = Math.max(
                peakHttpRequests,
                activeHttpRequests
            );

            try {

                const response = await fetch(
                    new URL(url, baseUrl),
                    options
                );

                const body = await response.text();

                return {
                    statusCode: response.status,
                    body,
                    json: () => JSON.parse(body)
                };

            } finally {

                activeHttpRequests--;
            }
        }

        function payload(keyword) {

            return {
                keyword,
                targetDomain: "EXAMPLE.COM",
                maxPages: 1,
                language: "tr-TR",
                country: "TR"
            };
        }

        async function submit(keyword) {

            const response = await request(
                "POST",
                "/api/search",
                payload(keyword)
            );

            assert.equal(response.statusCode, 202);

            const job = response.json().data;

            assert.equal(job.state, "PENDING");
            assert.equal(job.result, null);

            return {
                id: job.id,
                keyword
            };
        }

        async function readJob(id) {

            const response = await request(
                "GET",
                "/api/search/" + id
            );

            assert.equal(response.statusCode, 200);

            assert.equal(
                response.body.includes(privateMarker),
                false
            );

            return response.json().data;
        }

        async function waitForJobs(items, timeoutMs = 120000) {

            const deadline = performance.now() + timeoutMs;

            const terminal = new Set([
                "COMPLETED",
                "FAILED",
                "CANCELLED"
            ]);

            while (performance.now() < deadline) {

                if (items.every(item =>
                    terminal.has(queue.getJob(item.id).state)
                )) {

                    return;
                }

                await new Promise(resolve =>
                    setTimeout(resolve, 100)
                );
            }

            throw new Error("Queue completion timeout.");
        }

        await test("Unauthorized submission rejected", async () => {

            const response = await request(
                "POST",
                "/api/search",
                payload("unauthorized"),
                false
            );

            assert.equal(response.statusCode, 401);
            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

        await test("Unauthorized queue listing rejected", async () => {

            const response = await request(
                "GET",
                "/api/queue/jobs",
                undefined,
                false
            );

            assert.equal(response.statusCode, 401);
        });

        await test("Unauthorized queue execution rejected", async () => {

            const response = await request(
                "POST",
                "/api/queue/run",
                undefined,
                false
            );

            assert.equal(response.statusCode, 401);
        });

        await test("Invalid page limit rejected", async () => {

            const response = await request(
                "POST",
                "/api/search",
                {
                    ...payload("invalid-limit"),
                    maxPages: 101
                }
            );

            assert.ok(
                [400, 422].includes(response.statusCode)
            );

            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

        await test("Unknown payload fields rejected", async () => {

            const response = await request(
                "POST",
                "/api/search",
                {
                    ...payload("invalid-html"),
                    html: "<html>Untrusted input</html>"
                }
            );

            assert.ok(
                [400, 422].includes(response.statusCode)
            );

            assert.equal(queue.getStatus().queue.totalJobs, 0);
        });

        await test("Real Chrome initialization", async () => {

            await server.services.browserManager.startBrowser();

            assert.ok(browser);

            assert.match(
                await browser.version(),
                /Chrome|Chromium/i
            );

            initialPages = (await browser.pages()).length;
        });

        const started = performance.now();

        await test("100 concurrent API submissions", async () => {

            const submitted = await Promise.all(

                Array.from({ length: 100 }, (_, index) => {

                    const mode = index % 4;

                    const prefix = mode < 2
                        ? "normal-"
                        : mode === 2
                            ? "restricted-"
                            : "failure-";

                    return submit(prefix + index);
                })
            );

            jobs.push(...submitted);

            assert.equal(jobs.length, 100);
        });

        await test("Unique job identifiers", async () => {

            assert.equal(
                new Set(jobs.map(job => job.id)).size,
                100
            );
        });

        await test("Pending queue integrity", async () => {

            assert.equal(queue.getStatus().queue.totalJobs, 100);

            for (const job of jobs) {

                assert.equal(
                    queue.getJob(job.id).state,
                    "PENDING"
                );
            }
        });

        await test("Pending results are not published", async () => {

            const results = await Promise.all(
                jobs.map(job => readJob(job.id))
            );

            assert.ok(
                results.every(job =>
                    job.state === "PENDING" &&
                    job.result === null
                )
            );
        });

        await test("Unauthorized job lookup rejected", async () => {

            const response = await request(
                "GET",
                "/api/search/" + jobs[0].id,
                undefined,
                false
            );

            assert.equal(response.statusCode, 401);
        });

        await test("Queue execution through REST API", async () => {

            const response = await request(
                "POST",
                "/api/queue/run"
            );

            assert.ok(
                [200, 202].includes(response.statusCode)
            );
        });

        await test("All 100 jobs reach terminal state", async () => {

            await waitForJobs(jobs);
        });

        let incomplete = 0;
        let restricted = 0;
        let failed = 0;

        const published = new Map();

        await test("100 concurrent result retrievals", async () => {

            const results = await Promise.all(
                jobs.map(async item => ({
                    item,
                    data: await readJob(item.id)
                }))
            );

            for (const { item, data } of results) {

                assert.equal(data.id, item.id);

                assert.equal(
                    data.payload.keyword,
                    item.keyword
                );

                assert.equal(
                    data.payload.targetDomain,
                    "example.com"
                );

                published.set(item.id, data);
            }

            assert.equal(published.size, 100);
        });

        await test("Normal results remain incomplete", async () => {

            for (const item of jobs) {

                if (!item.keyword.startsWith("normal-")) {
                    continue;
                }

                const data = published.get(item.id);

                assert.equal(data.state, "COMPLETED");
                assert.equal(data.result.status, "INCOMPLETE");
                assert.equal(data.result.accessRestricted, false);

                incomplete++;
            }

            assert.equal(incomplete, 50);
        });

        await test("Restricted results remain terminal", async () => {

            for (const item of jobs) {

                if (!item.keyword.startsWith("restricted-")) {
                    continue;
                }

                const data = published.get(item.id);

                assert.equal(data.state, "COMPLETED");
                assert.equal(data.result.status, "RATE_LIMITED");
                assert.equal(data.result.accessRestricted, true);
                assert.equal(data.result.retry.attempts, 1);
                assert.equal(data.result.retry.retries, 0);

                restricted++;
            }

            assert.equal(restricted, 25);
        });

        await test("Provider failures isolated", async () => {

            for (const item of jobs) {

                if (!item.keyword.startsWith("failure-")) {
                    continue;
                }

                const data = published.get(item.id);

                assert.equal(data.state, "FAILED");
                assert.equal(data.result, null);

                failed++;
            }

            assert.equal(failed, 25);
        });

        await test("Unverified rankings never published", async () => {

            for (const data of published.values()) {

                if (!data.result) {
                    continue;
                }

                assert.equal(data.result.match, null);
                assert.equal(data.result.rankingVerified, false);
                assert.equal(data.result.domainVerified, false);
                assert.equal(data.result.destinationUrlsVerified, false);
                assert.equal(data.result.scanComplete, false);
                assert.equal(data.result.liveNavigationPerformed, false);
            }
        });

        await test("Public result field allowlist", async () => {

            const expected = [
                "status",
                "keyword",
                "targetDomain",
                "match",
                "rankingVerified",
                "domainVerified",
                "destinationUrlsVerified",
                "scanComplete",
                "liveNavigationPerformed",
                "accessRestricted",
                "durationMs",
                "retry"
            ].sort();

            for (const data of published.values()) {

                if (!data.result) {
                    continue;
                }

                assert.deepEqual(
                    Object.keys(data.result).sort(),
                    expected
                );

                assert.deepEqual(
                    Object.keys(data.result.retry).sort(),
                    ["attempts", "durationMs", "retries"]
                );
            }
        });

        await test("No duplicate provider execution", async () => {

            assert.equal(providerCalls.size, 100);

            for (const count of providerCalls.values()) {

                assert.equal(count, 1);
            }
        });

        await test("Browser page cleanup", async () => {

            assert.equal(observedPages.length, 100);

            assert.ok(
                observedPages.every(page => page.isClosed())
            );

            assert.equal(
                (await browser.pages()).length,
                initialPages
            );
        });

        await test("Browser lease cleanup", async () => {

            const state =
                server.services.browserManager.getStatus();

            assert.equal(state.metrics.activeTasks, 0);
            assert.equal(state.pool.available, 1);
        });

        const durationMs = Number(
            (performance.now() - started).toFixed(3)
        );

        capacity = {

            submittedJobs: 100,
            uniqueJobs: 100,

            incomplete,
            restricted,
            failed,

            providerExecutions: 100,
            duplicateExecutions: 0,

            closedPages: 100,
            remainingTaskPages: 0,

            concurrentSubmissions: 100,
            concurrentResultRetrievals: 100,

            durationMs,

            jobsPerSecond: Number(
                (100000 / durationMs).toFixed(3)
            ),

            realBrowserUsed: true,
            liveGoogleNavigation: false,
            rankingVerified: false
        };

        await test("Unauthorized deletion rejected", async () => {

            const response = await request(
                "DELETE",
                "/api/queue/jobs/" + jobs[0].id,
                undefined,
                false
            );

            assert.equal(response.statusCode, 401);
            assert.equal(queue.getStatus().queue.totalJobs, 100);
        });

        await test("100 terminal jobs removable through API", async () => {

            const responses = await Promise.all(

                jobs.map(job => request(
                    "DELETE",
                    "/api/queue/jobs/" + job.id
                ))
            );

            for (const response of responses) {

                assert.equal(response.statusCode, 200);
                assert.equal(response.json().data.removed, true);
            }
        });

        await test("HTTP request concurrency verified", async () => {

            assert.ok(httpRequests >= 400);

            assert.equal(activeHttpRequests, 0);

            assert.ok(peakHttpRequests >= 100);

            assert.equal(httpServerStarted, true);

            assert.equal(
                server.app.server.listening,
                true
            );
        });

        await test("Final queue empty", async () => {

            assert.equal(
                queue.getStatus().queue.totalJobs,
                0
            );
        });

    } finally {

        if (server) {

            await test("Server and browser shutdown", async () => {

                try {

                    const result = await server.shutdown();

                    assert.equal(result.success, true);
                    assert.equal(result.remainingBrowsers, 0);
                    assert.equal(result.pendingJobs, 0);

                    if (browser) {

                        assert.equal(browser.connected, false);
                    }

                } finally {

                    if (browser?.connected) {

                        await browser.close();
                    }
                }
            });
        }
    }

    await test("HTTP server socket closed", async () => {

        assert.equal(
            server.app.server.listening,
            false
        );

        await assert.rejects(
            fetch(
                new URL("/api/queue/jobs", baseUrl),
                {
                    headers: {
                        "x-api-key": config.apiKey
                    },
                    signal: AbortSignal.timeout(5000)
                }
            ),
            error => {

                assert.ok(
                    error instanceof TypeError
                );

                return true;
            }
        );

        httpServerClosed = true;
    });

    assert.equal(passed, 30);

    capacity = {
        ...capacity,
        httpRequests,
        peakHttpRequests,
        activeHttpRequests,
        actualHttpTransport: true,
        loopbackOnly: true,
        httpServerStarted,
        httpServerClosed
    };

    console.log(
        "CAPACITY_JSON=" + JSON.stringify(capacity)
    );

    console.log(`TEST_RESULT=${passed}/30`);
}

main().catch(error => {

    console.error(`[FAIL] Fatal: ${error.message}`);

    process.exitCode = 1;
});
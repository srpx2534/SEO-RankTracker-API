"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const os = require("node:os");
const http = require("node:http");

const MAX_HTTP_SOCKETS = 100;

async function settleBatch(operations) {

    const results = await Promise.allSettled(operations);

    const failures = results.filter(
        item => item.status === "rejected"
    );

    if (failures.length > 0) {

        throw new AggregateError(

            failures.map(item => item.reason),

            `${failures.length} HTTP operations failed: ` +

            failures.map(item =>

                item.reason?.code ||

                item.reason?.cause?.code ||

                item.reason?.message ||

                "UNKNOWN"

            ).slice(0, 10).join(", ")
        );
    }

    return results.map(item => item.value);
}

const httpAgent = new http.Agent({

    keepAlive: true,

    keepAliveMsecs: 1000,

    maxSockets: MAX_HTTP_SOCKETS,

    maxTotalSockets: MAX_HTTP_SOCKETS,

    maxFreeSockets: 20,

    scheduling: "fifo"
});

const transportMetrics = {

    connectionLimit: MAX_HTTP_SOCKETS,

    requestsStarted: 0,

    requestsCompleted: 0,

    requestErrors: 0,

    reusedSocketRequests: 0,

    peakActiveSockets: 0,

    peakQueuedRequests: 0,

    automaticRetries: 0
};

function countAgentEntries(collection) {

    return Object.values(collection)
        .reduce(
            (sum, entries) => sum + entries.length,
            0
        );
}

function sampleTransport() {

    transportMetrics.peakActiveSockets = Math.max(

        transportMetrics.peakActiveSockets,

        countAgentEntries(httpAgent.sockets)
    );

    transportMetrics.peakQueuedRequests = Math.max(

        transportMetrics.peakQueuedRequests,

        countAgentEntries(httpAgent.requests)
    );
}

function pooledHttpRequest(url, options) {

    return new Promise((resolve, reject) => {

        transportMetrics.requestsStarted++;

        let settled = false;

        function fail(error) {

            if (settled) {
                return;
            }

            settled = true;

            transportMetrics.requestErrors++;

            console.error(

                "HTTP_ERROR_JSON=" +

                JSON.stringify({

                    method: options.method,

                    path: url.pathname,

                    name: error.name,

                    message: error.message,

                    code: error.code || null,

                    errno: error.errno || null,

                    syscall: error.syscall || null,

                    cause: error.cause
                        ? {
                            message: error.cause.message,
                            code: error.cause.code || null
                        }
                        : null,

                    activeSockets:
                        countAgentEntries(httpAgent.sockets),

                    queuedRequests:
                        countAgentEntries(httpAgent.requests)
                })
            );

            reject(error);
        }

        const headers = {
            ...options.headers
        };

        if (options.body !== undefined) {

            headers["content-length"] =
                Buffer.byteLength(options.body);
        }

        const request = http.request(

            url,

            {

                method: options.method,

                headers,

                agent: httpAgent,

                signal: options.signal
            },

            response => {

                const chunks = [];

                let bytes = 0;

                response.on("data", chunk => {

                    bytes += chunk.length;

                    if (bytes > 8 * 1024 * 1024) {

                        const error = new Error(
                            "HTTP response exceeds test limit"
                        );

                        error.code = "RESPONSE_TOO_LARGE";

                        response.destroy(error);

                        fail(error);

                        return;
                    }

                    chunks.push(chunk);
                });

                response.on("error", fail);

                response.on("aborted", () => {

                    const error = new Error(
                        "HTTP response aborted"
                    );

                    error.code = "RESPONSE_ABORTED";

                    fail(error);
                });

                response.on("end", () => {

                    if (settled) {
                        return;
                    }

                    settled = true;

                    transportMetrics.requestsCompleted++;

                    if (request.reusedSocket) {

                        transportMetrics.reusedSocketRequests++;
                    }

                    const body = Buffer.concat(chunks)
                        .toString("utf8");

                    sampleTransport();

                    resolve({

                        status: response.statusCode,

                        text: async () => body
                    });
                });
            }
        );

        request.on("error", fail);

        request.on("socket", sampleTransport);

        request.end(options.body);

        sampleTransport();
    });
}

function cpuSnapshot() {

    let total = 0;
    let idle = 0;

    for (const cpu of os.cpus()) {

        for (const value of Object.values(cpu.times)) {

            total += value;
        }

        idle += cpu.times.idle;
    }

    return { total, idle };
}

function percentile(values, percentage) {

    if (values.length === 0) {
        return null;
    }

    const sorted = [...values].sort((a, b) => a - b);

    const index = Math.max(
        0,
        Math.ceil(sorted.length * percentage / 100) - 1
    );

    return Number(sorted[index].toFixed(3));
}

function round(value) {

    return Number(value.toFixed(3));
}

function average(values) {

    if (values.length === 0) {
        return 0;
    }

    return round(
        values.reduce((sum, value) => sum + value, 0) /
        values.length
    );
}

function maximum(values) {

    return values.length ? round(Math.max(...values)) : 0;
}

const MB = 1024 * 1024;

const resourceSamples = [];

const httpLatencies = [];
const providerLatencies = [];

const submittedAt = new Map();
const observedCompletion = new Map();

let previousCpu = cpuSnapshot();
let previousProcessCpu = process.cpuUsage();
let previousSampleTime = performance.now();

function sampleResources() {

    const now = performance.now();

    const elapsed = now - previousSampleTime;

    if (elapsed <= 0) {
        return;
    }

    const currentCpu = cpuSnapshot();

    const totalDelta =
        currentCpu.total - previousCpu.total;

    const idleDelta =
        currentCpu.idle - previousCpu.idle;

    const systemCpuPercent = totalDelta > 0
        ? Math.max(
            0,
            Math.min(
                100,
                (1 - idleDelta / totalDelta) * 100
            )
        )
        : 0;

    const currentProcessCpu = process.cpuUsage();

    const processCpuDelta =

        currentProcessCpu.user -
        previousProcessCpu.user +

        currentProcessCpu.system -
        previousProcessCpu.system;

    const logicalCpus = os.cpus().length;

    const processCpuPercent = Math.max(

        0,

        processCpuDelta /
        (elapsed * 1000 * logicalCpus) * 100
    );

    const memory = process.memoryUsage();

    resourceSamples.push({

        elapsedMs: round(elapsed),

        systemCpuPercent: round(systemCpuPercent),

        nodeCpuPercent: round(processCpuPercent),

        nodeRssMB: round(memory.rss / MB),

        nodeHeapUsedMB: round(memory.heapUsed / MB),

        systemUsedRamMB: round(
            (os.totalmem() - os.freemem()) / MB
        ),

        systemFreeRamMB: round(
            os.freemem() / MB
        )
    });

    previousCpu = currentCpu;
    previousProcessCpu = currentProcessCpu;
    previousSampleTime = now;
}

function latencySummary(values) {

    return {

        count: values.length,

        averageMs: average(values),

        p50Ms: percentile(values, 50),

        p95Ms: percentile(values, 95),

        p99Ms: percentile(values, 99),

        maxMs: maximum(values)
    };
}

function resourceSummary() {

    const values = key =>
        resourceSamples.map(sample => sample[key]);

    const taskLatencies = [];

    for (const [id, completedAt] of observedCompletion) {

        const start = submittedAt.get(id);

        if (start !== undefined) {

            taskLatencies.push(completedAt - start);
        }
    }

    return {

        logicalCpus: os.cpus().length,

        cpuModel: os.cpus()[0]?.model || "Unknown",

        totalSystemRamMB: round(os.totalmem() / MB),

        sampleIntervalMs: 500,

        samples: resourceSamples.length,

        systemCpuAveragePercent:
            average(values("systemCpuPercent")),

        systemCpuPeakPercent:
            maximum(values("systemCpuPercent")),

        nodeCpuAveragePercent:
            average(values("nodeCpuPercent")),

        nodeCpuPeakPercent:
            maximum(values("nodeCpuPercent")),

        nodeRssAverageMB:
            average(values("nodeRssMB")),

        nodeRssPeakMB:
            maximum(values("nodeRssMB")),

        nodeHeapPeakMB:
            maximum(values("nodeHeapUsedMB")),

        systemUsedRamPeakMB:
            maximum(values("systemUsedRamMB")),

        systemFreeRamMinimumMB:
            Math.min(...values("systemFreeRamMB")),

        httpLatency: latencySummary(httpLatencies),

        providerLatency: latencySummary(providerLatencies),

        observedTaskLatency: latencySummary(taskLatencies),

        taskLatencyIncludesQueueWait: true,

        taskCompletionPollingIntervalMs: 100,

        browserMemoryMeasuredSeparately: false,

        liveGoogleNavigation: false,

        rankingVerified: false
    };
}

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

    const resourceTimer = setInterval(
        sampleResources,
        500
    );

    resourceTimer.unref();

    try {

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

                    const providerStarted = performance.now();

                    try {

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

                    } finally {

                        providerLatencies.push(
                            performance.now() - providerStarted
                        );
                    }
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
                signal: AbortSignal.timeout(120000)
            };

            if (payload !== undefined) {

                headers["content-type"] = "application/json";

                options.body = JSON.stringify(payload);
            }

            const httpStarted = performance.now();

            httpRequests++;
            activeHttpRequests++;

            peakHttpRequests = Math.max(
                peakHttpRequests,
                activeHttpRequests
            );

            try {

                const response = await pooledHttpRequest(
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

                httpLatencies.push(
                    performance.now() - httpStarted
                );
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

            const taskStarted = performance.now();

            const response = await request(
                "POST",
                "/api/search",
                payload(keyword)
            );

            assert.equal(response.statusCode, 202);

            const job = response.json().data;

            assert.equal(job.state, "PENDING");
            assert.equal(job.result, null);

            submittedAt.set(job.id, taskStarted);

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

        async function waitForJobs(items, timeoutMs = 300000) {

            const deadline = performance.now() + timeoutMs;

            const terminal = new Set([
                "COMPLETED",
                "FAILED",
                "CANCELLED"
            ]);

            while (performance.now() < deadline) {

                let allTerminal = true;

                for (const item of items) {

                    if (observedCompletion.has(item.id)) {
                        continue;
                    }

                    const state = queue.getJob(item.id).state;

                    if (terminal.has(state)) {

                        observedCompletion.set(
                            item.id,
                            performance.now()
                        );

                    } else {

                        allTerminal = false;
                    }
                }

                if (allTerminal) {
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
                [4000, 422].includes(response.statusCode)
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
                [4000, 422].includes(response.statusCode)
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

        await test("1000 concurrent API submissions", async () => {

            const submitted = await settleBatch(

                Array.from({ length: 1000 }, (_, index) => {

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

            assert.equal(jobs.length, 1000);
        });

        await test("Unique job identifiers", async () => {

            assert.equal(
                new Set(jobs.map(job => job.id)).size,
                1000
            );
        });

        await test("Pending queue integrity", async () => {

            assert.equal(queue.getStatus().queue.totalJobs, 1000);

            for (const job of jobs) {

                assert.equal(
                    queue.getJob(job.id).state,
                    "PENDING"
                );
            }
        });

        await test("Pending results are not published", async () => {

            const results = await settleBatch(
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

        await test("All 1000 jobs reach terminal state", async () => {

            await waitForJobs(jobs);
        });

        let incomplete = 0;
        let restricted = 0;
        let failed = 0;

        const published = new Map();

        await test("1000 concurrent result retrievals", async () => {

            const results = await settleBatch(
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

            assert.equal(published.size, 1000);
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

            assert.equal(incomplete, 500);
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

            assert.equal(restricted, 250);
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

            assert.equal(failed, 250);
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

            assert.equal(providerCalls.size, 1000);

            for (const count of providerCalls.values()) {

                assert.equal(count, 1);
            }
        });

        await test("Browser page cleanup", async () => {

            assert.equal(observedPages.length, 1000);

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

            submittedJobs: 1000,
            uniqueJobs: 1000,

            incomplete,
            restricted,
            failed,

            providerExecutions: 1000,
            duplicateExecutions: 0,

            closedPages: 1000,
            remainingTaskPages: 0,

            concurrentSubmissions: 1000,
            concurrentResultRetrievals: 1000,

            durationMs,

            jobsPerSecond: Number(
                (1000000 / durationMs).toFixed(3)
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
            assert.equal(queue.getStatus().queue.totalJobs, 1000);
        });

        await test("1000 terminal jobs removable through API", async () => {

            const responses = await settleBatch(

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

            assert.ok(httpRequests >= 4000);

            assert.equal(activeHttpRequests, 0);

                        assert.ok(peakHttpRequests >= 1000);

            assert.equal(
                transportMetrics.requestErrors,
                0
            );

            assert.equal(
                transportMetrics.requestsStarted,
                transportMetrics.requestsCompleted
            );

            assert.ok(
                transportMetrics.peakActiveSockets > 0
            );

            assert.ok(
                transportMetrics.peakActiveSockets <=
                MAX_HTTP_SOCKETS
            );

            assert.ok(
                transportMetrics.peakQueuedRequests > 0
            );

            assert.ok(
                transportMetrics.reusedSocketRequests > 0
            );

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

                                        httpAgent.destroy();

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

    sampleResources();

    const resourceReport = resourceSummary();

    await test("Resource samples collected", async () => {

        assert.ok(resourceReport.samples > 0);

        assert.ok(
            resourceReport.totalSystemRamMB > 0
        );

        assert.ok(
            resourceReport.nodeRssPeakMB > 0
        );

        assert.ok(
            resourceReport.systemCpuPeakPercent >= 0 &&
            resourceReport.systemCpuPeakPercent <= 100
        );
    });

    await test("Provider latency measurements complete", async () => {

        assert.equal(
            resourceReport.providerLatency.count,
            1000
        );

        assert.ok(
            resourceReport.providerLatency.p99Ms >=
            resourceReport.providerLatency.p95Ms
        );
    });

    await test("HTTP latency measurements complete", async () => {

        assert.equal(
            resourceReport.httpLatency.count,
            httpRequests
        );

        assert.ok(
            resourceReport.httpLatency.p99Ms >=
            resourceReport.httpLatency.p95Ms
        );
    });

    await test("Task completion latency measurements complete", async () => {

        assert.equal(
            resourceReport.observedTaskLatency.count,
            1000
        );

        assert.ok(
            resourceReport.observedTaskLatency.p99Ms >=
            resourceReport.observedTaskLatency.p95Ms
        );

        assert.ok(
            resourceReport.observedTaskLatency.p50Ms >= 0
        );
    });

    console.log(
        "RESOURCE_JSON=" +
        JSON.stringify(resourceReport)
    );

    assert.equal(passed, 34);

    console.log(

        "TRANSPORT_JSON=" +

        JSON.stringify({

            ...transportMetrics,

            peakClientOperations: peakHttpRequests,

            activeSocketsAfterShutdown:
                countAgentEntries(httpAgent.sockets),

            freeSocketsAfterShutdown:
                countAgentEntries(httpAgent.freeSockets),

            queuedRequestsAfterShutdown:
                countAgentEntries(httpAgent.requests),

            keepAliveEnabled: true,

            actualHttpTransport: true
        })
    );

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

        console.log(`TEST_RESULT=${passed}/34`);

    } finally {

                clearInterval(resourceTimer);

        httpAgent.destroy();
    }
}

main().catch(error => {

        console.error(`[FAIL] Fatal: ${error.message}`);

    console.error(

        JSON.stringify({

            name: error.name,

            code: error.code || null,

            message: error.message,

            stack: error.stack,

            cause: error.cause
                ? {
                    code: error.cause.code || null,
                    message: error.cause.message
                }
                : null
        })
    );

    process.exitCode = 1;
});
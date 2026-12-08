"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const http = require("node:http");
const { performance } = require("node:perf_hooks");
const { setTimeout: sleep } = require("node:timers/promises");

const { createServer } = require("../src/server");
const config = require("../src/config/server.config");

const {
    createBrowserLauncher
} = require("../src/browsers/browser.launcher");

const DURATION_MS = 6 * 60 * 60 * 1000;
const BATCH_SIZE = 1000;
const SAMPLE_INTERVAL_MS = 5000;
const REPORT_INTERVAL_MS = 60000;
const TREND_INTERVAL_MS = 900000;

const metricsFile = process.env.SEO_ENDURANCE_METRICS;
const reportFile = process.env.SEO_ENDURANCE_REPORT;

assert.ok(metricsFile);
assert.ok(reportFile);

const agent = new http.Agent({
    keepAlive: true,
    maxSockets: 100,
    maxTotalSockets: 100,
    maxFreeSockets: 20,
    scheduling: "fifo"
});

const mib = bytes =>
    Number((bytes / 1048576).toFixed(3));

const round = value =>
    Number(value.toFixed(3));

const marker = "PRIVATE_ENDURANCE_PROVIDER_FAILURE";

const totals = {
    batches: 0,
    submitted: 0,
    completed: 0,
    incomplete: 0,
    restricted: 0,
    expectedFailures: 0,
    providerExecutions: 0,
    providerErrors: 0,
    closedPages: 0,
    removedJobs: 0,
    duplicateJobs: 0,
    duplicateExecutions: 0,
    invalidResults: 0,
    unexpectedHttpErrors: 0,
    browserLaunches: 0,
    unexpectedDisconnects: 0,
    httpRequests: 0,
    httpCompleted: 0,
    activeHttpRequests: 0,
    peakClientOperations: 0,
    peakActiveSockets: 0,
    peakQueuedRequests: 0
};

const resources = {
    samples: 0,
    peakNodeRssMiB: 0,
    peakNodeHeapMiB: 0,
    peakSystemUsedMiB: 0,
    minimumFreeMiB: Infinity,
    peakSystemCpuPercent: 0,
    peakNodeCpuPercent: 0,
    nodeRssSum: 0,
    nodeHeapSum: 0,
    systemCpuSum: 0,
    nodeCpuSum: 0,
    maximumSampleGapMs: 0
};

let server;
let browser;
let queue;
let baseUrl;

let initialPages = 0;
let browserVersion = null;
let initialBrowserPid = null;

let sampleTimer;
let watchdog;

let started = null;
let workloadEnded = null;

let closing = false;
let stopRequested = false;
let fatalError = null;

let shutdownVerified = false;
let finalQueueEmpty = false;
let finalPagesVerified = false;

let lastSampleTime = performance.now();
let lastCpuUsage = process.cpuUsage();

let lastStatusTime = 0;
let lastTrendTime = 0;

let firstTrend = null;
let lastTrend = null;

let trendSamples = [];

let currentCalls = new Map();
let currentPages = [];
let expectedKeywords = new Set();

const allJobIds = new Set();

const trendReports = [];

const errors = [];
const warnings = [];

function emit(type, data) {
    fs.appendFileSync(
        metricsFile,
        JSON.stringify({
            timestamp: new Date().toISOString(),
            type,
            ...data
        }) + "\n",
        "utf8"
    );
}

function countEntries(collection) {
    return Object.values(collection)
        .reduce((sum, entries) =>
            sum + entries.length, 0);
}

function socketMetrics() {
    totals.peakActiveSockets = Math.max(
        totals.peakActiveSockets,
        countEntries(agent.sockets)
    );

    totals.peakQueuedRequests = Math.max(
        totals.peakQueuedRequests,
        countEntries(agent.requests)
    );
}

function cpuSnapshot() {
    let idle = 0;
    let total = 0;

    for (const cpu of os.cpus()) {
        idle += cpu.times.idle;

        for (const value of Object.values(cpu.times)) {
            total += value;
        }
    }

    return { idle, total };
}

let lastSystemCpu = cpuSnapshot();

function fail(error) {
    if (!fatalError) {
        fatalError = error instanceof Error
            ? error
            : new Error(String(error));

        emit("fatal", {
            message: fatalError.message
        });
    }
}

function checkHealth() {
    if (fatalError) {
        throw fatalError;
    }

    if (stopRequested) {
        throw new Error("Test interrupted.");
    }

    assert.ok(browser, "Browser missing.");

    assert.equal(
        browser.connected,
        true,
        "Browser disconnected."
    );

    assert.equal(
        browser.process()?.pid,
        initialBrowserPid,
        "Browser process changed."
    );

    assert.equal(
        totals.browserLaunches,
        1,
        "Unexpected browser restart."
    );
}

function sampleResources() {
    const now = performance.now();
    const interval = now - lastSampleTime;

    const memory = process.memoryUsage();
    const free = os.freemem();
    const totalMemory = os.totalmem();

    const cpu = process.cpuUsage();
    const systemCpu = cpuSnapshot();

    const nodeCpuDelta =
        cpu.user - lastCpuUsage.user +
        cpu.system - lastCpuUsage.system;

    const systemDelta =
        systemCpu.total - lastSystemCpu.total;

    const idleDelta =
        systemCpu.idle - lastSystemCpu.idle;

    const nodeCpuPercent = interval > 0
        ? nodeCpuDelta /
            (interval * 1000 * os.cpus().length) * 100
        : 0;

    const systemCpuPercent = systemDelta > 0
        ? (1 - idleDelta / systemDelta) * 100
        : 0;

    const sample = {
        elapsedMs: started === null
            ? 0
            : round(now - started),

        nodeRssMiB: mib(memory.rss),
        nodeHeapMiB: mib(memory.heapUsed),
        nodeHeapTotalMiB: mib(memory.heapTotal),
        nodeExternalMiB: mib(memory.external),

        systemUsedMiB: mib(totalMemory - free),
        systemFreeMiB: mib(free),

        systemCpuPercent: round(systemCpuPercent),
        nodeCpuPercent: round(nodeCpuPercent),

        activeHttpRequests:
            totals.activeHttpRequests,

        activeSockets:
            countEntries(agent.sockets),

        queuedHttpRequests:
            countEntries(agent.requests),

        processedJobs:
            totals.completed,

        browserPid:
            browser?.process()?.pid ?? null
    };

    resources.samples++;

    resources.peakNodeRssMiB = Math.max(
        resources.peakNodeRssMiB,
        sample.nodeRssMiB
    );

    resources.peakNodeHeapMiB = Math.max(
        resources.peakNodeHeapMiB,
        sample.nodeHeapMiB
    );

    resources.peakSystemUsedMiB = Math.max(
        resources.peakSystemUsedMiB,
        sample.systemUsedMiB
    );

    resources.minimumFreeMiB = Math.min(
        resources.minimumFreeMiB,
        sample.systemFreeMiB
    );

    resources.peakSystemCpuPercent = Math.max(
        resources.peakSystemCpuPercent,
        sample.systemCpuPercent
    );

    resources.peakNodeCpuPercent = Math.max(
        resources.peakNodeCpuPercent,
        sample.nodeCpuPercent
    );

    resources.maximumSampleGapMs = Math.max(
        resources.maximumSampleGapMs,
        interval
    );

    resources.nodeRssSum += sample.nodeRssMiB;
    resources.nodeHeapSum += sample.nodeHeapMiB;
    resources.systemCpuSum += sample.systemCpuPercent;
    resources.nodeCpuSum += sample.nodeCpuPercent;

    trendSamples.push(sample);

    lastSampleTime = now;
    lastCpuUsage = cpu;
    lastSystemCpu = systemCpu;

    emit("resource", sample);

    if (now - lastStatusTime >= REPORT_INTERVAL_MS) {
        emit("status", {
            elapsedMs: sample.elapsedMs,
            totals: { ...totals },
            resources: sample
        });

        lastStatusTime = now;
    }

    if (now - lastTrendTime >= TREND_INTERVAL_MS) {
        saveTrend(now);
    }

    // Protect the local machine against severe memory pressure.
    if (sample.systemFreeMiB < 256) {
        fail(new Error(
            "Safety stop: available system RAM below 256 MiB."
        ));
    }

    if (!closing && browser && !browser.connected) {
        fail(new Error("Browser connection lost."));
    }
}

function saveTrend(now) {
    if (trendSamples.length === 0) {
        return;
    }

    const average = key =>
        round(
            trendSamples.reduce(
                (sum, item) => sum + item[key],
                0
            ) / trendSamples.length
        );

    const trend = {
        elapsedMs: round(now - started),
        samples: trendSamples.length,

        averageNodeRssMiB:
            average("nodeRssMiB"),

        averageNodeHeapMiB:
            average("nodeHeapMiB"),

        averageSystemUsedMiB:
            average("systemUsedMiB"),

        averageSystemFreeMiB:
            average("systemFreeMiB"),

        minimumNodeHeapMiB:
            Math.min(...trendSamples.map(
                item => item.nodeHeapMiB
            ))
    };

    if (!firstTrend) {
        firstTrend = trend;
    }

    lastTrend = trend;

    trendReports.push(trend);

    emit("memory_trend", trend);

    trendSamples = [];
    lastTrendTime = now;
}

async function request(
    method,
    route,
    payload,
    expectedStatus
) {
    if (fatalError) {
        throw fatalError;
    }

    totals.httpRequests++;
    totals.activeHttpRequests++;

    totals.peakClientOperations = Math.max(
        totals.peakClientOperations,
        totals.activeHttpRequests
    );

    const body = payload === undefined
        ? null
        : JSON.stringify(payload);

    const begin = performance.now();

    try {
        const response = await new Promise(
            (resolve, reject) => {
                const headers = {
                    "x-api-key": config.apiKey
                };

                if (body !== null) {
                    headers["content-type"] =
                        "application/json";

                    headers["content-length"] =
                        Buffer.byteLength(body);
                }

                const req = http.request(
                    new URL(route, baseUrl),
                    {
                        method,
                        headers,
                        agent,
                        signal: AbortSignal.timeout(30000)
                    },
                    res => {
                        let text = "";

                        res.setEncoding("utf8");

                        res.on("data", chunk => {
                            text += chunk;

                            if (text.length > 1048576) {
                                res.destroy(
                                    new Error(
                                        "Response too large."
                                    )
                                );
                            }
                        });

                        res.on("error", reject);

                        res.on("aborted", () =>
                            reject(new Error(
                                "HTTP response aborted."
                            ))
                        );

                        res.on("end", () => {
                            resolve({
                                status: res.statusCode,
                                text
                            });
                        });
                    }
                );

                req.on("error", reject);

                req.on("socket", socketMetrics);

                if (body !== null) {
                    req.write(body);
                }

                req.end();

                socketMetrics();
            }
        );

        assert.equal(
            response.status,
            expectedStatus,
            method + " " + route
        );

        assert.equal(
            response.text.includes(marker),
            false,
            "Private error leaked."
        );

        const data = JSON.parse(response.text);

        totals.httpCompleted++;

        return data.data;

    } catch (error) {
        totals.unexpectedHttpErrors++;

        emit("http_error", {
            method,
            route,
            message: error.message
        });

        throw error;

    } finally {
        totals.activeHttpRequests--;

        const latency = performance.now() - begin;

        if (latency > 5000) {
            emit("slow_http", {
                method,
                route,
                durationMs: round(latency)
            });
        }
    }
}

async function settleBatch(promises) {
    const settled = await Promise.allSettled(promises);

    const failed = settled.filter(
        item => item.status === "rejected"
    );

    if (failed.length > 0) {
        throw failed[0].reason;
    }

    return settled.map(item => item.value);
}

function validatePublicResult(job, expected) {
    assert.equal(job.id, expected.id);

    assert.equal(
        job.payload.keyword,
        expected.keyword
    );

    assert.equal(
        job.payload.targetDomain,
        "example.com"
    );

    if (expected.mode === 3) {
        assert.equal(job.state, "FAILED");
        assert.equal(job.result, null);
        assert.equal(job.error.code, "TASK_FAILED");

        totals.expectedFailures++;

        return;
    }

    assert.equal(job.state, "COMPLETED");

    assert.ok(job.result);

    assert.equal(
        job.result.status,
        expected.mode === 2
            ? "RATE_LIMITED"
            : "INCOMPLETE"
    );

    assert.equal(job.result.match, null);

    for (const field of [
        "rankingVerified",
        "domainVerified",
        "destinationUrlsVerified",
        "scanComplete",
        "liveNavigationPerformed"
    ]) {
        assert.equal(
            job.result[field],
            false,
            field
        );
    }

    assert.equal(
        job.result.accessRestricted,
        expected.mode === 2
    );

    assert.equal(job.result.retry.attempts, 1);
    assert.equal(job.result.retry.retries, 0);

    if (expected.mode === 2) {
        totals.restricted++;
    } else {
        totals.incomplete++;
    }
}

async function runBatch(batchNumber) {
    checkHealth();

    const batchStarted = performance.now();

    currentCalls = new Map();
    currentPages = [];
    expectedKeywords = new Set();

    const specifications = Array.from(
        { length: BATCH_SIZE },
        (_, index) => {
            const mode = index % 4;

            const prefix = mode < 2
                ? "normal"
                : mode === 2
                    ? "restricted"
                    : "failure";

            const keyword =
                `${prefix}-${batchNumber}-${index}`;

            expectedKeywords.add(keyword);

            return { keyword, mode };
        }
    );

    const jobs = await settleBatch(
        specifications.map(async spec => {
            const result = await request(
                "POST",
                "/api/search",
                {
                    keyword: spec.keyword,
                    targetDomain: "EXAMPLE.COM",
                    maxPages: 1,
                    language: "tr-TR",
                    country: "TR"
                },
                202
            );

            totals.submitted++;

            assert.equal(result.state, "PENDING");
            assert.equal(result.result, null);

            assert.equal(
                result.payload.keyword,
                spec.keyword
            );

            if (allJobIds.has(result.id)) {
                totals.duplicateJobs++;

                throw new Error("Duplicate job ID.");
            }

            allJobIds.add(result.id);

            return {
                ...spec,
                id: result.id
            };
        })
    );

    assert.equal(jobs.length, BATCH_SIZE);

    assert.equal(
        queue.getStatus().queue.totalJobs,
        BATCH_SIZE
    );

    const runResponse = await request(
        "POST",
        "/api/queue/run",
        undefined,
        202
    );

    assert.equal(runResponse.accepted, true);
    assert.equal(runResponse.pendingJobs, BATCH_SIZE);
    assert.equal(runResponse.concurrency, 1);

    const deadline = performance.now() + 300000;

    while (true) {
        checkHealth();

        const terminal = jobs.every(item => {
            const state = queue.getJob(item.id).state;

            return [
                "COMPLETED",
                "FAILED",
                "CANCELLED"
            ].includes(state);
        });

        if (terminal) {
            break;
        }

        if (performance.now() >= deadline) {
            throw new Error("Batch completion timeout.");
        }

        await sleep(100);
    }

    await settleBatch(
        jobs.map(async expected => {
            const job = await request(
                "GET",
                "/api/search/" + expected.id,
                undefined,
                200
            );

            try {
                validatePublicResult(job, expected);

                totals.completed++;

            } catch (error) {
                totals.invalidResults++;

                throw error;
            }
        })
    );

    assert.equal(
        currentCalls.size,
        BATCH_SIZE
    );

    for (const spec of specifications) {
        assert.equal(
            currentCalls.get(spec.keyword),
            1
        );
    }

    assert.equal(
        currentPages.length,
        BATCH_SIZE
    );

    for (const page of currentPages) {
        assert.equal(
            page.isClosed(),
            true,
            "Task page not closed."
        );

        totals.closedPages++;
    }

    assert.equal(
        (await browser.pages()).length,
        initialPages,
        "Unexpected open browser page."
    );

    await settleBatch(
        jobs.map(async job => {
            const result = await request(
                "DELETE",
                "/api/queue/jobs/" + job.id,
                undefined,
                200
            );

            assert.equal(result.removed, true);

            totals.removedJobs++;
        })
    );

    assert.equal(
        queue.getStatus().queue.totalJobs,
        0,
        "Queue not empty after batch."
    );

    assert.equal(
        totals.activeHttpRequests,
        0
    );

    assert.equal(
        countEntries(agent.requests),
        0
    );

    checkHealth();

    totals.batches++;

    const durationMs =
        performance.now() - batchStarted;

    emit("batch_completed", {
        batch: batchNumber,
        jobs: BATCH_SIZE,
        durationMs: round(durationMs),
        jobsPerSecond: round(
            BATCH_SIZE * 1000 / durationMs
        ),
        totalCompleted: totals.completed,
        remainingJobs: 0,
        openTaskPages: 0
    });

    // Release references held by the test harness.
    currentCalls.clear();
    currentPages = [];
    expectedKeywords.clear();
}

function memoryAssessment() {
    if (!firstTrend || !lastTrend) {
        return {
            assessed: false,
            passed: false
        };
    }

    const rssGrowth = round(
        lastTrend.averageNodeRssMiB -
        firstTrend.averageNodeRssMiB
    );

    const heapGrowth = round(
        lastTrend.averageNodeHeapMiB -
        firstTrend.averageNodeHeapMiB
    );

    const rssLimit = Math.max(
        128,
        firstTrend.averageNodeRssMiB * 0.5
    );

    const heapLimit = Math.max(
        64,
        firstTrend.averageNodeHeapMiB * 0.5
    );

    return {
        assessed: trendReports.length >= 24,

        passed:
            trendReports.length >= 24 &&
            rssGrowth <= rssLimit &&
            heapGrowth <= heapLimit,

        trendWindows: trendReports.length,

        firstWindow: firstTrend,
        lastWindow: lastTrend,

        nodeRssGrowthMiB: rssGrowth,
        nodeHeapGrowthMiB: heapGrowth,

        allowedRssGrowthMiB: round(rssLimit),
        allowedHeapGrowthMiB: round(heapLimit),

        chromeProcessTreeMemoryMeasured: false,

        harnessRetainedJobIds: allJobIds.size,

        interpretation:
            "Threshold-based screening, not proof of no leaks."
    };
}

function handleStop() {
    stopRequested = true;

    fail(new Error(
        "Stop requested by operator."
    ));
}

process.on("SIGINT", handleStop);
process.on("SIGTERM", handleStop);

async function main() {
    try {
        const launcher = createBrowserLauncher({
            headless: true
        });

        server = await createServer({
            maxBrowsers: 1,

            launcher: async context => {
                totals.browserLaunches++;

                assert.equal(
                    totals.browserLaunches,
                    1
                );

                browser = await launcher(context);

                browser.on("disconnected", () => {
                    if (!closing) {
                        totals.unexpectedDisconnects++;

                        fail(new Error(
                            "Unexpected Chrome disconnect."
                        ));
                    }
                });

                return browser;
            },

            pageProvider: async (request, page) => {
                totals.providerExecutions++;

                currentPages.push(page);

                const count =
                    (currentCalls.get(request.keyword) || 0)
                    + 1;

                currentCalls.set(
                    request.keyword,
                    count
                );

                try {
                    assert.ok(
                        expectedKeywords.has(
                            request.keyword
                        )
                    );

                    if (count !== 1) {
                        totals.duplicateExecutions++;

                        throw new Error(
                            "Duplicate provider execution."
                        );
                    }

                    await page.setContent(
                        "<html><body>" +
                        "<main id='fixture'>" +
                        "Local endurance test" +
                        "</main></body></html>"
                    );

                    assert.equal(
                        await page.evaluate(() =>
                            document.querySelector(
                                "#fixture"
                            ).textContent
                        ),
                        "Local endurance test"
                    );

                } catch (error) {
                    totals.providerErrors++;

                    fail(error);

                    throw error;
                }

                if (request.keyword.startsWith("failure-")) {
                    throw new Error(marker);
                }

                if (
                    request.keyword.startsWith("restricted-")
                ) {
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

        baseUrl = await server.start({
            host: "127.0.0.1",
            port: 0
        });

        queue = server.services.queueService;

        await server.services.browserManager.startBrowser();

        browserVersion = await browser.version();

        assert.match(
            browserVersion,
            /Chrome|Chromium/i
        );

        initialBrowserPid = browser.process()?.pid;

        assert.ok(
            Number.isInteger(initialBrowserPid)
        );

        initialPages = (await browser.pages()).length;

        assert.equal(
            queue.getStatus().queue.totalJobs,
            0
        );

        started = performance.now();

        lastSampleTime = started;
        lastStatusTime = started;
        lastTrendTime = started;

        lastCpuUsage = process.cpuUsage();
        lastSystemCpu = cpuSnapshot();

        emit("test_started", {
            durationMs: DURATION_MS,
            batchSize: BATCH_SIZE,
            browserVersion,
            browserPid: initialBrowserPid,
            initialPages,
            logicalCpuCount: os.cpus().length,
            systemRamMiB: mib(os.totalmem()),
            loopbackOnly: true
        });

        sampleTimer = setInterval(() => {
            try {
                sampleResources();
            } catch (error) {
                fail(error);
            }
        }, SAMPLE_INTERVAL_MS);

        watchdog = setTimeout(() => {
            fail(new Error(
                "Maximum endurance runtime exceeded."
            ));
        }, DURATION_MS + 600000);

        while (
            performance.now() - started < DURATION_MS
        ) {
            await runBatch(totals.batches + 1);
        }

        workloadEnded = performance.now();

        checkHealth();

        finalQueueEmpty =
            queue.getStatus().queue.totalJobs === 0;

        finalPagesVerified =
            (await browser.pages()).length === initialPages;

        assert.equal(finalQueueEmpty, true);
        assert.equal(finalPagesVerified, true);

        assert.ok(
            workloadEnded - started >= DURATION_MS
        );

        assert.ok(totals.batches > 0);

        assert.equal(
            totals.submitted,
            totals.batches * BATCH_SIZE
        );

        assert.equal(
            totals.completed,
            totals.submitted
        );

        assert.equal(
            totals.providerExecutions,
            totals.submitted
        );

        assert.equal(
            totals.closedPages,
            totals.submitted
        );

        assert.equal(
            totals.removedJobs,
            totals.submitted
        );

        assert.equal(
            allJobIds.size,
            totals.submitted
        );

        assert.equal(
            totals.incomplete,
            totals.submitted / 2
        );

        assert.equal(
            totals.restricted,
            totals.submitted / 4
        );

        assert.equal(
            totals.expectedFailures,
            totals.submitted / 4
        );

        for (const field of [
            "providerErrors",
            "duplicateJobs",
            "duplicateExecutions",
            "invalidResults",
            "unexpectedHttpErrors",
            "unexpectedDisconnects",
            "activeHttpRequests"
        ]) {
            assert.equal(
                totals[field],
                0,
                field
            );
        }

        assert.equal(
            totals.httpRequests,
            totals.httpCompleted
        );

        assert.equal(
            totals.peakClientOperations,
            BATCH_SIZE
        );

        assert.ok(
            totals.peakActiveSockets <= 100
        );

        assert.ok(
            resources.samples >= 4300,
            "Insufficient resource samples."
        );

    } catch (error) {
        errors.push(error.message);

        emit("test_error", {
            message: error.message,
            stack: error.stack
        });

    } finally {
        if (workloadEnded === null && started !== null) {
            workloadEnded = performance.now();
        }

        clearInterval(sampleTimer);
        clearTimeout(watchdog);

        if (started !== null) {
            saveTrend(performance.now());
        }

        closing = true;

        agent.destroy();

        if (server) {
            try {
                const shutdown = await server.shutdown();

                shutdownVerified =
                    shutdown.success === true &&
                    shutdown.remainingBrowsers === 0 &&
                    server.app.server.listening === false;

                assert.equal(
                    shutdownVerified,
                    true,
                    "Graceful shutdown failed."
                );

            } catch (error) {
                errors.push(error.message);
            }
        }

        process.removeListener("SIGINT", handleStop);
        process.removeListener("SIGTERM", handleStop);
    }

    const memory = memoryAssessment();

    if (!memory.passed) {
        errors.push(
            "Memory stability acceptance threshold not satisfied."
        );
    }

    if (fatalError && !errors.includes(fatalError.message)) {
        errors.push(fatalError.message);
    }

    if (!shutdownVerified) {
        errors.push("Shutdown not verified.");
    }

    const durationMs =
        started === null || workloadEnded === null
            ? 0
            : round(workloadEnded - started);

    const count = resources.samples || 1;

    const summary = {
        stage: "12.2.1",

        status: errors.length === 0
            ? "SUCCESS"
            : "FAILED",

        plannedDurationMs: DURATION_MS,
        actualWorkloadDurationMs: durationMs,

        sixHourWorkloadCompleted:
            durationMs >= DURATION_MS,

        browserVersion,
        browserPid: initialBrowserPid,

        sameBrowserThroughout:
            totals.browserLaunches === 1 &&
            totals.unexpectedDisconnects === 0,

        automaticBrowserRestarts: 0,

        batchSize: BATCH_SIZE,

        ...totals,

        jobsPerSecond: durationMs > 0
            ? round(
                totals.completed * 1000 / durationMs
            )
            : 0,

        resources: {
            samples: resources.samples,

            averageNodeRssMiB:
                round(resources.nodeRssSum / count),

            peakNodeRssMiB:
                resources.peakNodeRssMiB,

            averageNodeHeapMiB:
                round(resources.nodeHeapSum / count),

            peakNodeHeapMiB:
                resources.peakNodeHeapMiB,

            peakSystemUsedMiB:
                resources.peakSystemUsedMiB,

            minimumFreeMiB:
                Number.isFinite(resources.minimumFreeMiB)
                    ? resources.minimumFreeMiB
                    : null,

            averageSystemCpuPercent:
                round(resources.systemCpuSum / count),

            peakSystemCpuPercent:
                resources.peakSystemCpuPercent,

            averageNodeCpuPercent:
                round(resources.nodeCpuSum / count),

            peakNodeCpuPercent:
                resources.peakNodeCpuPercent,

            maximumSampleGapMs:
                round(resources.maximumSampleGapMs)
        },

        memoryAssessment: memory,

        finalQueueEmpty,
        finalPagesVerified,
        shutdownVerified,

        liveGoogleNavigation: false,
        rankingVerified: false,
        loopbackOnly: true,
        productionReady: false,

        securityReviewDeferred: true,

        warnings,
        errors,

        metricsFile,
        reportFile
    };

    fs.writeFileSync(
        reportFile,
        JSON.stringify(summary, null, 4),
        "utf8"
    );

    emit("final_summary", summary);

    console.log(
        "ENDURANCE_JSON=" + JSON.stringify(summary)
    );

    if (summary.status !== "SUCCESS") {
        process.exitCode = 1;
    }
}

main().catch(error => {
    console.error("[FAIL] " + error.stack);
    process.exitCode = 1;
});
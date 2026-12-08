"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const { plugin } = require(
    "puppeteer-with-fingerprints"
);

const config = require(
    "../src/config/browser.config"
);

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const BrowserQueueService = require(
    "../src/queue/browser.queue.service"
);

function freeMemoryMB() {

    return Math.round(
        os.freemem() / 1024 / 1024
    );
}

function cpuSnapshot() {

    return os.cpus().reduce(

        (result, cpu) => {

            result.idle += cpu.times.idle;

            result.total += Object.values(
                cpu.times
            ).reduce((a, b) => a + b, 0);

            return result;
        },

        {
            idle: 0,
            total: 0
        }
    );
}

function cpuUsage(before, after) {

    const total = after.total - before.total;

    const idle = after.idle - before.idle;

    if (total <= 0) {
        return null;
    }

    return Number(

        (
            (1 - idle / total) * 100
        ).toFixed(2)
    );
}

async function run() {

    const startedAt = performance.now();

    const initialMemory = freeMemoryMB();

    let profileDirectory = null;

    let manager = null;

    let service = null;

    let browserLaunchCount = 0;

    let passed = 0;

    const executions = new Map();

    const browserWorkerIds = new Set();

    const retryDelays = [];

    async function test(name, operation) {

        await operation();

        passed++;

        console.log(`[OK] ${name}`);
    }

    console.log("\n=== SISTEM BILGILERI ===");

    console.log("CPU:", os.cpus()[0]?.model);

    console.log("Logical CPUs:", os.cpus().length);

    console.log(
        "Total RAM MB:",
        Math.round(os.totalmem() / 1024 / 1024)
    );

    console.log("Free RAM MB:", initialMemory);

    console.log("Connection Mode: DIRECT");

    console.log("Test Browser Capacity: 1");

    if (initialMemory < 512) {

        throw new Error(
            "Insufficient free memory. Minimum 512 MB."
        );
    }

    try {

        console.log(
            "\n[1/8] Gecici profil hazirlaniyor..."
        );

        profileDirectory = await fs.mkdtemp(

            path.join(
                os.tmpdir(),
                "seo-queue-test-"
            )
        );

        console.log("[OK] Temporary profile created");

        console.log(
            "\n[2/8] Tarayici yoneticisi hazirlaniyor..."
        );

        manager = new BrowserManager({

            maxBrowsers: 1,

            launcher: async () => {

                plugin.setEngineTimeout(
                    config.engineTimeout
                );

                plugin.useProfile(

                    profileDirectory,

                    {
                        loadFingerprint: false,
                        loadProxy: false
                    }
                );

                const browser = await plugin.launch({

                    headless: config.headless
                });

                browserLaunchCount++;

                return browser;
            }
        });

        service = new BrowserQueueService({

            browserManager: manager,

            concurrency: 1,

            retryOptions: {

                maxAttempts: 3,

                baseDelayMs: 1000,

                sleep: async delay => {

                    retryDelays.push(delay);

                    await new Promise(resolve => {

                        setTimeout(resolve, delay);
                    });
                }
            },

            handler: async (
                page,
                payload,
                context
            ) => {

                const taskStartedAt =
                    performance.now();

                executions.set(

                    context.jobId,

                    (executions.get(
                        context.jobId
                    ) ?? 0) + 1
                );

                browserWorkerIds.add(
                    context.browserWorkerId
                );

                if (payload.type === "FAILURE") {

                    throw new Error(
                        "Intentional permanent failure"
                    );
                }

                if (
                    payload.type === "RETRY" &&
                    context.retryAttempt === 1
                ) {

                    const error = new Error(
                        "Simulated temporary network failure"
                    );

                    error.code = "ECONNRESET";

                    throw error;
                }

                if (payload.type === "HTTPS") {

                    const response = await page.goto(

                        "https://httpbin.org/html",

                        {

                            waitUntil: "domcontentloaded",

                            timeout: config.browserTimeout
                        }
                    );

                    if (!response) {

                        throw new Error(
                            "Missing HTTP response"
                        );
                    }

                    const httpStatus =
                        response.status();

                    if (httpStatus !== 200) {

                        const error = new Error(
                            "Unexpected HTTP status"
                        );

                        error.statusCode = httpStatus;

                        throw error;
                    }

                    await page.waitForSelector(
                        "h1"
                    );

                    const content = await page.evaluate(

                        () => ({

                            heading:

                                document.querySelector("h1")
                                    ?.textContent.trim() ?? null,

                            bodyLength:

                                document.body
                                    ?.innerText.length ?? 0,

                            url: location.href
                        })
                    );

                    const destination =
                        new URL(content.url);

                    assert.equal(
                        destination.protocol,
                        "https:"
                    );

                    assert.equal(
                        destination.hostname,
                        "httpbin.org"
                    );

                    assert.equal(
                        destination.pathname,
                        "/html"
                    );

                    assert.equal(

                        content.heading,

                        "Herman Melville - Moby-Dick"
                    );

                    assert.ok(
                        content.bodyLength > 100
                    );

                    return {

                        type: payload.type,

                        httpStatus,

                        ...content,

                        browserWorkerId:
                            context.browserWorkerId,

                        durationMs: Math.round(

                            performance.now() -
                            taskStartedAt
                        )
                    };
                }

                if (
                    payload.type !== "LOCAL" &&
                    payload.type !== "RETRY"
                ) {

                    throw new Error(
                        "Unsupported task type"
                    );
                }

                await page.setContent(

                    `<html>
                        <head>
                            <title>Queue Test</title>
                        </head>
                        <body>
                            <h1 id="status">READY</h1>
                            <div id="value">${payload.value}</div>
                        </body>
                    </html>`,

                    {
                        waitUntil: "domcontentloaded"
                    }
                );

                const content = await page.evaluate(

                    () => ({

                        title: document.title,

                        status:

                            document.querySelector("#status")
                                ?.textContent ?? null,

                        value:

                            Number(
                                document.querySelector("#value")
                                    ?.textContent
                            ) * 2
                    })
                );

                assert.equal(
                    content.title,
                    "Queue Test"
                );

                assert.equal(
                    content.status,
                    "READY"
                );

                assert.equal(
                    content.value,
                    payload.value * 2
                );

                return {

                    type: payload.type,

                    ...content,

                    browserWorkerId:
                        context.browserWorkerId,

                    durationMs: Math.round(

                        performance.now() -
                        taskStartedAt
                    )
                };
            }
        });

        await test(

            "Service initialization",

            () => {

                assert.equal(
                    service.getStatus().concurrency,
                    1
                );

                assert.equal(
                    service.getStatus().queue.totalJobs,
                    0
                );
            }
        );

        console.log(
            "\n[3/8] Gercek tarayici baslatiliyor..."
        );

        const launchStartedAt =
            performance.now();

        const browser =
            await manager.startBrowser();

        const launchMs = Math.round(

            performance.now() -
            launchStartedAt
        );

        await test(

            "Real browser startup",

            () => {

                assert.equal(browser.state, "READY");

                assert.equal(browserLaunchCount, 1);
            }
        );

        console.log("Browser Worker ID:", browser.id);

        console.log("Browser Launch MS:", launchMs);

        const health =
            await manager.checkHealth();

        await test(

            "Real browser health",

            () => {

                assert.equal(health.total, 1);

                assert.equal(health.healthy, 1);
            }
        );

        console.log(
            "Browser Version:",
            health.browsers[0].browserVersion
        );

        console.log(
            "\n[4/8] Test gorevleri olusturuluyor..."
        );

        const localJobs = [];

        for (let index = 1; index <= 5; index++) {

            localJobs.push(

                service.enqueue({

                    type: "LOCAL",

                    value: index
                })
            );
        }

        const httpsJobs = [

            service.enqueue({
                type: "HTTPS"
            }),

            service.enqueue({
                type: "HTTPS"
            })
        ];

        const retryJob = service.enqueue({

            type: "RETRY",

            value: 100
        });

        const failedJob = service.enqueue({

            type: "FAILURE"
        });

        const cancelledJob = service.enqueue({

            type: "LOCAL",

            value: 999
        });

        await test(

            "Queue population",

            () => {

                assert.equal(
                    service.getStatus().queue.totalJobs,
                    10
                );

                assert.equal(
                    service.getStatus().queue.pending,
                    10
                );
            }
        );

        await test(

            "Pending job cancellation",

            () => {

                const job = service.cancelJob(
                    cancelledJob.id
                );

                assert.equal(
                    job.state,
                    "CANCELLED"
                );
            }
        );

        console.log(
            "\n[5/8] Kuyruk calistiriliyor..."
        );

        const cpuBefore = cpuSnapshot();

        const memoryBefore = freeMemoryMB();

        const batchStartedAt =
            performance.now();

        const batch = await service.run();

        const batchDurationMs = Math.round(

            performance.now() -
            batchStartedAt
        );

        const cpuAfter = cpuSnapshot();

        const memoryAfter = freeMemoryMB();

        await test(

            "Queue execution",

            () => {

                assert.equal(batch.processed, 9);

                assert.equal(batch.completed, 8);

                assert.equal(batch.failed, 1);

                assert.equal(batch.pending, 0);
            }
        );

        console.log(
            "\n[6/8] Gorev sonuclari dogrulaniyor..."
        );

        const taskReports = [];

        await test(

            "Local HTML task validation",

            () => {

                for (const job of localJobs) {

                    const stored =
                        service.getJob(job.id);

                    assert.equal(
                        stored.state,
                        "COMPLETED"
                    );

                    assert.equal(

                        stored.result.result.value,

                        job.payload.value * 2
                    );

                    taskReports.push({

                        id: stored.id,

                        type: "LOCAL",

                        state: stored.state,

                        result:
                            stored.result.result,

                        attempts:
                            stored.result.retry.attempts
                    });
                }
            }
        );

        await test(

            "Real HTTPS task validation",

            () => {

                for (const job of httpsJobs) {

                    const stored =
                        service.getJob(job.id);

                    assert.equal(
                        stored.state,
                        "COMPLETED"
                    );

                    assert.equal(

                        stored.result.result.httpStatus,

                        200
                    );

                    taskReports.push({

                        id: stored.id,

                        type: "HTTPS",

                        state: stored.state,

                        result:
                            stored.result.result,

                        attempts:
                            stored.result.retry.attempts
                    });
                }
            }
        );

        await test(

            "Temporary failure recovery",

            () => {

                const stored =
                    service.getJob(retryJob.id);

                assert.equal(
                    stored.state,
                    "COMPLETED"
                );

                assert.equal(

                    stored.result.retry.attempts,

                    2
                );

                assert.equal(

                    stored.result.result.value,

                    200
                );

                assert.equal(

                    executions.get(retryJob.id),

                    2
                );

                taskReports.push({

                    id: stored.id,

                    type: "RETRY",

                    state: stored.state,

                    result: stored.result
                });
            }
        );

        await test(

            "Permanent failure handling",

            () => {

                const stored =
                    service.getJob(failedJob.id);

                assert.equal(
                    stored.state,
                    "FAILED"
                );

                assert.equal(

                    executions.get(failedJob.id),

                    1
                );

                taskReports.push({

                    id: stored.id,

                    type: "FAILURE",

                    state: stored.state,

                    error: stored.error
                });
            }
        );

        await test(

            "Cancelled task isolation",

            () => {

                assert.equal(

                    service.getJob(cancelledJob.id).state,

                    "CANCELLED"
                );

                assert.equal(

                    executions.has(cancelledJob.id),

                    false
                );
            }
        );

        console.log(
            "\n[7/8] Performans ve kaynak kontrolu..."
        );

        const status = service.getStatus();

        await test(

            "Real browser reuse",

            () => {

                assert.equal(browserLaunchCount, 1);

                assert.equal(browserWorkerIds.size, 1);
            }
        );

        await test(

            "Concurrency enforcement",

            () => {

                assert.equal(

                    status.scheduler.metrics.peakActiveJobs,

                    1
                );

                assert.equal(

                    status.scheduler.metrics.activeJobs,

                    0
                );
            }
        );

        await test(

            "Queue consistency",

            () => {

                assert.equal(status.queue.totalJobs, 10);

                assert.equal(status.queue.completed, 8);

                assert.equal(status.queue.failed, 1);

                assert.equal(status.queue.cancelled, 1);

                assert.equal(status.queue.pending, 0);

                assert.equal(status.queue.running, 0);
            }
        );

        await test(

            "Browser availability restoration",

            () => {

                assert.equal(
                    status.browsers.pool.available,
                    1
                );

                assert.equal(
                    status.browsers.pool.busy,
                    0
                );

                assert.equal(
                    status.browsers.metrics.activeTasks,
                    0
                );
            }
        );

        const finalHealth =
            await manager.checkHealth();

        await test(

            "Page cleanup verification",

            () => {

                assert.equal(
                    finalHealth.healthy,
                    1
                );

                assert.equal(

                    finalHealth.browsers[0].pageCount,

                    health.browsers[0].pageCount
                );
            }
        );

        const handlerExecutions =

            Array.from(
                executions.values()
            ).reduce((sum, value) => sum + value, 0);

        await test(

            "Execution metrics consistency",

            () => {

                assert.equal(

                    status.browsers.metrics.totalTasks,

                    handlerExecutions
                );

                assert.equal(

                    status.browsers.metrics.successfulTasks,

                    8
                );

                assert.equal(

                    status.browsers.metrics.failedTasks,

                    handlerExecutions - 8
                );
            }
        );

        console.log(
            "\n=== QUEUE PERFORMANCE REPORT ==="
        );

        console.log(

            JSON.stringify({

                status: "SUCCESS",

                connectionMode: "DIRECT",

                browserLaunchCount,

                browserLaunchMs: launchMs,

                browserVersion:

                    finalHealth.browsers[0]
                        .browserVersion,

                totalJobs: 10,

                processedJobs: batch.processed,

                successfulJobs: batch.completed,

                failedJobs: batch.failed,

                cancelledJobs: 1,

                handlerExecutions,

                batchDurationMs,

                throughputJobsPerSecond:

                    Number(

                        (
                            batch.processed /
                            Math.max(1, batchDurationMs) *
                            1000
                        ).toFixed(2)
                    ),

                systemCpuPercent:

                    cpuUsage(cpuBefore, cpuAfter),

                initialFreeMemoryMB:

                    initialMemory,

                batchStartFreeMemoryMB:

                    memoryBefore,

                batchEndFreeMemoryMB:

                    memoryAfter,

                retryDelaysMs: retryDelays,

                queue: status.queue,

                browserMetrics:

                    status.browsers.metrics,

                taskReports

            }, null, 4)
        );

    } finally {

        console.log(
            "\n[8/8] Kaynaklar kapatiliyor..."
        );

        let cleanupSafe = true;

        try {

            if (service) {

                const shutdown =
                    await service.shutdown();

                console.log(

                    "Shutdown:",

                    JSON.stringify(
                        shutdown,
                        null,
                        4
                    )
                );

                await test(

                    "Graceful service shutdown",

                    () => {

                        assert.equal(
                            shutdown.success,
                            true
                        );

                        assert.equal(
                            shutdown.remainingBrowsers,
                            0
                        );

                        assert.equal(
                            shutdown.stoppedWorkers,
                            1
                        );
                    }
                );

            } else if (manager) {

                const shutdown =
                    await manager.shutdown();

                assert.equal(
                    shutdown.success,
                    true
                );
            }

        } catch (error) {

            cleanupSafe = false;

            throw error;

        } finally {

            if (
                profileDirectory &&
                cleanupSafe
            ) {

                await fs.rm(

                    profileDirectory,

                    {

                        recursive: true,

                        force: true,

                        maxRetries: 5,

                        retryDelay: 200
                    }
                );

                await test(

                    "Temporary profile cleanup",

                    async () => {

                        await assert.rejects(

                            fs.access(profileDirectory),

                            { code: "ENOENT" }
                        );
                    }
                );

            } else if (profileDirectory) {

                console.log(
                    "[WARNING] Profile retained because shutdown failed"
                );
            }

            console.log(

                "Final Free RAM MB:",

                freeMemoryMB()
            );

            console.log(

                "Total MS:",

                Math.round(
                    performance.now() - startedAt
                )
            );
        }
    }

    assert.equal(passed, 19);

    console.log(

        `\nQUEUE INTEGRATION TEST: ${passed}/19 SUCCESS`
    );
}

run().catch(error => {

    console.error(
        "\n=== QUEUE INTEGRATION ERROR ==="
    );

    console.error(
        error.stack || error.message
    );

    process.exitCode = 1;
});
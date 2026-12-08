"use strict";

const os = require("node:os");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

const { plugin } = require("puppeteer-with-fingerprints");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const config = require(
    "../src/config/browser.config"
);

const TEST_MAX_BROWSERS = 2;
const MIN_FREE_RAM_MB = 512;
const TASKS_PER_BROWSER = 5;

function freeMemoryMB() {
    return Math.round(os.freemem() / 1024 ** 2);
}

function cpuSnapshot() {

    return os.cpus().reduce((result, cpu) => {

        result.idle += cpu.times.idle;

        result.total += Object.values(
            cpu.times
        ).reduce((sum, value) => sum + value, 0);

        return result;

    }, {
        idle: 0,
        total: 0
    });
}

function cpuUsage(before, after) {

    const total = after.total - before.total;
    const idle = after.idle - before.idle;

    if (total <= 0) {
        return null;
    }

    return Number(
        ((1 - idle / total) * 100).toFixed(2)
    );
}

async function run() {

    const initialMemory = freeMemoryMB();

    const profiles = [];
    const results = [];
    const launchResults = [];

    let manager = null;
    let launchFailure = null;
    let stopReason = null;

    const startedAt = Date.now();

    console.log("\n=== SISTEM BILGILERI ===");

    console.log("CPU:", os.cpus()[0].model);
    console.log("Logical CPU:", os.cpus().length);

    console.log(
        "Total RAM MB:",
        Math.round(os.totalmem() / 1024 ** 2)
    );

    console.log("Free RAM MB:", initialMemory);
    console.log("Configured Limit:", config.maxActiveBrowsers);
    console.log("Test Limit:", TEST_MAX_BROWSERS);
    console.log("Minimum Free RAM MB:", MIN_FREE_RAM_MB);

    try {

        plugin.setEngineTimeout(config.engineTimeout);

        manager = new BrowserManager({

            maxBrowsers: TEST_MAX_BROWSERS,

            browserTimeout: config.browserTimeout,

            healthTimeout: 10000,

            launcher: async () => {

                const directory = await fs.mkdtemp(
                    path.join(os.tmpdir(), "seo-capacity-")
                );

                profiles.push(directory);

                plugin.useProfile(directory, {
                    loadFingerprint: false,
                    loadProxy: false
                });

                return plugin.launch({
                    headless: config.headless
                });
            }
        });

        for (
            let count = 1;
            count <= TEST_MAX_BROWSERS;
            count++
        ) {

            const memoryBefore = freeMemoryMB();

            console.log(
                `\n=== CAPACITY LEVEL ${count} ===`
            );

            console.log(
                "Free RAM Before MB:",
                memoryBefore
            );

            if (memoryBefore < MIN_FREE_RAM_MB) {

                stopReason = "LOW_AVAILABLE_MEMORY";

                console.log(
                    "[STOP] Yeterli bos RAM bulunmuyor."
                );

                break;
            }

            const cpuBefore = cpuSnapshot();

            console.log(
                `[START] Browser ${count}`
            );

            let worker;

            try {

                worker = await manager.startBrowser();

            } catch (error) {

                launchFailure = error.message;
                stopReason = "BROWSER_LAUNCH_FAILED";

                console.log(
                    "[ERROR] Browser launch:",
                    error.message
                );

                break;
            }

            const memoryAfter = freeMemoryMB();

            launchResults.push({

                workerId: worker.id,

                browserNumber: count,

                launchMs: worker.launchMs,

                freeMemoryBeforeMB: memoryBefore,

                freeMemoryAfterMB: memoryAfter,

                systemMemoryDifferenceMB:
                    memoryBefore - memoryAfter,

                systemCpuDuringLaunchPercent:
                    cpuUsage(cpuBefore, cpuSnapshot())
            });

            console.log("[OK] Browser started");
            console.log("Worker ID:", worker.id);
            console.log("Launch MS:", worker.launchMs);
            console.log("Free RAM After MB:", memoryAfter);

            const health = await manager.checkHealth();

            assert.equal(health.total, count);
            assert.equal(health.healthy, count);

            console.log(
                `[OK] Healthy browsers: ${health.healthy}/${count}`
            );

            if (memoryAfter < MIN_FREE_RAM_MB) {

                stopReason = "LOW_MEMORY_AFTER_LAUNCH";

                console.log(
                    "[STOP] Gorev testi icin RAM rezervi yetersiz."
                );

                break;
            }

            const levelStartedAt = Date.now();
            const levelCpuBefore = cpuSnapshot();

            const taskResults = [];

            console.log(
                `\n[TEST] ${count} concurrent tasks per round`
            );

            for (
                let round = 1;
                round <= TASKS_PER_BROWSER;
                round++
            ) {

                if (freeMemoryMB() < MIN_FREE_RAM_MB) {

                    stopReason = "LOW_MEMORY_DURING_TASKS";

                    console.log(
                        "[STOP] RAM rezervi yetersiz."
                    );

                    break;
                }

                const batch = await Promise.allSettled(

                    Array.from(
                        { length: count },

                        (_, index) => {

                            const taskStartedAt = Date.now();

                            return manager.executeTask(
                                async (page, context) => {

                                    const taskId =
                                        `${count}-${round}-${index}`;

                                    await page.setContent(`
                                        <!DOCTYPE html>
                                        <html>
                                            <head>
                                                <title>Capacity Test</title>
                                            </head>
                                            <body>
                                                <div id="task">
                                                    ${taskId}
                                                </div>
                                            </body>
                                        </html>
                                    `);

                                    const value =
                                        await page.$eval(
                                            "#task",
                                            element =>
                                                element.textContent.trim()
                                        );

                                    assert.equal(value, taskId);

                                    return {

                                        taskId,

                                        workerId:
                                            context.workerId,

                                        durationMs:
                                            Date.now() -
                                            taskStartedAt
                                    };
                                }
                            );
                        }
                    )
                );

                for (const item of batch) {

                    if (item.status === "fulfilled") {

                        taskResults.push({
                            status: "SUCCESS",
                            ...item.value
                        });

                    } else {

                        taskResults.push({
                            status: "FAILED",
                            error: item.reason?.message ||
                                String(item.reason)
                        });
                    }
                }

                const successfulBatch = batch.filter(
                    item => item.status === "fulfilled"
                );

                const uniqueWorkers = new Set(
                    successfulBatch.map(
                        item => item.value.workerId
                    )
                );

                console.log(
                    `Round ${round}: ` +
                    `${successfulBatch.length}/${count} SUCCESS | ` +
                    `Workers: ${uniqueWorkers.size} | ` +
                    `Free RAM: ${freeMemoryMB()} MB`
                );
            }

            const elapsedMs =
                Date.now() - levelStartedAt;

            const successful = taskResults.filter(
                item => item.status === "SUCCESS"
            );

            const failed = taskResults.filter(
                item => item.status === "FAILED"
            );

            const finalHealth =
                await manager.checkHealth();

            const completed =
                taskResults.length ===
                count * TASKS_PER_BROWSER;

            const report = {

                browserCount: count,

                completed,

                expectedTasks:
                    count * TASKS_PER_BROWSER,

                totalTasks: taskResults.length,

                successfulTasks: successful.length,

                failedTasks: failed.length,

                healthyBrowsers: finalHealth.healthy,

                averageTaskMs:

                    successful.length === 0
                        ? null
                        : Math.round(
                            successful.reduce(
                                (sum, item) =>
                                    sum + item.durationMs,
                                0
                            ) / successful.length
                        ),

                elapsedMs,

                tasksPerSecond:

                    elapsedMs > 0
                        ? Number((
                            successful.length /
                            (elapsedMs / 1000)
                        ).toFixed(2))
                        : null,

                systemCpuPercent:
                    cpuUsage(
                        levelCpuBefore,
                        cpuSnapshot()
                    ),

                freeMemoryMB: freeMemoryMB(),

                passed:

                    completed &&
                    failed.length === 0 &&
                    finalHealth.healthy === count
            };

            results.push(report);

            console.log("\n=== LEVEL REPORT ===");

            console.log(
                JSON.stringify(report, null, 4)
            );

            if (!report.passed) {

                stopReason =
                    stopReason || "CAPACITY_LEVEL_FAILED";

                break;
            }

            if (stopReason) {
                break;
            }
        }

    } finally {

        console.log("\n=== KAYNAKLAR KAPATILIYOR ===");

        if (manager) {

            const shutdown = await manager.shutdown();

            console.log(
                JSON.stringify(shutdown, null, 4)
            );

            if (!shutdown.success || shutdown.remaining !== 0) {

                throw new Error(
                    "Tarayici kaynaklari tamamen kapatilamadi."
                );
            }

            console.log("[OK] All browsers closed");
        }

        for (const directory of profiles) {

            await fs.rm(directory, {

                recursive: true,
                force: true,
                maxRetries: 5,
                retryDelay: 500
            });
        }

        console.log("[OK] Temporary profiles removed");
    }

    const passedLevels = results.filter(
        item => item.passed
    );

    const verifiedCapacity = passedLevels.reduce(
        (max, item) => Math.max(max, item.browserCount),
        0
    );

    console.log("\n=== FINAL CAPACITY REPORT ===");

    console.log(JSON.stringify({

        status:

            launchFailure
                ? "LAUNCH_FAILED"
                : verifiedCapacity === TEST_MAX_BROWSERS
                    ? "SUCCESS"
                    : "LIMITED",

        testedMaximum: TEST_MAX_BROWSERS,

        verifiedCapacity,

        stopReason,

        launchFailure,

        initialFreeMemoryMB: initialMemory,

        finalFreeMemoryMB: freeMemoryMB(),

        totalMs: Date.now() - startedAt,

        launchResults,

        capacityResults: results

    }, null, 4));

    if (launchFailure) {
        process.exitCode = 1;
    }
}

run().catch(error => {

    console.error("\n=== CAPACITY TEST ERROR ===");

    console.error(error.stack || error.message);

    process.exitCode = 1;
});
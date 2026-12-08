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

function freeMemoryMB() {
    return Math.round(os.freemem() / 1024 ** 2);
}

async function run() {

    let manager = null;
    let profileDirectory = null;
    let launchCount = 0;

    const startedAt = Date.now();
    const initialMemory = freeMemoryMB();

    const taskResults = [];

    console.log("\n=== SISTEM BILGILERI ===");

    console.log("Free RAM MB:", initialMemory);
    console.log("Configured Browser Limit:", config.maxActiveBrowsers);
    console.log("Test Browser Limit: 1");

    if (initialMemory < 512) {
        throw new Error("Test icin yeterli bos RAM yok.");
    }

    try {

        profileDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), "seo-integration-")
        );

        plugin.setEngineTimeout(config.engineTimeout);

        manager = new BrowserManager({

            maxBrowsers: 1,

            browserTimeout: config.browserTimeout,

            healthTimeout: 10000,

            launcher: async () => {

                launchCount++;

                plugin.useProfile(profileDirectory, {
                    loadFingerprint: false,
                    loadProxy: false
                });

                return plugin.launch({
                    headless: config.headless
                });
            }
        });

        console.log("\n[1/8] Gercek tarayici baslatiliyor...");

        const worker = await manager.startBrowser();

        assert.equal(worker.state, "READY");
        assert.equal(launchCount, 1);

        console.log("[OK] Browser startup");
        console.log("Worker ID:", worker.id);
        console.log("Launch MS:", worker.launchMs);

        console.log("\n[2/8] Kapasite kontrolu...");

        await assert.rejects(
            () => manager.startBrowser(),
            /capacity/
        );

        assert.equal(launchCount, 1);

        console.log("[OK] Real browser capacity protection");

        console.log("\n[3/8] Tarayici saglik kontrolu...");

        const initialHealth = await manager.checkHealth();

        assert.equal(initialHealth.total, 1);
        assert.equal(initialHealth.healthy, 1);

        const initialPageCount =
            initialHealth.browsers[0].pageCount;

        console.log("[OK] Real browser health");
        console.log("Browser:", initialHealth.browsers[0].browserVersion);
        console.log("Initial Pages:", initialPageCount);

        console.log("\n[4/8] Sirali gorevler calistiriliyor...");

        for (let index = 1; index <= 4; index++) {

            const taskStartedAt = Date.now();

            const result = await manager.executeTask(
                async (page, context) => {

                    await page.setContent(`
                        <!DOCTYPE html>
                        <html>
                            <head>
                                <title>SEO Task ${index}</title>
                            </head>
                            <body>
                                <h1 id="task">${index}</h1>
                            </body>
                        </html>
                    `);

                    const data = await page.evaluate(() => ({
                        title: document.title,
                        task: Number(
                            document.querySelector("#task").textContent
                        )
                    }));

                    return {
                        ...data,
                        workerId: context.workerId
                    };
                }
            );

            assert.equal(result.task, index);
            assert.equal(result.title, `SEO Task ${index}`);
            assert.equal(result.workerId, worker.id);

            const durationMs = Date.now() - taskStartedAt;

            taskResults.push({
                task: index,
                workerId: result.workerId,
                durationMs
            });

            console.log(
                `[OK] Task ${index} completed: ${durationMs} ms`
            );
        }

        assert.equal(launchCount, 1);

        console.log("[OK] Browser reuse verified");

        console.log("\n[5/8] Gorev hata yonetimi...");

        await assert.rejects(
            () => manager.executeTask(async () => {
                throw new Error("Controlled task failure.");
            }),
            /Controlled task failure/
        );

        assert.equal(
            manager.getStatus().pool.available,
            1
        );

        console.log("[OK] Failed task recovery");

        console.log("\n[6/8] Hata sonrasi tarayici testi...");

        const recovery = await manager.executeTask(
            async (page, context) => {

                await page.setContent(
                    "<html><head><title>RECOVERY</title></head></html>"
                );

                return {
                    title: await page.title(),
                    workerId: context.workerId
                };
            }
        );

        assert.equal(recovery.title, "RECOVERY");
        assert.equal(recovery.workerId, worker.id);
        assert.equal(launchCount, 1);

        console.log("[OK] Browser recovery");

        console.log("\n[7/8] Kaynak ve performans kontrolu...");

        const finalHealth = await manager.checkHealth();

        assert.equal(finalHealth.healthy, 1);

        assert.equal(
            finalHealth.browsers[0].pageCount,
            initialPageCount
        );

        const status = manager.getStatus();

        assert.equal(status.metrics.totalTasks, 6);
        assert.equal(status.metrics.successfulTasks, 5);
        assert.equal(status.metrics.failedTasks, 1);
        assert.equal(status.metrics.activeTasks, 0);

        assert.equal(status.pool.busy, 0);
        assert.equal(status.pool.available, 1);

        console.log("[OK] Page cleanup");
        console.log("[OK] Task metrics");
        console.log("[OK] Lease cleanup");

        console.log("\n=== ENTEGRASYON RAPORU ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            browser: finalHealth.browsers[0].browserVersion,

            browserLaunchCount: launchCount,

            browserLaunchMs: worker.launchMs,

            elapsedBeforeShutdownMs: Date.now() - startedAt,

            freeMemoryBeforeMB: initialMemory,

            freeMemoryDuringMB: freeMemoryMB(),

            taskResults,

            manager: status

        }, null, 4));

    } finally {

        console.log("\n[8/8] Kaynaklar kapatiliyor...");

        if (manager) {

            const shutdown = await manager.shutdown();

            console.log(
                "Shutdown:",
                JSON.stringify(shutdown, null, 4)
            );

            if (!shutdown.success || shutdown.remaining !== 0) {
                throw new Error(
                    "Tarayici kaynaklari tamamen kapatilamadi."
                );
            }

            console.log("[OK] Browser manager shutdown");
        }

        if (profileDirectory) {

            await fs.rm(profileDirectory, {

                recursive: true,
                force: true,
                maxRetries: 5,
                retryDelay: 500
            });

            console.log("[OK] Temporary profile cleanup");
        }

        console.log("Free RAM MB:", freeMemoryMB());
        console.log("Total MS:", Date.now() - startedAt);
    }
}

run().then(() => {

    console.log("\nINTEGRATION TEST: SUCCESS");

}).catch(error => {

    console.error("\n=== INTEGRATION ERROR ===");
    console.error(error.stack || error.message);

    process.exitCode = 1;
});
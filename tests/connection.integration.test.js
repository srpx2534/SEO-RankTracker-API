"use strict";

const os = require("node:os");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

const { plugin } = require("puppeteer-with-fingerprints");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const ConnectionManager = require(
    "../src/proxies/connection.manager"
);

const config = require(
    "../src/config/browser.config"
);

const TEST_URL = "https://httpbin.org/html";
const MIN_FREE_RAM_MB = 512;

function freeMemoryMB() {

    return Math.round(
        os.freemem() / 1024 ** 2
    );
}

async function run() {

    const startedAt = Date.now();

    let browserManager = null;
    let profileDirectory = null;
    let launchCount = 0;

    const results = [];

    console.log("\n=== SISTEM BILGILERI ===");

    console.log("Free RAM MB:", freeMemoryMB());

    if (freeMemoryMB() < MIN_FREE_RAM_MB) {

        throw new Error(
            "Test icin yeterli bos RAM yok."
        );
    }

    try {

        console.log("\n[1/8] Baglanti modu belirleniyor...");

        const connectionManager =
            new ConnectionManager();

        const connectionStatus =
            connectionManager.initialize();

        assert.equal(
            connectionStatus.ready,
            true
        );

        assert.equal(
            connectionStatus.mode,
            "DIRECT",
            "This test requires direct mode."
        );

        const connection =
            connectionManager.resolveConnection();

        assert.equal(connection.proxy, null);

        console.log("[OK] Connection mode:", connection.mode);

        console.log("\n[2/8] Tarayici profili hazirlaniyor...");

        profileDirectory = await fs.mkdtemp(

            path.join(
                os.tmpdir(),
                "seo-connection-"
            )
        );

        plugin.setEngineTimeout(
            config.engineTimeout
        );

        console.log("[OK] Temporary profile created");

        console.log("\n[3/8] Tarayici baslatiliyor...");

        browserManager = new BrowserManager({

            maxBrowsers: 1,

            browserTimeout:
                config.browserTimeout,

            healthTimeout: 10000,

            launcher: async () => {

                launchCount++;

                plugin.useProfile(
                    profileDirectory,
                    {
                        loadFingerprint: false,
                        loadProxy: false
                    }
                );

                return plugin.launch({

                    headless: config.headless
                });
            }
        });

        const worker =
            await browserManager.startBrowser();

        assert.equal(worker.state, "READY");

        console.log("[OK] Browser startup");
        console.log("Worker ID:", worker.id);
        console.log("Launch MS:", worker.launchMs);

        console.log("\n[4/8] Tarayici saglik kontrolu...");

        const health =
            await browserManager.checkHealth();

        assert.equal(health.total, 1);
        assert.equal(health.healthy, 1);

        const initialPageCount =
            health.browsers[0].pageCount;

        console.log("[OK] Browser health");
        console.log(
            "Browser:",
            health.browsers[0].browserVersion
        );

        console.log("\n[5/8] Gercek HTTPS baglantisi...");

        for (let index = 1; index <= 2; index++) {

            const requestStartedAt = Date.now();

            const result =
                await browserManager.executeTask(

                    async (page, context) => {

                        const response =
                            await page.goto(
                                TEST_URL,
                                {
                                    waitUntil: "domcontentloaded",
                                    timeout: config.browserTimeout
                                }
                            );

                        if (!response) {

                            throw new Error(
                                "No HTTP response received."
                            );
                        }

                        const httpStatus =
                            response.status();

                        assert.equal(
                            httpStatus,
                            200
                        );

                        console.log("\n--- HTTP DIAGNOSTICS ---");

                        console.log(
                            "HTTP Status:",
                            response.status()
                        );

                        const contentType =
                            response.headers()["content-type"] ?? "";

                        console.log(
                            "Content Type:",
                            contentType
                        );

                        console.log(
                            "Response URL:",
                            response.url()
                        );

                        assert.match(
                            contentType,
                            /text\/html/i
                        );

                        await page.waitForSelector(
                            "body",
                            {
                                timeout: 10000
                            }
                        );

                        console.log(
                            "[OK] HTML body available"
                        );

                        const pageData =
                            await page.evaluate(() => ({

                                title: document.title,

                                heading:
                                    document.querySelector("h1")
                                        ?.textContent.trim() ?? null,

                                url: location.href,

                                secure:
                                    location.protocol === "https:"
                            }));

                        const contentCheck = await page.evaluate(() => ({

                            readyState:
                                document.readyState,

                            contentType:
                                document.contentType,

                            htmlLength:
                                document.documentElement.outerHTML.length,

                            bodyTextLength:
                                document.body.innerText.trim().length,

                            headingCount:
                                document.querySelectorAll("h1").length,

                            paragraphCount:
                                document.querySelectorAll("p").length
                        }));

                        console.log(
                            JSON.stringify(
                                contentCheck,
                                null,
                                4
                            )
                        );

                        assert.ok(
                            ["interactive", "complete"]
                                .includes(contentCheck.readyState)
                        );

                        assert.equal(
                            contentCheck.contentType,
                            "text/html"
                        );

                        assert.ok(
                            contentCheck.htmlLength > 100
                        );

                        assert.ok(
                            contentCheck.bodyTextLength > 100
                        );

                        assert.ok(
                            contentCheck.headingCount > 0
                        );

                        assert.ok(
                            contentCheck.paragraphCount > 0
                        );

                        console.log(
                            "[OK] HTML content validation"
                        );

                        assert.equal(
                            pageData.secure,
                            true
                        );

                        assert.equal(
                            new URL(pageData.url).hostname,
                            "httpbin.org"
                        );

                        assert.equal(
                            new URL(pageData.url).pathname,
                            "/html"
                        );

                        console.log(
                            "[OK] Destination URL validation"
                        );

                        return {

                            request: index,

                            connectionMode:
                                connection.mode,

                            workerId:
                                context.workerId,

                            httpStatus,

                            ...pageData,

                            durationMs:
                                Date.now() -
                                requestStartedAt
                        };
                    }
                );

            assert.equal(
                result.workerId,
                worker.id
            );

            results.push(result);

            console.log(
                `[OK] Request ${index}: ` +
                `HTTP ${result.httpStatus} | ` +
                `${result.durationMs} ms`
            );
        }

        console.log("\n[6/8] Tarayici tekrar kullanim kontrolu...");

        assert.equal(launchCount, 1);

        assert.equal(
            new Set(
                results.map(result => result.workerId)
            ).size,
            1
        );

        console.log("[OK] Browser reuse verified");

        console.log("\n[7/8] Kaynak ve performans kontrolu...");

        const finalHealth =
            await browserManager.checkHealth();

        const status =
            browserManager.getStatus();

        assert.equal(
            finalHealth.healthy,
            1
        );

        assert.equal(
            finalHealth.browsers[0].pageCount,
            initialPageCount
        );

        assert.equal(
            status.metrics.totalTasks,
            2
        );

        assert.equal(
            status.metrics.successfulTasks,
            2
        );

        assert.equal(
            status.metrics.failedTasks,
            0
        );

        assert.equal(
            status.metrics.activeTasks,
            0
        );

        assert.equal(status.pool.busy, 0);
        assert.equal(status.pool.available, 1);

        console.log("[OK] Page cleanup");
        console.log("[OK] Task metrics");
        console.log("[OK] Browser availability");

        console.log("\n=== CONNECTION REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            connectionMode:
                connection.mode,

            proxyUsed: false,

            browser:
                finalHealth.browsers[0].browserVersion,

            browserLaunchCount:
                launchCount,

            browserLaunchMs:
                worker.launchMs,

            totalRequests:
                results.length,

            successfulRequests:
                results.length,

            averageRequestMs:

                Math.round(

                    results.reduce(
                        (sum, result) =>
                            sum + result.durationMs,
                        0
                    ) / results.length
                ),

            freeMemoryMB:
                freeMemoryMB(),

            requests:
                results,

            manager:
                status

        }, null, 4));

    } finally {

        console.log("\n[8/8] Kaynaklar kapatiliyor...");

        if (browserManager) {

            const shutdown =
                await browserManager.shutdown();

            console.log(
                "Shutdown:",
                JSON.stringify(shutdown, null, 4)
            );

            if (
                !shutdown.success ||
                shutdown.remaining !== 0
            ) {

                throw new Error(
                    "Browser shutdown failed."
                );
            }

            console.log("[OK] Browser manager shutdown");
        }

        if (profileDirectory) {

            await fs.rm(
                profileDirectory,
                {
                    recursive: true,
                    force: true,
                    maxRetries: 5,
                    retryDelay: 500
                }
            );

            console.log("[OK] Temporary profile cleanup");
        }

        console.log(
            "Free RAM MB:",
            freeMemoryMB()
        );

        console.log(
            "Total MS:",
            Date.now() - startedAt
        );
    }
}

run()

    .then(() => {

        console.log(
            "\nCONNECTION INTEGRATION TEST: SUCCESS"
        );
    })

    .catch(error => {

        console.error(
            "\n=== CONNECTION INTEGRATION ERROR ==="
        );

        console.error(
            error.stack || error.message
        );

        process.exitCode = 1;
    });
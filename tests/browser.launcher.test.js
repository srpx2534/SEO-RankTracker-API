"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const config = require(
    "../src/config/browser.config"
);

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const {
    resolveExecutable,
    createBrowserLauncher,
    getBrowserSession
} = require(
    "../src/browsers/browser.launcher"
);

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

    let manager = null;
    let browser = null;
    let worker = null;
    let session = null;
    let diagnostics = null;
    let baselinePages = null;
    let finalPages = null;
    let shutdown = null;
    let launchCount = 0;

    const initialMemory = freeMemoryMB();

    try {

        await test(
            "Available system memory",
            () => {
                assert.ok(
                    initialMemory >= 512,
                    "At least 512 MB free RAM required."
                );
            }
        );

        console.log(
            "[INFO] Free memory:",
            initialMemory,
            "MB"
        );

        const executable = resolveExecutable();

        await test(
            "Installed Chrome executable",
            () => {
                assert.ok(
                    fs.statSync(executable).isFile()
                );
            }
        );

        await test(
            "Invalid executable protection",
            () => {
                assert.throws(
                    () => resolveExecutable(
                        path.join(
                            os.tmpdir(),
                            "nonexistent-seo-chrome.exe"
                        )
                    ),
                    {
                        code: "BROWSER_EXECUTABLE_NOT_FOUND"
                    }
                );
            }
        );

        await test(
            "Invalid launcher configuration protection",
            () => {
                assert.throws(() =>
                    createBrowserLauncher({
                        headless: "false"
                    })
                );

                assert.throws(() =>
                    createBrowserLauncher({
                        timeout: 0
                    })
                );
            }
        );

        const launcher = createBrowserLauncher();

        await test(
            "Launcher factory initialization",
            () => {
                assert.equal(
                    typeof launcher,
                    "function"
                );
            }
        );

        await test(
            "Invalid worker identifier protection",
            async () => {
                await assert.rejects(
                    launcher({
                        workerId: "invalid-worker"
                    })
                );
            }
        );

        manager = new BrowserManager({
            maxBrowsers: 1,

            browserTimeout: config.browserTimeout,

            healthTimeout: 10000,

            launcher: async context => {
                browser = await launcher(context);
                launchCount++;
                return browser;
            }
        });

        await test(
            "Browser manager initialization",
            () => {
                assert.equal(
                    manager.getStatus().pool.totalBrowsers,
                    0
                );
            }
        );

        await test(
            "Real Chrome startup",
            async () => {
                worker = await manager.startBrowser();

                assert.equal(worker.state, "READY");
                assert.equal(launchCount, 1);
            }
        );

        await test(
            "Worker identifier association",
            () => {
                session = getBrowserSession(browser);

                assert.ok(session);

                assert.equal(
                    session.workerId,
                    worker.id
                );
            }
        );

        await test(
            "Real browser version",
            () => {
                assert.match(
                    session.version,
                    /Chrome|Chromium/i
                );
            }
        );

        await test(
            "Central headless configuration",
            () => {
                assert.equal(
                    session.headless,
                    config.headless
                );
            }
        );

        await test(
            "Browser startup timing",
            () => {
                assert.ok(
                    Number.isSafeInteger(
                        session.launchMs
                    )
                );

                assert.ok(session.launchMs >= 0);
            }
        );

        await test(
            "Temporary profile reporting",
            () => {
                assert.equal(
                    session.persistent,
                    false
                );

                assert.equal(
                    session.profileId,
                    null
                );
            }
        );

        await test(
            "Immutable browser session metadata",
            () => {
                assert.ok(
                    Object.isFrozen(session)
                );
            }
        );

        baselinePages = (await browser.pages()).length;

        await test(
            "Real local HTML execution",
            async () => {

                diagnostics =
                    await manager.executeTask(
                        async (page, context) => {

                            await page.setContent(
                                "<html>" +
                                "<head><title>Launcher Test</title></head>" +
                                "<body><h1>SEO RankTracker</h1></body>" +
                                "</html>"
                            );

                            const data =
                                await page.evaluate(() => ({
                                    title: document.title,

                                    heading:
                                        document.querySelector(
                                            "h1"
                                        ).textContent,

                                    userAgent:
                                        navigator.userAgent,

                                    platform:
                                        navigator.platform,

                                    language:
                                        navigator.language
                                }));

                            return {
                                workerId: context.workerId,
                                ...data
                            };
                        }
                    );

                assert.equal(
                    diagnostics.title,
                    "Launcher Test"
                );

                assert.equal(
                    diagnostics.heading,
                    "SEO RankTracker"
                );
            }
        );

        await test(
            "Real User-Agent measurement",
            () => {
                assert.ok(
                    typeof diagnostics.userAgent ===
                    "string"
                );

                assert.ok(
                    diagnostics.userAgent.length > 20
                );
            }
        );

        await test(
            "Task worker consistency",
            () => {
                assert.equal(
                    diagnostics.workerId,
                    session.workerId
                );
            }
        );

        await test(
            "Automatic task page cleanup",
            async () => {

                finalPages =
                    (await browser.pages()).length;

                assert.equal(
                    finalPages,
                    baselinePages
                );
            }
        );

        await test(
            "Browser health verification",
            async () => {

                const health =
                    await manager.checkHealth();

                assert.equal(health.total, 1);
                assert.equal(health.healthy, 1);
                assert.equal(health.unhealthy, 0);
            }
        );

        await test(
            "Browser capacity protection",
            async () => {
                await assert.rejects(
                    manager.startBrowser()
                );

                assert.equal(launchCount, 1);
            }
        );

        await test(
            "Graceful browser shutdown",
            async () => {

                shutdown = await manager.shutdown();

                assert.equal(
                    shutdown.success,
                    true
                );

                assert.equal(
                    manager.getStatus().pool.totalBrowsers,
                    0
                );
            }
        );

        await test(
            "Disconnected session cleanup",
            () => {
                assert.equal(
                    getBrowserSession(browser),
                    null
                );
            }
        );

        console.log(
            "\n=== REAL BROWSER DIAGNOSTICS ==="
        );

        console.log(JSON.stringify({
            ...session,
            userAgent: diagnostics.userAgent,
            platform: diagnostics.platform,
            language: diagnostics.language
        }, null, 4));

        console.log(
            "\n=== BROWSER LAUNCHER REPORT ==="
        );

        console.log(JSON.stringify({
            status: "SUCCESS",

            tests: {
                total,
                passed,
                failed: total - passed
            },

            realBrowser: true,
            browserLaunches: launchCount,
            browserVersion: session.version,
            browserLaunchMs: session.launchMs,

            baselinePages,
            finalPages,

            workerAssociation: true,
            realUserAgent: true,
            persistentProfile: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers,

            memory: {
                initialFreeMB: initialMemory,
                finalFreeMB: freeMemoryMB()
            },

            durationMs: Math.round(
                performance.now() - started
            ),

            externalTestRequests: 0,
            googleRequests: 0

        }, null, 4));

        console.log(
            `\nBROWSER LAUNCHER TEST: ${passed}/${total} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {

    console.error(
        "\n=== BROWSER LAUNCHER ERROR ==="
    );

    console.error(error);

    process.exitCode = 1;
});
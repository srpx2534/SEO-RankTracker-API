"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const config = require(
    "../src/config/browser.config"
);

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const {
    createBrowserLauncher,
    getBrowserSession
} = require(
    "../src/browsers/browser.launcher"
);

const {
    detectDeviceType,
    parseBrowserVersion,
    collectBrowserMetadata
} = require(
    "../src/browsers/browser.metadata"
);

const {
    createSearchResult
} = require(
    "../src/search/search.result"
);

let passed = 0;
let total = 0;

async function test(name, operation) {
    total++;
    await operation();
    passed++;
    console.log(`[OK] ${name}`);
}

async function run() {

    const started = performance.now();

    let manager = null;
    let browser = null;
    let worker = null;
    let metadata = null;
    let secondMetadata = null;
    let searchResult = null;
    let baselinePages = null;
    let launchCount = 0;

    const initialFreeMB = Math.round(
        os.freemem() / 1024 ** 2
    );

    try {

        console.log("\n=== UNIT TESTS ===");

        await test("Desktop device classification", () => {
            assert.equal(
                detectDeviceType(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
                ),
                "DESKTOP"
            );
        });

        await test("Mobile device classification", () => {
            assert.equal(
                detectDeviceType(
                    "Mozilla/5.0 (Linux; Android 14) Mobile"
                ),
                "MOBILE"
            );
        });

        await test("Tablet device classification", () => {
            assert.equal(
                detectDeviceType(
                    "Mozilla/5.0 (Linux; Android 14; Tablet)"
                ),
                "TABLET"
            );
        });

        await test("Unknown device classification", () => {
            assert.equal(detectDeviceType(null), null);
            assert.equal(detectDeviceType("unknown"), null);
        });

        await test("Chrome version parsing", () => {
            assert.deepEqual(
                parseBrowserVersion("Chrome/158.0.8127.108"),
                {
                    name: "Chrome",
                    version: "158.0.8127.108"
                }
            );
        });

        await test("Headless version parsing", () => {
            assert.deepEqual(
                parseBrowserVersion("HeadlessChrome/158.0.0.0"),
                {
                    name: "Chrome",
                    version: "158.0.0.0"
                }
            );
        });

        await test("Unknown version protection", () => {
            assert.deepEqual(
                parseBrowserVersion("unknown"),
                {
                    name: null,
                    version: null
                }
            );
        });

        await test("Invalid page protection", async () => {
            await assert.rejects(
                collectBrowserMetadata(null)
            );

            await assert.rejects(
                collectBrowserMetadata({})
            );
        });

        console.log("\n=== REAL BROWSER TESTS ===");

        await test("Available system memory", () => {
            assert.ok(
                initialFreeMB >= 512,
                "At least 512 MB free RAM required."
            );
        });

        const launcher = createBrowserLauncher();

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

        await test("Real browser startup", async () => {
            worker = await manager.startBrowser();
            assert.equal(worker.state, "READY");
        });

        baselinePages = (await browser.pages()).length;

        await test("Real metadata collection", async () => {

            metadata = await manager.executeTask(
                async (page, context) => {

                    await page.setContent(
                        "<html><head>" +
                        "<title>Metadata Test</title>" +
                        "</head><body>" +
                        "<h1>Local metadata test</h1>" +
                        "</body></html>"
                    );

                    return collectBrowserMetadata(
                        page,
                        context
                    );
                }
            );

            assert.ok(metadata.browser);
            assert.ok(metadata.profile);
            assert.ok(metadata.device);
            assert.ok(metadata.collection);
        });

        await test("Worker identifier consistency", () => {
            assert.equal(
                metadata.browser.workerId,
                worker.id
            );
        });

        await test("Real browser version consistency", async () => {
            const expected = parseBrowserVersion(
                await browser.version()
            );

            assert.equal(
                metadata.browser.version,
                expected.version
            );

            assert.equal(
                metadata.browser.name,
                expected.name
            );
        });

        await test("Real User-Agent collection", async () => {
            assert.equal(
                metadata.browser.userAgent,
                await browser.userAgent()
            );
        });

        await test("Real platform collection", () => {
            assert.equal(
                typeof metadata.browser.platform,
                "string"
            );
        });

        await test("Real language collection", () => {
            assert.equal(
                typeof metadata.browser.language,
                "string"
            );

            assert.ok(
                Array.isArray(metadata.browser.languages)
            );
        });

        await test("Real timezone collection", () => {
            assert.equal(
                typeof metadata.browser.timezone,
                "string"
            );

            assert.doesNotThrow(() =>
                new Intl.DateTimeFormat("en", {
                    timeZone: metadata.browser.timezone
                })
            );
        });

        await test("Real viewport collection", () => {
            assert.ok(metadata.browser.viewport.width > 0);
            assert.ok(metadata.browser.viewport.height > 0);
        });

        await test("Real screen collection", () => {
            assert.ok(metadata.browser.screen.width > 0);
            assert.ok(metadata.browser.screen.height > 0);
            assert.ok(metadata.browser.screen.colorDepth > 0);
        });

        await test("Real device pixel ratio", () => {
            assert.ok(
                metadata.browser.devicePixelRatio > 0
            );
        });

        await test("Real hardware concurrency", () => {
            assert.ok(
                metadata.browser.hardwareConcurrency > 0
            );
        });

        await test("Optional device memory", () => {
            const memory = metadata.browser.deviceMemoryGB;

            assert.ok(
                memory === null ||
                (
                    Number.isFinite(memory) &&
                    memory > 0
                )
            );
        });

        await test("Real touch capability", () => {
            assert.ok(
                Number.isSafeInteger(
                    metadata.browser.maxTouchPoints
                )
            );

            assert.ok(
                metadata.browser.maxTouchPoints >= 0
            );
        });

        await test("Cookie capability collection", () => {
            assert.equal(
                typeof metadata.browser.cookieEnabled,
                "boolean"
            );
        });

        await test("Headless configuration consistency", () => {
            assert.equal(
                metadata.browser.headless,
                config.headless
            );
        });

        await test("Temporary profile metadata", () => {
            assert.equal(metadata.profile.id, null);
            assert.equal(metadata.profile.createdAt, null);
            assert.equal(metadata.profile.persistent, false);
            assert.equal(
                metadata.profile.browserInitialized,
                true
            );
        });

        await test("Device classification reporting", () => {
            assert.equal(metadata.device.type, "DESKTOP");

            assert.equal(
                metadata.collection.deviceTypeSource,
                "USER_AGENT_INFERENCE"
            );
        });

        await test("Metadata collection timing", () => {
            assert.ok(
                Number.isSafeInteger(
                    metadata.collection.durationMs
                )
            );

            assert.ok(
                metadata.collection.durationMs >= 0
            );

            assert.ok(
                Number.isFinite(
                    Date.parse(
                        metadata.collection.collectedAt
                    )
                )
            );
        });

        await test("Browser launch timing consistency", () => {
            assert.equal(
                metadata.collection.browserLaunchMs,
                getBrowserSession(browser).launchMs
            );
        });

        await test("Metadata immutability", () => {
            for (const item of [
                metadata,
                metadata.browser,
                metadata.browser.languages,
                metadata.browser.viewport,
                metadata.browser.screen,
                metadata.profile,
                metadata.device,
                metadata.collection
            ]) {
                assert.ok(Object.isFrozen(item));
            }
        });

        await test("Worker mismatch protection", async () => {
            await manager.executeTask(async page => {
                await assert.rejects(
                    collectBrowserMetadata(page, {
                        workerId: "worker_" + randomUUID()
                    }),
                    /Browser worker mismatch/
                );
            });
        });

        await test("Repeated metadata collection", async () => {

            secondMetadata = await manager.executeTask(
                (page, context) =>
                    collectBrowserMetadata(page, context)
            );

            assert.equal(
                secondMetadata.browser.workerId,
                metadata.browser.workerId
            );

            assert.equal(
                secondMetadata.browser.userAgent,
                metadata.browser.userAgent
            );

            assert.equal(launchCount, 1);
        });

        await test("Search result model compatibility", () => {

            searchResult = createSearchResult({
                keyword: "local metadata test",
                targetDomain: "example.com"
            }, {
                status: "INCOMPLETE",

                browser: metadata.browser,
                profile: metadata.profile,
                device: metadata.device,

                timing: {
                    browserLaunchMs:
                        metadata.collection.browserLaunchMs
                },

                durationMs:
                    metadata.collection.durationMs
            });

            assert.equal(
                searchResult.browser.userAgent,
                metadata.browser.userAgent
            );

            assert.equal(
                searchResult.profile.persistent,
                false
            );

            assert.equal(
                searchResult.device.type,
                "DESKTOP"
            );
        });

        await test("Unmeasured connection data remains null", () => {
            assert.equal(searchResult.connection.ip, null);
            assert.equal(searchResult.connection.country, null);
            assert.equal(searchResult.connection.mode, null);
        });

        await test("Unmeasured search data remains null", () => {
            assert.equal(searchResult.match, null);
            assert.equal(searchResult.search.httpStatus, null);
            assert.equal(searchResult.search.finalSearchUrl, null);
            assert.equal(searchResult.retry.attempts, null);
        });

        await test("Sensitive field exclusion", () => {

            const serialized = JSON.stringify(metadata);

            for (const field of [
                "password",
                "apiKey",
                "serviceKey",
                "cookies",
                "fingerprint",
                "userDataDir",
                "directory",
                "authorization"
            ]) {
                assert.equal(
                    serialized.includes(`"${field}":`),
                    false
                );
            }
        });

        await test("Automatic task page cleanup", async () => {
            assert.equal(
                (await browser.pages()).length,
                baselinePages
            );
        });

        await test("Browser health verification", async () => {
            const health = await manager.checkHealth();

            assert.equal(health.total, 1);
            assert.equal(health.healthy, 1);
            assert.equal(health.unhealthy, 0);
        });

        await test("Graceful browser shutdown", async () => {
            const shutdown = await manager.shutdown();

            assert.equal(shutdown.success, true);

            assert.equal(
                manager.getStatus().pool.totalBrowsers,
                0
            );
        });

        await test("Session metadata cleanup", () => {
            assert.equal(getBrowserSession(browser), null);
        });

        console.log("\n=== REAL BROWSER METADATA ===");

        console.log(JSON.stringify(
            metadata,
            null,
            4
        ));

        console.log("\n=== SEARCH MODEL INTEGRATION ===");

        console.log(JSON.stringify(
            searchResult,
            null,
            4
        ));

        console.log("\n=== BROWSER METADATA REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total,
                passed,
                failed: total - passed
            },

            realBrowser: true,
            browserLaunches: launchCount,

            browserVersion: metadata.browser.version,

            browserLaunchMs:
                metadata.collection.browserLaunchMs,

            metadataCollectionMs:
                metadata.collection.durationMs,

            repeatedCollectionMs:
                secondMetadata.collection.durationMs,

            realUserAgent: true,
            realBrowserMetadata: true,
            deviceTypeInferred: true,
            searchModelCompatible: true,

            persistentProfile: false,
            connectionIpMeasured: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers,

            memory: {
                initialFreeMB,
                finalFreeMB: Math.round(
                    os.freemem() / 1024 ** 2
                )
            },

            durationMs: Math.round(
                performance.now() - started
            ),

            externalTestRequests: 0,
            googleRequests: 0

        }, null, 4));

        console.log(
            `\nBROWSER METADATA TEST: ${passed}/${total} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== BROWSER METADATA ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const { createBrowserLauncher } = require(
    "../src/browsers/browser.launcher"
);

const { inspectGoogleHtml } = require(
    "../src/search/search.google.parser"
);

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

async function run() {

    let manager;
    let browser;
    let html;
    let report;
    let baselinePages;
    let blockedRequests = 0;

    const fixture = path.join(
        __dirname,
        "fixtures",
        "google",
        "google_search_response(1).html"
    );

    const expectedTypes = [
        ...Array(3).fill("ADVERTISEMENT"),
        ...Array(10).fill("ORGANIC"),
        ...Array(2).fill("ADVERTISEMENT")
    ];

    const inspect = source =>
        manager.executeTask(async page => {

            await page.setRequestInterception(true);

            page.on("request", request => {
                blockedRequests++;
                request.abort().catch(() => {});
            });

            return inspectGoogleHtml(page, source);
        });

    test("Original HTML fixture exists", () => {
        assert.ok(fs.existsSync(fixture));
    });

    test("Original HTML file integrity", () => {

        const bytes = fs.readFileSync(fixture);

        const hash = createHash("sha256")
            .update(bytes)
            .digest("hex");

        assert.equal(
            hash,
            "a57d66a1390f0da5f7be5a9c346f6e4ec26c8233d3049a8957d13bdc0efa01ff"
        );

        html = bytes.toString("utf8");
    });

    test("Available system memory", () => {
        assert.ok(os.freemem() >= 512 * 1024 ** 2);
    });

    test("Real browser startup", async () => {

        const launcher = createBrowserLauncher();

        manager = new BrowserManager({
            maxBrowsers: 1,

            launcher: async context => {
                browser = await launcher(context);
                return browser;
            }
        });

        const worker = await manager.startBrowser();

        assert.equal(worker.state, "READY");

        baselinePages = (await browser.pages()).length;
    });

    test("Original Google HTML inspection", async () => {

        report = await inspect(html);

        assert.equal(
            report.status,
            "STRUCTURE_RECOGNIZED"
        );
    });

    test("Total candidate count", () => {
        assert.equal(report.candidateCount, 15);
    });

    test("Organic candidate count", () => {
        assert.equal(report.organicCandidates, 10);
    });

    test("Advertisement candidate count", () => {
        assert.equal(report.advertisementCandidates, 5);
    });

    test("Original DOM result ordering", () => {

        assert.deepEqual(
            report.candidates.map(item => item.type),
            expectedTypes
        );
    });

    test("Top advertisement classification", () => {

        assert.ok(
            report.candidates.slice(0, 3)
                .every(item => item.type === "ADVERTISEMENT")
        );
    });

    test("Bottom advertisement classification", () => {

        assert.ok(
            report.candidates.slice(-2)
                .every(item => item.type === "ADVERTISEMENT")
        );
    });

    test("Organic marker consistency", () => {

        assert.ok(
            report.candidates
                .filter(item => item.type === "ORGANIC")
                .every(item =>
                    item.organicMarker &&
                    !item.advertisementMarker
                )
        );
    });

    test("Advertisement marker consistency", () => {

        assert.ok(
            report.candidates
                .filter(item => item.type === "ADVERTISEMENT")
                .every(item =>
                    item.advertisementMarker &&
                    !item.organicMarker
                )
        );
    });

    test("Result title extraction", () => {

        assert.ok(
            report.candidates.every(item => item.title)
        );
    });

    test("Google link extraction", () => {

        assert.ok(
            report.candidates.every(item =>
                item.rawGoogleHref.startsWith("/goto?")
            )
        );
    });

    test("Nested result protection", () => {

        assert.ok(
            report.candidates.every(item => !item.nestedResult)
        );
    });

    test("Invalid candidate count", () => {
        assert.equal(report.invalidCandidates, 0);
    });

    test("Unverified ranking protection", () => {
        assert.equal(report.rankingVerified, false);
        assert.equal(report.destinationUrlsVerified, false);
    });

    test("Unknown HTML structure protection", async () => {

        const result = await inspect(
            "<html><body>Unknown page</body></html>"
        );

        assert.equal(result.status, "PARSE_ERROR");
    });

    test("Malformed result protection", async () => {

        const result = await inspect(
            '<div class="uIV6Ge fqvXQb"></div>'
        );

        assert.equal(result.status, "PARSE_ERROR");
    });

    test("Unknown result type protection", async () => {

        const result = await inspect(`
            <div class="uIV6Ge">
                <a class="UBFage" href="/goto?url=test">
                    <div role="heading" class="F0FGWb">
                        Unknown result
                    </div>
                </a>
            </div>
        `);

        assert.equal(result.status, "PARSE_ERROR");
    });

    test("Conflicting classification protection", async () => {

        const result = await inspect(`
            <div class="uIV6Ge fqvXQb">
                Ucretli sponsorlu reklam
                <a class="UBFage" href="/goto?url=test">
                    <div role="heading" class="F0FGWb">
                        Conflicting result
                    </div>
                </a>
            </div>
        `);

        assert.equal(result.status, "PARSE_ERROR");
    });

    test("Embedded script isolation", async () => {

        await manager.executeTask(async page => {

            await inspectGoogleHtml(
                page,
                "<script>window.fixtureExecuted = true;</script>"
            );

            const executed = await page.evaluate(
                () => window.fixtureExecuted === true
            );

            assert.equal(executed, false);
        });
    });

    test("Automatic task page cleanup", async () => {

        assert.equal(
            (await browser.pages()).length,
            baselinePages
        );
    });

    test("Graceful browser shutdown", async () => {

        const shutdown = await manager.shutdown();

        assert.equal(shutdown.success, true);

        assert.equal(
            manager.getStatus().pool.totalBrowsers,
            0
        );
    });

    let passed = 0;

    try {

        for (const item of tests) {

            await item.operation();

            passed++;

            console.log(`[OK] ${item.name}`);
        }

        console.log("\n=== GOOGLE HTML CANDIDATES ===");

        console.table(
            report.candidates.map((item, index) => ({
                candidateOrder: index + 1,
                type: item.type,
                title: item.title
            }))
        );

        console.log("\n=== GOOGLE HTML PARSER REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total: tests.length,
                passed,
                failed: tests.length - passed
            },

            totalCandidates: report.candidateCount,

            organicCandidates: report.organicCandidates,

            advertisementCandidates:
                report.advertisementCandidates,

            invalidCandidates: report.invalidCandidates,

            durationMs: report.durationMs,

            originalGoogleHtml: true,

            rankingVerified: false,

            destinationUrlsVerified: false,

            blockedPageRequests: blockedRequests,

            liveGoogleNavigation: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers

        }, null, 4));

        console.log(
            `\nGOOGLE HTML PARSER TEST: ${passed}/${tests.length} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== GOOGLE HTML PARSER ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
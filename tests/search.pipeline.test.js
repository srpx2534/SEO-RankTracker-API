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

const { parseGoogleHtml } = require(
    "../src/search/search.pipeline"
);

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const options = {
    googleOrigin: "https://www.google.com"
};

const expectedHosts = [
    "www.teknobeta.com.tr",
    "www.takabilisim.com",
    "www.marcadm.com",
    "www.istanbulwebtasarim.com.tr",
    "www.istanbulweb.com.tr",
    "www.ovarsa.com",
    "wetasome.com",
    "www.xdizayn.net",
    "www.alitarhan.com.tr",
    "www.webioo.com.tr",
    "yandex.com.tr",
    "www.realwebtasarim.com",
    "www.reklowebtasarim.com",
    "www.mediaclick.com.tr",
    "www.webnex.com.tr"
];

function assertFailure(result) {

    assert.equal(result.status, "PARSE_ERROR");
    assert.equal(result.totalCandidates, null);
    assert.equal(result.organicCandidates, null);
    assert.equal(result.advertisementCandidates, null);
    assert.equal(result.results.length, 0);
    assert.equal(result.rankingVerified, false);
    assert.equal(result.destinationUrlsVerified, false);
}

function createFixture({
    advertisement = false,
    title = "Example result",
    displayedUrl = "https://example.com",
    href = "/goto?url=opaque_fixture"
} = {}) {

    return `
        <div class="uIV6Ge ${advertisement ? "" : "fqvXQb"}">

            ${advertisement ? "Ucretli sponsorlu reklam" : ""}

            <a class="UBFage" href="${href}">

                <span class="nC62wb">${displayedUrl}</span>

                <div role="heading" class="F0FGWb">
                    ${title}
                </div>

            </a>
        </div>
    `;
}

async function run() {

    let manager;
    let browser;
    let baselinePages;
    let html;
    let report;
    let blockedRequests = 0;

    const repeatDurations = [];

    const fixture = path.join(
        __dirname,
        "fixtures",
        "google",
        "google_search_response(1).html"
    );

    const parse = source =>
        manager.executeTask(async page => {

            await page.setRequestInterception(true);

            page.on("request", request => {
                blockedRequests++;
                request.abort().catch(() => {});
            });

            return parseGoogleHtml(
                page,
                source,
                options
            );
        });

    test("Original Google HTML integrity", () => {

        const bytes = fs.readFileSync(fixture);

        assert.equal(
            createHash("sha256")
                .update(bytes)
                .digest("hex"),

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

    test("Complete Google HTML pipeline", async () => {

        report = await parse(html);

        assert.equal(
            report.status,
            "CANDIDATES_EXTRACTED"
        );

        assert.equal(report.stage, "COMPLETE");
    });

    test("Complete candidate count", () => {
        assert.equal(report.totalCandidates, 15);
    });

    test("Organic candidate count", () => {
        assert.equal(report.organicCandidates, 10);
    });

    test("Advertisement candidate count", () => {
        assert.equal(report.advertisementCandidates, 5);
    });

    test("All original domain ordering", () => {

        assert.deepEqual(
            report.results.map(item => item.domain),
            expectedHosts
        );
    });

    test("All combined candidate ranks", () => {

        assert.deepEqual(
            report.results.map(
                item => item.candidatePageRank
            ),
            Array.from({ length: 15 }, (_, i) => i + 1)
        );
    });

    test("All organic candidate ranks", () => {

        assert.deepEqual(
            report.results.map(
                item => item.candidateOrganicPageRank
            ),
            [
                null, null, null,
                1, 2, 3, 4, 5,
                6, 7, 8, 9, 10,
                null, null
            ]
        );
    });

    test("All advertisement candidate ranks", () => {

        assert.deepEqual(
            report.results
                .filter(item => item.isAdvertisement)
                .map(item =>
                    item.candidateAdvertisementPageRank
                ),
            [1, 2, 3, 4, 5]
        );
    });

    test("All advertisement positions", () => {

        assert.deepEqual(
            report.advertisementPositions,
            {
                TOP: 3,
                MIDDLE: 0,
                BOTTOM: 2,
                UNKNOWN: 0
            }
        );
    });

    test("All displayed domains extracted", () => {
        assert.equal(
            report.displayedDomainsExtracted,
            15
        );
    });

    test("All Google URLs extracted", () => {

        assert.ok(report.results.every(item =>
            typeof item.googleUrl === "string" &&
            item.googleUrl.startsWith(
                "https://www.google.com/goto?"
            )
        ));
    });

    test("Unresolved destination preservation", () => {

        assert.equal(report.destinationUrlsExtracted, 0);

        assert.equal(
            report.unresolvedDestinationUrls,
            15
        );

        assert.ok(report.results.every(item =>
            item.siteUrl === null
        ));
    });

    test("Unverified ranking protection", () => {

        assert.equal(report.rankingVerified, false);

        assert.equal(
            report.destinationUrlsVerified,
            false
        );

        assert.ok(report.results.every(item =>
            item.domainVerified === false &&
            item.destinationUrlVerified === false
        ));
    });

    test("Complete pipeline timing", () => {

        for (const key of [
            "inspectionMs",
            "classificationMs",
            "addressExtractionMs",
            "urlProcessingMs",
            "totalMs"
        ]) {

            assert.ok(
                Number.isFinite(report.timing[key]) &&
                report.timing[key] >= 0
            );
        }
    });

    test("Immutable pipeline result", () => {

        for (const value of [
            report,
            report.results,
            report.results[0],
            report.timing,
            report.advertisementPositions
        ]) {
            assert.ok(Object.isFrozen(value));
        }
    });

    test("Unknown HTML protection", async () => {

        const result = await parse(
            "<html><body>Unknown page</body></html>"
        );

        assertFailure(result);
        assert.equal(result.stage, "INSPECTION");
    });

    test("Malformed candidate protection", async () => {

        const result = await parse(
            '<div class="uIV6Ge fqvXQb"></div>'
        );

        assertFailure(result);
    });

    test("Missing displayed address protection", async () => {

        const result = await parse(
            createFixture({ displayedUrl: "" })
        );

        assertFailure(result);
        assert.equal(result.stage, "URL_PROCESSING");
    });

    test("Unsafe result URL protection", async () => {

        const result = await parse(
            createFixture({
                href: "javascript:alert(1)"
            })
        );

        assertFailure(result);
    });

    test("Partial result suppression", async () => {

        const result = await parse(
            createFixture() +
            createFixture({ displayedUrl: "" })
        );

        assertFailure(result);
    });

    test("Direct HTML destination support", async () => {

        const result = await parse(
            createFixture({
                href: "https://example.com/service"
            })
        );

        assert.equal(
            result.status,
            "CANDIDATES_EXTRACTED"
        );

        assert.equal(
            result.results[0].siteUrl,
            "https://example.com/service"
        );

        assert.equal(
            result.destinationUrlsExtracted,
            1
        );

        assert.equal(
            result.results[0].destinationUrlVerified,
            false
        );
    });

    test("Direct destination mismatch protection", async () => {

        const result = await parse(
            createFixture({
                href: "https://different.example.com/"
            })
        );

        assertFailure(result);
    });

    test("Mixed synthetic result pipeline", async () => {

        const result = await parse(
            createFixture({ advertisement: true }) +
            createFixture() +
            createFixture({ advertisement: true }) +
            createFixture() +
            createFixture({ advertisement: true })
        );

        assert.equal(
            result.status,
            "CANDIDATES_EXTRACTED"
        );

        assert.equal(result.totalCandidates, 5);

        assert.equal(result.organicCandidates, 2);

        assert.equal(
            result.advertisementCandidates,
            3
        );

        assert.deepEqual(
            result.advertisementPositions,
            {
                TOP: 1,
                MIDDLE: 1,
                BOTTOM: 1,
                UNKNOWN: 0
            }
        );
    });

    test("Advertisement-only pipeline", async () => {

        const result = await parse(
            createFixture({ advertisement: true })
        );

        assert.equal(
            result.status,
            "CANDIDATES_EXTRACTED"
        );

        assert.equal(result.organicCandidates, 0);

        assert.equal(
            result.advertisementPositions.UNKNOWN,
            1
        );
    });

    test("Invalid browser page protection", async () => {

        await assert.rejects(() =>
            parseGoogleHtml(null, html, options)
        );
    });

    test("Invalid HTML input protection", async () => {

        await manager.executeTask(async page => {

            await assert.rejects(() =>
                parseGoogleHtml(page, "", options)
            );
        });
    });

    test("Invalid Google origin protection", async () => {

        await manager.executeTask(async page => {

            await assert.rejects(() =>
                parseGoogleHtml(page, html, {
                    googleOrigin: "https://example.com"
                })
            );
        });
    });

    test("Repeated parsing consistency", async () => {

        const reference = JSON.stringify(report.results);

        for (let index = 0; index < 5; index++) {

            const result = await parse(html);

            assert.equal(
                result.status,
                "CANDIDATES_EXTRACTED"
            );

            assert.equal(
                JSON.stringify(result.results),
                reference
            );

            repeatDurations.push(
                result.timing.totalMs
            );
        }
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

        console.log("\n=== PIPELINE TESTS ===");

        for (const item of tests) {

            await item.operation();

            passed++;

            console.log(`[OK] ${item.name}`);
        }

        console.log("\n=== PIPELINE RESULT SAMPLE ===");

        console.log(JSON.stringify({

            title: report.results[3].title,

            domain: report.results[3].domain,

            displayedUrl: report.results[3].displayedUrl,

            siteUrl: report.results[3].siteUrl,

            googleUrlPresent:
                Boolean(report.results[3].googleUrl),

            type: report.results[3].type,

            candidatePageRank:
                report.results[3].candidatePageRank,

            candidateOrganicPageRank:
                report.results[3].candidateOrganicPageRank,

            candidateAdvertisementPageRank:
                report.results[3].candidateAdvertisementPageRank,

            rankingVerified: report.rankingVerified

        }, null, 4));

        console.log("\n=== SEARCH PIPELINE REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total: tests.length,
                passed,
                failed: tests.length - passed
            },

            totalCandidates: report.totalCandidates,

            organicCandidates: report.organicCandidates,

            advertisementCandidates:
                report.advertisementCandidates,

            advertisementPositions:
                report.advertisementPositions,

            displayedDomainsExtracted:
                report.displayedDomainsExtracted,

            destinationUrlsExtracted:
                report.destinationUrlsExtracted,

            unresolvedDestinationUrls:
                report.unresolvedDestinationUrls,

            timing: report.timing,

            repeatedParsing: {

                iterations: repeatDurations.length,

                durationsMs: repeatDurations,

                averageMs: Math.round(
                    repeatDurations.reduce(
                        (sum, value) => sum + value,
                        0
                    ) / repeatDurations.length
                ),

                minimumMs: Math.min(...repeatDurations),

                maximumMs: Math.max(...repeatDurations),

                identicalResults: true
            },

            rankingVerified: false,

            destinationUrlsVerified: false,

            originalGoogleHtml: true,

            advertisementClicks: 0,

            blockedPageRequests: blockedRequests,

            liveGoogleNavigation: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers

        }, null, 4));

        console.log(
            `\nSEARCH PIPELINE TEST: ${passed}/${tests.length} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== SEARCH PIPELINE ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
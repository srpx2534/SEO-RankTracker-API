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

const { calculatePageRanks } = require(
    "../src/search/search.rank"
);

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

function fixture(types) {

    let organic = 0;
    let advertisement = 0;

    const results = types.map((type, index) => {

        const isAdvertisement =
            type === "ADVERTISEMENT";

        if (isAdvertisement) {
            advertisement++;
        } else {
            organic++;
        }

        return {
            title: `Result ${index + 1}`,
            domain: "example.com",
            siteUrl: null,
            googleUrl: null,
            type,
            isAdvertisement,
            candidatePageRank: index + 1,
            candidateOrganicPageRank:
                isAdvertisement ? null : organic,
            candidateAdvertisementPageRank:
                isAdvertisement ? advertisement : null,
            destinationUrlVerified: false
        };
    });

    return {
        status: "CANDIDATES_EXTRACTED",
        stage: "COMPLETE",
        totalCandidates: results.length,
        organicCandidates: organic,
        advertisementCandidates: advertisement,
        rankingVerified: false,
        results
    };
}

function assertFailure(result, reason) {

    assert.equal(result.status, "PARSE_ERROR");
    assert.equal(result.reason, reason);
    assert.equal(result.totalCandidates, null);
    assert.equal(result.organicCandidates, null);
    assert.equal(result.advertisementCandidates, null);
    assert.equal(result.results.length, 0);
    assert.equal(result.rankingVerified, false);
}

async function run() {

    let manager;
    let browser;
    let baselinePages;
    let html;
    let parsed;
    let report;

    const O = "ORGANIC";
    const A = "ADVERTISEMENT";

    const mixed = fixture([A, O, O, A, O, A]);

    const result = calculatePageRanks(1, mixed);

    const fixturePath = path.join(
        __dirname,
        "fixtures",
        "google",
        "google_search_response(1).html"
    );

    test("Single organic result", () => {

        const value = calculatePageRanks(1, fixture([O]));

        assert.equal(
            value.status,
            "CANDIDATE_RANKS_CALCULATED"
        );

        assert.equal(value.results[0].candidatePageRank, 1);
        assert.equal(value.results[0].candidateOrganicPageRank, 1);
    });

    test("Single advertisement result", () => {

        const value = calculatePageRanks(1, fixture([A]));

        assert.equal(
            value.results[0].candidateAdvertisementPageRank,
            1
        );

        assert.equal(
            value.results[0].candidateOrganicPageRank,
            null
        );
    });

    test("Mixed result totals", () => {
        assert.equal(result.totalCandidates, 6);
        assert.equal(result.organicCandidates, 3);
        assert.equal(result.advertisementCandidates, 3);
    });

    test("Combined page ranks", () => {

        assert.deepEqual(
            result.results.map(item => item.candidatePageRank),
            [1, 2, 3, 4, 5, 6]
        );
    });

    test("Organic page ranks", () => {

        assert.deepEqual(
            result.results.map(
                item => item.candidateOrganicPageRank
            ),
            [null, 1, 2, null, 3, null]
        );
    });

    test("Advertisement page ranks", () => {

        assert.deepEqual(
            result.results.map(
                item => item.candidateAdvertisementPageRank
            ),
            [1, null, null, 2, null, 3]
        );
    });

    test("Page number assignment", () => {

        assert.ok(
            result.results.every(item => item.page === 1)
        );
    });

    test("Second page local rank reset", () => {

        const value = calculatePageRanks(2, mixed);

        assert.equal(value.page, 2);
        assert.equal(value.results[0].candidatePageRank, 1);

        assert.ok(
            value.results.every(item => item.page === 2)
        );
    });

    test("Maximum page number support", () => {
        assert.equal(
            calculatePageRanks(100, mixed).page,
            100
        );
    });

    test("Invalid page number protection", () => {

        for (const page of [
            0, -1, 101, 1.5, "1", null, NaN, Infinity
        ]) {
            assert.throws(() =>
                calculatePageRanks(page, mixed)
            );
        }
    });

    test("Invalid input protection", () => {

        for (const input of [null, [], "invalid"]) {
            assert.throws(() =>
                calculatePageRanks(1, input)
            );
        }
    });

    test("Unverified pipeline protection", () => {

        assertFailure(
            calculatePageRanks(1, {
                ...mixed,
                status: "PARSE_ERROR"
            }),
            "UNVERIFIED_INPUT"
        );
    });

    test("Incomplete pipeline protection", () => {

        assertFailure(
            calculatePageRanks(1, {
                ...mixed,
                stage: "INSPECTION"
            }),
            "UNVERIFIED_INPUT"
        );
    });

    test("Empty candidate protection", () => {

        assertFailure(
            calculatePageRanks(1, fixture([])),
            "INVALID_RESULT_COUNT"
        );
    });

    test("Candidate count mismatch protection", () => {

        assertFailure(
            calculatePageRanks(1, {
                ...mixed,
                totalCandidates: 10
            }),
            "INVALID_RESULT_COUNT"
        );
    });

    test("Organic count mismatch protection", () => {

        assertFailure(
            calculatePageRanks(1, {
                ...mixed,
                organicCandidates: 4
            }),
            "COUNT_CONFLICT"
        );
    });

    test("Advertisement count mismatch protection", () => {

        assertFailure(
            calculatePageRanks(1, {
                ...mixed,
                advertisementCandidates: 4
            }),
            "COUNT_CONFLICT"
        );
    });

    test("Invalid candidate protection", () => {

        const value = fixture([O, A]);

        value.results[1] = null;

        assertFailure(
            calculatePageRanks(1, value),
            "INVALID_CANDIDATE"
        );
    });

    test("Missing domain protection", () => {

        const value = fixture([O]);

        value.results[0].domain = null;

        assertFailure(
            calculatePageRanks(1, value),
            "INVALID_CANDIDATE"
        );
    });

    test("Missing title protection", () => {

        const value = fixture([O]);

        value.results[0].title = "";

        assertFailure(
            calculatePageRanks(1, value),
            "INVALID_CANDIDATE"
        );
    });

    test("Unknown result type protection", () => {

        const value = fixture([O]);

        value.results[0].type = "UNKNOWN";

        assertFailure(
            calculatePageRanks(1, value),
            "UNKNOWN_RESULT_TYPE"
        );
    });

    test("Result type conflict protection", () => {

        const value = fixture([O]);

        value.results[0].isAdvertisement = true;

        assertFailure(
            calculatePageRanks(1, value),
            "TYPE_CONFLICT"
        );
    });

    test("Combined rank conflict protection", () => {

        const value = fixture([O, A]);

        value.results[1].candidatePageRank = 1;

        assertFailure(
            calculatePageRanks(1, value),
            "RANK_CONFLICT"
        );
    });

    test("Organic rank conflict protection", () => {

        const value = fixture([O, O]);

        value.results[1].candidateOrganicPageRank = 5;

        assertFailure(
            calculatePageRanks(1, value),
            "RANK_CONFLICT"
        );
    });

    test("Advertisement rank conflict protection", () => {

        const value = fixture([A, A]);

        value.results[1].candidateAdvertisementPageRank = 5;

        assertFailure(
            calculatePageRanks(1, value),
            "RANK_CONFLICT"
        );
    });

    test("Variable organic result count support", () => {

        for (const count of [1, 7, 10, 13, 20]) {

            const value = calculatePageRanks(
                1,
                fixture(Array(count).fill(O))
            );

            assert.equal(value.organicCandidates, count);

            assert.equal(
                value.results[count - 1].candidateOrganicPageRank,
                count
            );
        }
    });

    test("Repeated domain preservation", () => {

        assert.equal(result.results.length, 6);

        assert.ok(
            result.results.every(
                item => item.domain === "example.com"
            )
        );
    });

    test("Unresolved destination preservation", () => {

        assert.ok(
            result.results.every(
                item => item.siteUrl === null
            )
        );
    });

    test("Unverified ranking preservation", () => {

        assert.equal(result.rankingVerified, false);

        assert.ok(
            result.results.every(
                item => item.rankingVerified === false
            )
        );
    });

    test("Original input preservation", () => {

        const before = JSON.stringify(mixed);

        calculatePageRanks(2, mixed);

        assert.equal(JSON.stringify(mixed), before);
    });

    test("Immutable rank result", () => {

        assert.ok(Object.isFrozen(result));
        assert.ok(Object.isFrozen(result.results));
        assert.ok(Object.isFrozen(result.results[0]));
    });

    test("Rank duration measurement", () => {
        assert.ok(result.durationMs >= 0);
    });

    test("Original Google HTML integrity", () => {

        const bytes = fs.readFileSync(fixturePath);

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

    test("Original Google HTML pipeline", async () => {

        parsed = await manager.executeTask(async page => {

            await page.setRequestInterception(true);

            page.on("request", request => {
                request.abort().catch(() => {});
            });

            return parseGoogleHtml(page, html, {
                googleOrigin: "https://www.google.com"
            });
        });

        assert.equal(
            parsed.status,
            "CANDIDATES_EXTRACTED"
        );
    });

    test("Real HTML page rank calculation", () => {

        report = calculatePageRanks(1, parsed);

        assert.equal(
            report.status,
            "CANDIDATE_RANKS_CALCULATED"
        );

        assert.equal(report.totalCandidates, 15);
        assert.equal(report.organicCandidates, 10);
        assert.equal(report.advertisementCandidates, 5);
    });

    test("Real HTML combined page ranks", () => {

        assert.deepEqual(
            report.results.map(
                item => item.candidatePageRank
            ),
            Array.from({ length: 15 }, (_, i) => i + 1)
        );
    });

    test("Real HTML organic page ranks", () => {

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

    test("Real HTML advertisement page ranks", () => {

        assert.deepEqual(
            report.results
                .filter(item => item.isAdvertisement)
                .map(
                    item => item.candidateAdvertisementPageRank
                ),
            [1, 2, 3, 4, 5]
        );
    });

    test("Real HTML advertisement positions", () => {

        assert.deepEqual(
            report.results
                .filter(item => item.isAdvertisement)
                .map(item => item.advertisementPosition),
            ["TOP", "TOP", "TOP", "BOTTOM", "BOTTOM"]
        );
    });

    test("Real HTML domain order preservation", () => {

        assert.deepEqual(
            report.results.map(item => item.domain),
            parsed.results.map(item => item.domain)
        );
    });

    test("Real HTML unresolved URL protection", () => {

        assert.ok(
            report.results.every(item =>
                item.siteUrl === null &&
                item.destinationUrlVerified === false
            )
        );

        assert.equal(report.rankingVerified, false);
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

        console.log("\n=== PAGE RANK TESTS ===");

        for (const item of tests) {

            await item.operation();

            passed++;

            console.log(`[OK] ${item.name}`);
        }

        console.log("\n=== PAGE RANK RESULTS ===");

        console.table(
            report.results.map(item => ({
                page: item.page,
                combined: item.candidatePageRank,
                organic: item.candidateOrganicPageRank,
                advertisement:
                    item.candidateAdvertisementPageRank,
                type: item.type,
                domain: item.domain,
                position: item.advertisementPosition
            }))
        );

        console.log("\n=== PAGE RANK REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total: tests.length,
                passed,
                failed: tests.length - passed
            },

            page: report.page,

            totalCandidates: report.totalCandidates,

            organicCandidates: report.organicCandidates,

            advertisementCandidates:
                report.advertisementCandidates,

            rankCalculationMs: report.durationMs,

            pipelineDurationMs: parsed.timing.totalMs,

            variableResultCountSupport: true,

            independentOrganicRanking: true,

            independentAdvertisementRanking: true,

            combinedRanking: true,

            rankingVerified: false,

            destinationUrlsVerified: false,

            originalGoogleHtml: true,

            multiPageRankingVerified: false,

            liveGoogleNavigation: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers

        }, null, 4));

        console.log(
            `\nPAGE RANK TEST: ${passed}/${tests.length} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== PAGE RANK ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
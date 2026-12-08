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

const {
    classifyCandidates,
    classifyGoogleInspection
} = require("../src/search/search.classifier");

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const organic = {
    type: "ORGANIC",
    title: "Organic result",
    organicMarker: true,
    advertisementMarker: false
};

const advertisement = {
    type: "ADVERTISEMENT",
    title: "Advertisement result",
    organicMarker: false,
    advertisementMarker: true
};

const classify = (items, options = {}) =>
    classifyCandidates(items, {
        structureRecognized: true,
        ...options
    });

function assertParseError(result) {
    assert.equal(result.status, "PARSE_ERROR");
    assert.equal(result.totalCandidates, null);
    assert.equal(result.organicCandidates, null);
    assert.equal(result.advertisementCandidates, null);
    assert.equal(result.advertisementPositions, null);
    assert.equal(result.results.length, 0);
    assert.equal(result.rankingVerified, false);
}

async function run() {

    let manager;
    let browser;
    let baselinePages;
    let html;
    let inspection;
    let report;
    let blockedRequests = 0;

    const fixture = path.join(
        __dirname,
        "fixtures",
        "google",
        "google_search_response(1).html"
    );

    const mixed = classify([
        advertisement,
        advertisement,
        organic,
        advertisement,
        organic,
        advertisement
    ]);

    test("Mixed candidate classification", () => {
        assert.equal(mixed.status, "CLASSIFIED");
        assert.equal(mixed.totalCandidates, 6);
        assert.equal(mixed.organicCandidates, 2);
        assert.equal(mixed.advertisementCandidates, 4);
    });

    test("Top advertisement positions", () => {
        assert.equal(
            mixed.results[0].advertisementPosition,
            "TOP"
        );

        assert.equal(
            mixed.results[1].advertisementPosition,
            "TOP"
        );
    });

    test("Middle advertisement position", () => {
        assert.equal(
            mixed.results[3].advertisementPosition,
            "MIDDLE"
        );
    });

    test("Bottom advertisement position", () => {
        assert.equal(
            mixed.results[5].advertisementPosition,
            "BOTTOM"
        );
    });

    test("Organic advertisement position is null", () => {
        assert.ok(
            mixed.results
                .filter(item => !item.isAdvertisement)
                .every(item =>
                    item.advertisementPosition === null
                )
        );
    });

    test("Advertisement position totals", () => {
        assert.deepEqual(
            mixed.advertisementPositions,
            {
                TOP: 2,
                MIDDLE: 1,
                BOTTOM: 1,
                UNKNOWN: 0
            }
        );
    });

    test("Combined candidate ordering", () => {
        assert.deepEqual(
            mixed.results.map(
                item => item.candidatePageRank
            ),
            [1, 2, 3, 4, 5, 6]
        );
    });

    test("Organic candidate ordering", () => {
        assert.deepEqual(
            mixed.results.map(
                item => item.candidateOrganicPageRank
            ),
            [null, null, 1, null, 2, null]
        );
    });

    test("Advertisement candidate ordering", () => {
        assert.deepEqual(
            mixed.results.map(
                item => item.candidateAdvertisementPageRank
            ),
            [1, 2, null, 3, null, 4]
        );
    });

    test("Advertisement-only page", () => {

        const result = classify([
            advertisement,
            advertisement
        ]);

        assert.equal(result.status, "CLASSIFIED");
        assert.equal(result.organicCandidates, 0);
        assert.equal(result.advertisementCandidates, 2);

        assert.equal(
            result.advertisementPositions.UNKNOWN,
            2
        );

        assert.ok(
            result.results.every(item =>
                item.advertisementPosition === null
            )
        );
    });

    test("Organic-only page", () => {

        const result = classify([organic, organic]);

        assert.equal(result.status, "CLASSIFIED");
        assert.equal(result.organicCandidates, 2);
        assert.equal(result.advertisementCandidates, 0);
    });

    test("Known special module exclusion", () => {

        const types = [
            "SHOPPING",
            "MAP",
            "VIDEO_MODULE",
            "IMAGE_MODULE",
            "RELATED_SEARCH",
            "SPECIAL_MODULE"
        ];

        const result = classify([
            advertisement,
            ...types.map(type => ({ type })),
            organic
        ]);

        assert.equal(result.totalCandidates, 2);
        assert.equal(result.diagnostics.excludedResults, 6);
        assert.equal(result.results[1].candidateOrder, 8);
        assert.equal(result.results[1].candidatePageRank, 2);
    });

    test("Unknown classification protection", () => {
        assertParseError(classify([
            organic,
            { type: "UNKNOWN" }
        ]));
    });

    test("Invalid candidate protection", () => {
        assertParseError(classify([organic, null]));
    });

    test("Conflicting marker protection", () => {
        assertParseError(classify([{
            ...organic,
            advertisementMarker: true
        }]));
    });

    test("Incorrect advertisement marker protection", () => {
        assertParseError(classify([{
            ...advertisement,
            organicMarker: true,
            advertisementMarker: false
        }]));
    });

    test("Nested candidate protection", () => {
        assertParseError(classify([{
            ...organic,
            nestedResult: true
        }]));
    });

    test("Missing title protection", () => {
        assertParseError(classify([{
            ...advertisement,
            title: ""
        }]));
    });

    test("Unrecognized structure protection", () => {
        assertParseError(classify([organic], {
            structureRecognized: false
        }));
    });

    test("Unverified empty page protection", () => {
        assertParseError(classify([]));
    });

    test("Verified empty page support", () => {

        const result = classify([], {
            emptyVerified: true
        });

        assert.equal(result.status, "CLASSIFIED");
        assert.equal(result.totalCandidates, 0);
    });

    test("Input order preservation", () => {

        const result = classify([
            { ...organic, title: "First" },
            { ...advertisement, title: "Second" },
            { ...organic, title: "Third" }
        ]);

        assert.deepEqual(
            result.results.map(item => item.title),
            ["First", "Second", "Third"]
        );
    });

    test("Original candidate preservation", () => {

        const input = {
            ...advertisement,
            rawGoogleHref: "/goto?url=fixture"
        };

        const before = JSON.stringify(input);
        const result = classify([input]);

        assert.equal(JSON.stringify(input), before);

        assert.equal(
            result.results[0].rawGoogleHref,
            input.rawGoogleHref
        );
    });

    test("Immutable classification result", () => {

        for (const item of [
            mixed,
            mixed.results,
            mixed.results[0],
            mixed.diagnostics,
            mixed.advertisementPositions
        ]) {
            assert.ok(Object.isFrozen(item));
        }
    });

    test("Unverified destination protection", () => {
        assert.equal(mixed.rankingVerified, false);
        assert.equal(mixed.destinationUrlsVerified, false);
    });

    test("Invalid collection protection", () => {
        assert.throws(() => classifyCandidates(null));
        assert.throws(() => classifyCandidates({}));
    });

    test("Invalid inspection protection", () => {
        assert.throws(() => classifyGoogleInspection(null));
    });

    test("Failed inspection propagation", () => {
        assertParseError(classifyGoogleInspection({
            status: "PARSE_ERROR",
            candidates: [organic],
            candidateCount: 1,
            invalidCandidates: 0
        }));
    });

    test("Inspection count mismatch protection", () => {
        assertParseError(classifyGoogleInspection({
            status: "STRUCTURE_RECOGNIZED",
            candidates: [organic],
            candidateCount: 2,
            invalidCandidates: 0
        }));
    });

    test("Classification duration measurement", () => {
        assert.ok(mixed.durationMs >= 0);
    });

    test("Original Google HTML integrity", () => {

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

        inspection = await manager.executeTask(async page => {

            await page.setRequestInterception(true);

            page.on("request", request => {
                blockedRequests++;
                request.abort().catch(() => {});
            });

            return inspectGoogleHtml(page, html);
        });

        assert.equal(
            inspection.status,
            "STRUCTURE_RECOGNIZED"
        );
    });

    test("Real Google candidate classification", () => {

        report = classifyGoogleInspection(inspection);

        assert.equal(report.status, "CLASSIFIED");
        assert.equal(report.totalCandidates, 15);
        assert.equal(report.organicCandidates, 10);
        assert.equal(report.advertisementCandidates, 5);
    });

    test("Real Google top advertisements", () => {

        assert.equal(
            report.advertisementPositions.TOP,
            3
        );

        assert.ok(
            report.results.slice(0, 3).every(item =>
                item.advertisementPosition === "TOP"
            )
        );
    });

    test("Real Google middle advertisements", () => {
        assert.equal(
            report.advertisementPositions.MIDDLE,
            0
        );
    });

    test("Real Google bottom advertisements", () => {

        assert.equal(
            report.advertisementPositions.BOTTOM,
            2
        );

        assert.ok(
            report.results.slice(-2).every(item =>
                item.advertisementPosition === "BOTTOM"
            )
        );
    });

    test("Real Google combined candidate ordering", () => {

        assert.deepEqual(
            report.results.map(
                item => item.candidatePageRank
            ),
            Array.from({ length: 15 }, (_, i) => i + 1)
        );
    });

    test("Real Google organic candidate ordering", () => {

        assert.deepEqual(
            report.results
                .filter(item => !item.isAdvertisement)
                .map(item => item.candidateOrganicPageRank),

            Array.from({ length: 10 }, (_, i) => i + 1)
        );
    });

    test("Real Google advertisement candidate ordering", () => {

        assert.deepEqual(
            report.results
                .filter(item => item.isAdvertisement)
                .map(item => item.candidateAdvertisementPageRank),

            [1, 2, 3, 4, 5]
        );
    });

    test("Real Google original title preservation", () => {

        assert.deepEqual(
            report.results.map(item => item.title),
            inspection.candidates.map(item => item.title)
        );
    });

    test("Real Google original link preservation", () => {

        assert.deepEqual(
            report.results.map(item => item.rawGoogleHref),
            inspection.candidates.map(item => item.rawGoogleHref)
        );
    });

    test("Real Google invalid candidate count", () => {
        assert.equal(report.diagnostics.invalidResults, 0);
        assert.equal(report.diagnostics.unknownResults, 0);
    });

    test("Real Google unverified ranking protection", () => {
        assert.equal(report.rankingVerified, false);
        assert.equal(report.destinationUrlsVerified, false);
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

        console.log("\n=== CLASSIFIER TESTS ===");

        for (const item of tests) {

            await item.operation();
            passed++;

            console.log(`[OK] ${item.name}`);
        }

        console.log("\n=== CLASSIFIED GOOGLE RESULTS ===");

        console.table(
            report.results.map(item => ({
                combined: item.candidatePageRank,
                organic: item.candidateOrganicPageRank,
                advertisement:
                    item.candidateAdvertisementPageRank,
                type: item.type,
                position: item.advertisementPosition,
                title: item.title
            }))
        );

        console.log("\n=== SEARCH CLASSIFIER REPORT ===");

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

            diagnostics: report.diagnostics,

            inspectionDurationMs: inspection.durationMs,

            classificationDurationMs: report.durationMs,

            originalGoogleHtml: true,

            specialModuleDetectionVerified: false,

            rankingVerified: false,

            destinationUrlsVerified: false,

            blockedPageRequests: blockedRequests,

            liveGoogleNavigation: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers

        }, null, 4));

        console.log(
            `\nSEARCH CLASSIFIER TEST: ${passed}/${tests.length} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== SEARCH CLASSIFIER ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
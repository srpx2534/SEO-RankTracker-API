"use strict";

const assert = require("node:assert/strict");

const {
    performance
} = require("node:perf_hooks");

const {
    calculatePageRanks
} = require("../src/search/search.rank");

const {
    calculateGlobalRanks
} = require("../src/search/search.global.rank");

const O = "ORGANIC";
const A = "ADVERTISEMENT";

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

function fixture(page, types) {

    let organic = 0;
    let advertisement = 0;

    const results = types.map((type, index) => {

        const isAdvertisement = type === A;

        if (isAdvertisement) {
            advertisement++;
        } else {
            organic++;
        }

        return {

            title: `Page ${page} Result ${index + 1}`,

            domain: "example.com",

            displayedUrl: "https://example.com",

            siteUrl: null,

            googleUrl: null,

            type,

            isAdvertisement,

            advertisementPosition:
                isAdvertisement ? "TOP" : null,

            candidatePageRank: index + 1,

            candidateOrganicPageRank:
                isAdvertisement ? null : organic,

            candidateAdvertisementPageRank:
                isAdvertisement ? advertisement : null,

            domainVerified: false,

            destinationUrlVerified: false
        };
    });

    return calculatePageRanks(page, {

        status: "CANDIDATES_EXTRACTED",

        stage: "COMPLETE",

        totalCandidates: results.length,

        organicCandidates: organic,

        advertisementCandidates: advertisement,

        rankingVerified: false,

        results
    });
}

function assertFailure(result, reason, page = null) {

    assert.equal(result.status, "PARSE_ERROR");

    assert.equal(result.reason, reason);

    assert.equal(result.failedPage, page);

    assert.equal(result.pagesScanned, null);

    assert.equal(result.totalCandidates, null);

    assert.equal(result.organicCandidates, null);

    assert.equal(result.advertisementCandidates, null);

    assert.equal(result.results.length, 0);

    assert.equal(result.pages.length, 0);

    assert.equal(result.rankingVerified, false);
}

function sequence(count, start = 1) {

    return Array.from(
        { length: count },
        (_, index) => start + index
    );
}

function clone(value) {
    return structuredClone(value);
}

const pages = [

    fixture(1, [
        A, A, A,
        ...Array(10).fill(O),
        A, A
    ]),

    fixture(2, [
        A,
        ...Array(8).fill(O),
        A, A
    ]),

    fixture(3, [
        A, A,
        ...Array(12).fill(O),
        A, A
    ])
];

const report = calculateGlobalRanks(pages);

test("Single organic result", () => {

    const result = calculateGlobalRanks([
        fixture(1, [O])
    ]);

    assert.equal(
        result.status,
        "GLOBAL_CANDIDATE_RANKS_CALCULATED"
    );

    assert.equal(
        result.results[0].candidateGlobalRank,
        1
    );

    assert.equal(
        result.results[0].candidateOrganicRank,
        1
    );
});

test("Single advertisement result", () => {

    const result = calculateGlobalRanks([
        fixture(1, [A])
    ]);

    assert.equal(
        result.results[0].candidateAdvertisementRank,
        1
    );

    assert.equal(
        result.results[0].candidateOrganicRank,
        null
    );
});

test("Three page calculation", () => {

    assert.equal(
        report.status,
        "GLOBAL_CANDIDATE_RANKS_CALCULATED"
    );

    assert.equal(report.pagesScanned, 3);
});

test("Global combined result count", () => {
    assert.equal(report.totalCandidates, 42);
});

test("Global organic result count", () => {
    assert.equal(report.organicCandidates, 30);
});

test("Global advertisement result count", () => {
    assert.equal(report.advertisementCandidates, 12);
});

test("Global combined rank continuity", () => {

    assert.deepEqual(
        report.results.map(
            item => item.candidateGlobalRank
        ),
        sequence(42)
    );
});

test("Global organic rank continuity", () => {

    assert.deepEqual(
        report.results
            .filter(item => !item.isAdvertisement)
            .map(item => item.candidateOrganicRank),

        sequence(30)
    );
});

test("Global advertisement rank continuity", () => {

    assert.deepEqual(
        report.results
            .filter(item => item.isAdvertisement)
            .map(item => item.candidateAdvertisementRank),

        sequence(12)
    );
});

test("Organic advertisement rank isolation", () => {

    assert.ok(
        report.results
            .filter(item => !item.isAdvertisement)
            .every(item =>
                item.candidateAdvertisementRank === null
            )
    );
});

test("Advertisement organic rank isolation", () => {

    assert.ok(
        report.results
            .filter(item => item.isAdvertisement)
            .every(item =>
                item.candidateOrganicRank === null
            )
    );
});

test("Second page combined offset", () => {
    assert.equal(report.pages[1].combinedOffset, 15);
});

test("Second page organic offset", () => {
    assert.equal(report.pages[1].organicOffset, 10);
});

test("Second page advertisement offset", () => {
    assert.equal(report.pages[1].advertisementOffset, 5);
});

test("Third page variable combined offset", () => {
    assert.equal(report.pages[2].combinedOffset, 26);
});

test("Third page variable organic offset", () => {
    assert.equal(report.pages[2].organicOffset, 18);
});

test("Third page variable advertisement offset", () => {
    assert.equal(report.pages[2].advertisementOffset, 8);
});

test("Page local rank preservation", () => {

    for (const page of report.pages) {

        assert.deepEqual(
            page.results.map(
                item => item.candidatePageRank
            ),
            sequence(page.totalCandidates)
        );
    }
});

test("Original page number preservation", () => {

    for (const page of report.pages) {

        assert.ok(
            page.results.every(
                item => item.page === page.page
            )
        );
    }
});

test("Original title preservation", () => {

    assert.deepEqual(
        report.results.map(item => item.title),

        pages.flatMap(
            page => page.results.map(item => item.title)
        )
    );
});

test("Repeated domain preservation", () => {

    assert.equal(report.results.length, 42);

    assert.ok(
        report.results.every(
            item => item.domain === "example.com"
        )
    );
});

test("Unresolved destination preservation", () => {

    assert.ok(
        report.results.every(
            item => item.siteUrl === null
        )
    );
});

test("Unverified ranking preservation", () => {

    assert.equal(report.rankingVerified, false);

    assert.equal(
        report.destinationUrlsVerified,
        false
    );

    assert.equal(report.pageSequenceVerified, false);

    assert.ok(
        report.results.every(
            item => item.rankingVerified === false
        )
    );
});

test("Combined page range calculation", () => {

    assert.deepEqual(
        report.pages.map(page => [
            page.firstCandidateGlobalRank,
            page.lastCandidateGlobalRank
        ]),
        [
            [1, 15],
            [16, 26],
            [27, 42]
        ]
    );
});

test("Organic page range calculation", () => {

    assert.deepEqual(
        report.pages.map(page => [
            page.firstCandidateOrganicRank,
            page.lastCandidateOrganicRank
        ]),
        [
            [1, 10],
            [11, 18],
            [19, 30]
        ]
    );
});

test("Advertisement page range calculation", () => {

    assert.deepEqual(
        report.pages.map(page => [
            page.firstCandidateAdvertisementRank,
            page.lastCandidateAdvertisementRank
        ]),
        [
            [1, 5],
            [6, 8],
            [9, 12]
        ]
    );
});

test("Organic-only page support", () => {

    const result = calculateGlobalRanks([
        fixture(1, [O, O, O])
    ]);

    assert.equal(result.advertisementCandidates, 0);

    assert.equal(
        result.pages[0].firstCandidateAdvertisementRank,
        null
    );

    assert.equal(
        result.pages[0].lastCandidateAdvertisementRank,
        null
    );
});

test("Advertisement-only page support", () => {

    const result = calculateGlobalRanks([
        fixture(1, [A, A])
    ]);

    assert.equal(result.organicCandidates, 0);

    assert.equal(
        result.pages[0].firstCandidateOrganicRank,
        null
    );

    assert.equal(
        result.pages[0].lastCandidateOrganicRank,
        null
    );
});

test("Advertisement-only intermediate page", () => {

    const result = calculateGlobalRanks([

        fixture(1, [O, O]),

        fixture(2, [A, A, A]),

        fixture(3, [O, O])
    ]);

    assert.deepEqual(
        result.results
            .filter(item => !item.isAdvertisement)
            .map(item => item.candidateOrganicRank),
        [1, 2, 3, 4]
    );
});

test("Organic-only intermediate page", () => {

    const result = calculateGlobalRanks([

        fixture(1, [A, A]),

        fixture(2, [O, O, O]),

        fixture(3, [A, A])
    ]);

    assert.deepEqual(
        result.results
            .filter(item => item.isAdvertisement)
            .map(item => item.candidateAdvertisementRank),
        [1, 2, 3, 4]
    );
});

test("Invalid page collection protection", () => {

    for (const value of [
        null, {}, "invalid", 1
    ]) {

        assert.throws(() =>
            calculateGlobalRanks(value)
        );
    }
});

test("Empty page collection protection", () => {

    assertFailure(
        calculateGlobalRanks([]),
        "EMPTY_PAGE_COLLECTION"
    );
});

test("Invalid page object protection", () => {

    assertFailure(
        calculateGlobalRanks([null]),
        "INVALID_PAGE",
        1
    );
});

test("Missing first page protection", () => {

    assertFailure(
        calculateGlobalRanks([pages[1]]),
        "PAGE_SEQUENCE_CONFLICT",
        1
    );
});

test("Missing intermediate page protection", () => {

    assertFailure(
        calculateGlobalRanks([
            pages[0],
            pages[2]
        ]),
        "PAGE_SEQUENCE_CONFLICT",
        2
    );
});

test("Repeated page number protection", () => {

    assertFailure(
        calculateGlobalRanks([
            pages[0],
            pages[0]
        ]),
        "PAGE_SEQUENCE_CONFLICT",
        2
    );
});

test("Reversed page order protection", () => {

    assertFailure(
        calculateGlobalRanks([
            pages[2],
            pages[1],
            pages[0]
        ]),
        "PAGE_SEQUENCE_CONFLICT",
        1
    );
});

test("Failed page status protection", () => {

    const input = clone(pages);

    input[1].status = "PARSE_ERROR";

    assertFailure(
        calculateGlobalRanks(input),
        "INVALID_PAGE_STATUS",
        2
    );
});

test("Result page mismatch protection", () => {

    const input = clone(pages);

    input[1].results[0].page = 1;

    assertFailure(
        calculateGlobalRanks(input),
        "RESULT_PAGE_CONFLICT",
        2
    );
});

test("Combined count mismatch protection", () => {

    const input = clone(pages);

    input[1].totalCandidates++;

    assertFailure(
        calculateGlobalRanks(input),
        "INVALID_RESULT_COUNT",
        2
    );
});

test("Organic count mismatch protection", () => {

    const input = clone(pages);

    input[1].organicCandidates++;

    assertFailure(
        calculateGlobalRanks(input),
        "COUNT_CONFLICT",
        2
    );
});

test("Advertisement count mismatch protection", () => {

    const input = clone(pages);

    input[1].advertisementCandidates++;

    assertFailure(
        calculateGlobalRanks(input),
        "COUNT_CONFLICT",
        2
    );
});

test("Local combined rank conflict protection", () => {

    const input = clone(pages);

    input[1].results[0].candidatePageRank = 10;

    assertFailure(
        calculateGlobalRanks(input),
        "RANK_CONFLICT",
        2
    );
});

test("Local organic rank conflict protection", () => {

    const input = clone(pages);

    input[1].results[1].candidateOrganicPageRank = 10;

    assertFailure(
        calculateGlobalRanks(input),
        "RANK_CONFLICT",
        2
    );
});

test("Local advertisement rank conflict protection", () => {

    const input = clone(pages);

    input[1].results[0].candidateAdvertisementPageRank = 10;

    assertFailure(
        calculateGlobalRanks(input),
        "RANK_CONFLICT",
        2
    );
});

test("Unknown result type protection", () => {

    const input = clone(pages);

    input[1].results[0].type = "UNKNOWN";

    assertFailure(
        calculateGlobalRanks(input),
        "UNKNOWN_RESULT_TYPE",
        2
    );
});

test("Partial global rank suppression", () => {

    const input = clone(pages);

    input[2].organicCandidates++;

    const result = calculateGlobalRanks(input);

    assertFailure(
        result,
        "COUNT_CONFLICT",
        3
    );

    assert.equal(result.results.length, 0);
});

test("Empty intermediate page protection", () => {

    const input = clone(pages);

    input[1].results = [];
    input[1].totalCandidates = 0;
    input[1].organicCandidates = 0;
    input[1].advertisementCandidates = 0;

    assertFailure(
        calculateGlobalRanks(input),
        "INVALID_RESULT_COUNT",
        2
    );
});

test("Original input preservation", () => {

    const before = JSON.stringify(pages);

    calculateGlobalRanks(pages);

    assert.equal(
        JSON.stringify(pages),
        before
    );
});

test("Immutable global result", () => {

    for (const value of [
        report,
        report.pages,
        report.pages[0],
        report.pages[0].results,
        report.results,
        report.results[0]
    ]) {
        assert.ok(Object.isFrozen(value));
    }
});

test("Deterministic global ranking", () => {

    const reference = JSON.stringify(report.results);

    for (let index = 0; index < 10; index++) {

        const result = calculateGlobalRanks(pages);

        assert.equal(
            JSON.stringify(result.results),
            reference
        );
    }
});

test("Maximum page limit protection", () => {

    assert.throws(() =>
        calculateGlobalRanks(
            Array(101).fill(pages[0])
        )
    );
});

test("Maximum supported page count", () => {

    const input = Array.from(
        { length: 100 },
        (_, index) => fixture(index + 1, [O])
    );

    const result = calculateGlobalRanks(input);

    assert.equal(result.pagesScanned, 100);

    assert.equal(result.organicCandidates, 100);

    assert.equal(
        result.results[99].candidateOrganicRank,
        100
    );
});

test("Duration measurement", () => {

    assert.ok(
        Number.isFinite(report.durationMs) &&
        report.durationMs >= 0
    );
});

let capacityReport;

test("Large synthetic result calculation", () => {

    const input = Array.from(
        { length: 100 },
        (_, index) => fixture(index + 1, [

            A, A, A,

            ...Array(10).fill(O),

            A, A
        ])
    );

    const started = performance.now();

    const result = calculateGlobalRanks(input);

    const elapsedMs = Number(
        (performance.now() - started).toFixed(3)
    );

    assert.equal(result.pagesScanned, 100);

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.organicCandidates, 1000);

    assert.equal(result.advertisementCandidates, 500);

    assert.equal(
        result.results[1499].candidateGlobalRank,
        1500
    );

    assert.equal(
        result.results[1499].candidateAdvertisementRank,
        500
    );

    capacityReport = {

        pages: result.pagesScanned,

        totalCandidates: result.totalCandidates,

        organicCandidates: result.organicCandidates,

        advertisementCandidates:
            result.advertisementCandidates,

        calculationMs: elapsedMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== GLOBAL RANK TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== GLOBAL PAGE SUMMARY ===");

    console.table(
        report.pages.map(page => ({

            page: page.page,

            total: page.totalCandidates,

            organic: page.organicCandidates,

            advertisements:
                page.advertisementCandidates,

            combinedRange:
                `${page.firstCandidateGlobalRank}-${page.lastCandidateGlobalRank}`,

            organicRange:
                `${page.firstCandidateOrganicRank}-${page.lastCandidateOrganicRank}`,

            advertisementRange:
                `${page.firstCandidateAdvertisementRank}-${page.lastCandidateAdvertisementRank}`
        }))
    );

    console.log("\n=== GLOBAL RANK RESULTS ===");

    console.table(
        report.results.map(item => ({

            page: item.page,

            localCombined:
                item.candidatePageRank,

            localOrganic:
                item.candidateOrganicPageRank,

            localAdvertisement:
                item.candidateAdvertisementPageRank,

            globalCombined:
                item.candidateGlobalRank,

            globalOrganic:
                item.candidateOrganicRank,

            globalAdvertisement:
                item.candidateAdvertisementRank,

            type: item.type
        }))
    );

    console.log("\n=== GLOBAL RANK REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {
            total: tests.length,
            passed,
            failed: tests.length - passed
        },

        pagesScanned: report.pagesScanned,

        totalCandidates: report.totalCandidates,

        organicCandidates: report.organicCandidates,

        advertisementCandidates:
            report.advertisementCandidates,

        durationMs: report.durationMs,

        variablePageSizeSupport: true,

        combinedGlobalRanking: true,

        organicGlobalRanking: true,

        advertisementGlobalRanking: true,

        pageNumberSequenceChecked: true,

        partialRankingProtection: true,

        capacityTest: capacityReport,

        rankingVerified: false,

        pageSequenceVerified: false,

        destinationUrlsVerified: false,

        duplicatePageContentVerified: false,

        syntheticPages: true,

        browserLaunches: 0,

        googleRequests: 0

    }, null, 4));

    console.log(
        `\nGLOBAL RANK TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {
    run();
} catch (error) {

    console.error("\n=== GLOBAL RANK ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    calculatePageRanks
} = require("../src/search/search.rank");

const {
    calculateGlobalRanks
} = require("../src/search/search.global.rank");

const {
    createPageEvidence,
    validatePageSequence
} = require("../src/search/search.page.validator");

const {
    collectCandidateMatches
} = require("../src/search/search.matches");

const O = "ORGANIC";
const A = "ADVERTISEMENT";

const tests = [];

const started = performance.now();

function test(name, operation) {

    tests.push({ name, operation });
}

function createPage(page, definitions) {

    let organic = 0;
    let advertisements = 0;

    const organicIndexes = definitions
        .map((item, index) =>
            item[0] === O ? index : -1
        )
        .filter(index => index !== -1);

    const firstOrganic = organicIndexes[0];

    const lastOrganic =
        organicIndexes[organicIndexes.length - 1];

    const results = definitions.map(
        ([type, domain], index) => {

            const isAdvertisement = type === A;

            if (isAdvertisement) {
                advertisements++;
            } else {
                organic++;
            }

            let position = null;

            if (isAdvertisement) {

                if (
                    firstOrganic === undefined ||
                    index < firstOrganic
                ) {

                    position = "TOP";

                } else if (index > lastOrganic) {

                    position = "BOTTOM";

                } else {

                    position = "MIDDLE";
                }
            }

            return {

                title:
                    `Page ${page} Result ${index + 1}`,

                domain,

                displayedUrl:
                    `https://${domain}`,

                siteUrl: null,

                googleUrl: null,

                type,

                isAdvertisement,

                advertisementPosition: position,

                candidatePageRank: index + 1,

                candidateOrganicPageRank:
                    isAdvertisement ? null : organic,

                candidateAdvertisementPageRank:
                    isAdvertisement
                        ? advertisements
                        : null,

                domainVerified: false,

                destinationUrlVerified: false
            };
        }
    );

    return calculatePageRanks(page, {

        status: "CANDIDATES_EXTRACTED",

        stage: "COMPLETE",

        totalCandidates: results.length,

        organicCandidates: organic,

        advertisementCandidates: advertisements,

        results
    });
}

function createEvidence(page, definitions) {

    return createPageEvidence(

        createPage(page, definitions),

        `<html><body>Fixture ${page}</body></html>`
    );
}

const entries = [

    createEvidence(1, [

        [A, "example.com"],

        [A, "competitor.com"],

        [O, "competitor.com"],

        [O, "www.example.com"],

        [O, "example.com"],

        [A, "another.com"]
    ]),

    createEvidence(2, [

        [O, "competitor.com"],

        [A, "www.example.com"],

        [O, "example.com"],

        [O, "blog.example.com"]
    ]),

    createEvidence(3, [

        [A, "example.com"],

        [O, "competitor.com"],

        [O, "example.com"],

        [O, "fakeexample.com"],

        [A, "example.com.other.com"]
    ])
];

function collect(
    input = entries,
    target = "example.com",
    options = {}
) {

    return collectCandidateMatches(

        input,

        target,

        {

            expectedPages: input.length,

            ...options
        }
    );
}

const validation = validatePageSequence(
    entries,
    { expectedPages: 3 }
);

const global = calculateGlobalRanks(
    entries.map(entry => entry.page)
);

const report = collect();

test("Integrated page ranking", () => {

    assert.equal(entries.length, 3);

    assert.deepEqual(

        entries.map(entry => entry.page.page),

        [1, 2, 3]
    );
});

test("Variable page sizes", () => {

    assert.deepEqual(

        entries.map(
            entry => entry.page.results.length
        ),

        [6, 4, 5]
    );
});

test("Integrated global ranking", () => {

    assert.equal(

        global.status,

        "GLOBAL_CANDIDATE_RANKS_CALCULATED"
    );

    assert.equal(global.totalCandidates, 15);
});

test("Integrated page validation", () => {

    assert.equal(

        validation.status,

        "PAGE_CONTENT_CHECKS_PASSED"
    );

    assert.equal(validation.validatedPages, 3);
});

test("Validation and global rank consistency", () => {

    assert.deepEqual(

        validation.ranking.results,

        global.results
    );
});

test("Integrated target matching", () => {

    assert.equal(

        report.status,

        "CANDIDATE_MATCHES_FOUND"
    );
});

test("Total result count consistency", () => {

    assert.equal(report.totalCandidates, 15);

    assert.equal(global.organicCandidates, 9);

    assert.equal(global.advertisementCandidates, 6);
});

test("Total target match count", () => {

    assert.equal(report.totalMatches, 7);
});

test("Organic target match count", () => {

    assert.equal(report.organicMatchCount, 4);
});

test("Advertisement target match count", () => {

    assert.equal(report.advertisementMatchCount, 3);
});

test("Global combined rank continuity", () => {

    assert.deepEqual(

        global.results.map(
            item => item.candidateGlobalRank
        ),

        Array.from(
            { length: 15 },
            (_, index) => index + 1
        )
    );
});

test("Global organic rank continuity", () => {

    assert.deepEqual(

        global.results
            .filter(item => item.type === O)
            .map(item => item.candidateOrganicRank),

        [1, 2, 3, 4, 5, 6, 7, 8, 9]
    );
});

test("Global advertisement rank continuity", () => {

    assert.deepEqual(

        global.results
            .filter(item => item.type === A)
            .map(
                item => item.candidateAdvertisementRank
            ),

        [1, 2, 3, 4, 5, 6]
    );
});

test("Matched combined rank accuracy", () => {

    assert.deepEqual(

        report.matches.map(
            item => item.candidateGlobalRank
        ),

        [1, 4, 5, 8, 9, 11, 13]
    );
});

test("Matched organic rank accuracy", () => {

    assert.deepEqual(

        report.organicMatches.map(
            item => item.candidateOrganicRank
        ),

        [2, 3, 5, 8]
    );
});

test("Matched advertisement rank accuracy", () => {

    assert.deepEqual(

        report.advertisementMatches.map(
            item => item.candidateAdvertisementRank
        ),

        [1, 4, 5]
    );
});

test("Matched page accuracy", () => {

    assert.deepEqual(

        report.matchedPages,

        [1, 2, 3]
    );
});

test("Best organic result accuracy", () => {

    const result = report.bestOrganicMatch;

    assert.equal(result.page, 1);

    assert.equal(result.candidatePageRank, 4);

    assert.equal(result.candidateOrganicPageRank, 2);

    assert.equal(result.candidateOrganicRank, 2);
});

test("Best advertisement result accuracy", () => {

    const result = report.bestAdvertisementMatch;

    assert.equal(result.page, 1);

    assert.equal(result.candidatePageRank, 1);

    assert.equal(result.candidateAdvertisementRank, 1);
});

test("Best combined result accuracy", () => {

    assert.equal(

        report.bestCombinedMatch.candidateGlobalRank,

        1
    );
});

test("Top advertisement position preservation", () => {

    assert.equal(

        report.advertisementMatches[0]
            .advertisementPosition,

        "TOP"
    );
});

test("Middle advertisement position preservation", () => {

    assert.equal(

        report.advertisementMatches[1]
            .advertisementPosition,

        "MIDDLE"
    );
});

test("Bottom advertisement position preservation", () => {

    const result = global.results.find(
        item => item.candidateGlobalRank === 6
    );

    assert.equal(

        result.advertisementPosition,

        "BOTTOM"
    );
});

test("WWW equivalence integration", () => {

    assert.equal(

        report.matches.filter(
            item => item.matchType === "WWW_EQUIVALENT"
        ).length,

        2
    );
});

test("Strict domain integration", () => {

    assert.equal(

        collect(entries, "example.com", {
            wwwEquivalent: false
        }).totalMatches,

        5
    );
});

test("Optional subdomain integration", () => {

    const result = collect(

        entries,

        "example.com",

        { includeSubdomains: true }
    );

    assert.equal(result.totalMatches, 8);

    assert.equal(result.organicMatchCount, 5);
});

test("Deceptive domain exclusion", () => {

    assert.ok(

        report.matches.every(item =>

            item.domain !== "fakeexample.com" &&

            item.domain !== "example.com.other.com"
        )
    );
});

test("Multiple same-page matches preserved", () => {

    assert.equal(

        report.matches.filter(
            item => item.page === 1
        ).length,

        3
    );
});

test("Missing target does not produce NOT_FOUND", () => {

    const result = collect(
        entries,
        "missing.com"
    );

    assert.equal(

        result.status,

        "NO_CANDIDATE_MATCH"
    );

    assert.equal(result.totalMatches, 0);

    assert.equal(result.scanComplete, false);
});

function assertSuppressed(result, reason) {

    assert.equal(

        result.status,

        "MATCH_COLLECTION_ERROR"
    );

    if (reason !== undefined) {

        assert.equal(result.reason, reason);
    }

    assert.equal(result.totalMatches, null);

    assert.equal(result.bestOrganicMatch, null);

    assert.equal(result.bestAdvertisementMatch, null);

    assert.equal(result.bestCombinedMatch, null);

    assert.equal(result.matches.length, 0);

    assert.equal(result.rankingVerified, false);

    assert.equal(result.scanComplete, false);
}

test("Missing final page suppresses matches", () => {

    assertSuppressed(

        collect(entries, "example.com", {

            expectedPages: 4
        }),

        "MISSING_PAGES"
    );
});

test("Missing intermediate page suppresses matches", () => {

    assertSuppressed(

        collect([entries[0], entries[2]]),

        "PAGE_SEQUENCE_CONFLICT"
    );
});

test("Repeated page number suppresses matches", () => {

    assertSuppressed(

        collect([entries[0], entries[0]]),

        "PAGE_SEQUENCE_CONFLICT"
    );
});

test("Reversed page order suppresses matches", () => {

    assertSuppressed(

        collect([...entries].reverse()),

        "PAGE_SEQUENCE_CONFLICT"
    );
});

test("Repeated HTML suppresses matches", () => {

    const input = structuredClone(entries);

    input[2].htmlHash = input[0].htmlHash;

    assertSuppressed(

        collect(input),

        "DUPLICATE_HTML"
    );
});

test("Modified content suppresses matches", () => {

    const input = structuredClone(entries);

    input[2].page.results[0].title =
        "Modified result";

    assertSuppressed(

        collect(input),

        "FINGERPRINT_CONFLICT"
    );
});

test("Failed page suppresses matches", () => {

    const input = structuredClone(entries);

    input[2].page.status = "PARSE_ERROR";

    assertSuppressed(

        collect(input),

        "INVALID_PAGE_STATUS"
    );
});

test("Invalid local rank suppresses matches", () => {

    const input = structuredClone(entries);

    input[2].page.results[0].candidatePageRank = 99;

    assertSuppressed(

        collect(input),

        "RANK_CONFLICT"
    );
});

test("Unresolved destination remains null", () => {

    assert.ok(

        report.matches.every(
            item => item.siteUrl === null
        )
    );
});

test("Unverified destination protection", () => {

    assert.equal(

        report.destinationUrlsVerified,

        false
    );

    assert.ok(

        report.matches.every(
            item => item.destinationUrlVerified === false
        )
    );
});

test("Unverified ranking protection", () => {

    assert.equal(report.rankingVerified, false);

    assert.equal(report.domainVerified, false);

    assert.equal(report.scanComplete, false);

    assert.equal(validation.pageSequenceVerified, false);
});

test("Organic and advertisement rank isolation", () => {

    assert.ok(

        report.organicMatches.every(
            item => item.candidateAdvertisementRank === null
        )
    );

    assert.ok(

        report.advertisementMatches.every(
            item => item.candidateOrganicRank === null
        )
    );
});

test("Deterministic match calculation", () => {

    const first = collect();

    const second = collect();

    assert.deepEqual(

        first.matches,

        second.matches
    );
});

test("Original input preservation", () => {

    const before = JSON.stringify(entries);

    collect();

    assert.equal(

        JSON.stringify(entries),

        before
    );
});

test("Immutable integration output", () => {

    assert.ok(Object.isFrozen(report));

    assert.ok(Object.isFrozen(report.matches));

    assert.ok(Object.isFrozen(report.bestOrganicMatch));

    assert.ok(Object.isFrozen(validation));
});

let capacityReport;

test("Maximum integrated ranking capacity", () => {

    const input = Array.from(

        { length: 100 },

        (_, index) => createEvidence(

            index + 1,

            [

                [A, "example.com"],

                [A, "competitor.com"],

                [A, "another.com"],

                [O, "example.com"],

                ...Array.from(
                    { length: 9 },
                    () => [O, "competitor.com"]
                ),

                [A, "another.com"],

                [A, "competitor.com"]
            ]
        )
    );

    const result = collect(input);

    assert.equal(result.pagesScanned, 100);

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.totalMatches, 200);

    assert.equal(result.organicMatchCount, 100);

    assert.equal(result.advertisementMatchCount, 100);

    assert.equal(

        result.organicMatches[99].candidateOrganicRank,

        991
    );

    assert.equal(

        result.advertisementMatches[99]
            .candidateAdvertisementRank,

        496
    );

    capacityReport = {

        pages: result.pagesScanned,

        totalCandidates: result.totalCandidates,

        totalMatches: result.totalMatches,

        organicMatches: result.organicMatchCount,

        advertisementMatches:
            result.advertisementMatchCount,

        durationMs: result.durationMs
    };
});

test("Repeated integration workload", () => {

    const iterations = 100;

    const begin = performance.now();

    for (let index = 0; index < iterations; index++) {

        const result = collect();

        assert.equal(result.totalMatches, 7);

        assert.equal(result.organicMatchCount, 4);

        assert.equal(result.advertisementMatchCount, 3);

        assert.equal(result.rankingVerified, false);
    }

    const durationMs = performance.now() - begin;

    capacityReport.repeatedWorkload = {

        iterations,

        processedCandidates: iterations * 15,

        durationMs: Number(durationMs.toFixed(3)),

        averageMs: Number(
            (durationMs / iterations).toFixed(3)
        )
    };
});

function run() {

    let passed = 0;

    console.log("\n=== RANK INTEGRATION TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== INTEGRATED MATCH RESULTS ===");

    console.table(

        report.matches.map(item => ({

            page: item.page,

            pageRank: item.candidatePageRank,

            globalRank: item.candidateGlobalRank,

            organicRank: item.candidateOrganicRank,

            advertisementRank:
                item.candidateAdvertisementRank,

            type: item.type,

            domain: item.domain,

            position: item.advertisementPosition
        }))
    );

    console.log("\n=== RANK INTEGRATION REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        pagesScanned: report.pagesScanned,

        totalCandidates: report.totalCandidates,

        organicCandidates: global.organicCandidates,

        advertisementCandidates:
            global.advertisementCandidates,

        totalMatches: report.totalMatches,

        organicMatches: report.organicMatchCount,

        advertisementMatches:
            report.advertisementMatchCount,

        bestOrganicRank:
            report.bestOrganicMatch.candidateOrganicRank,

        bestAdvertisementRank:
            report.bestAdvertisementMatch
                .candidateAdvertisementRank,

        bestCombinedRank:
            report.bestCombinedMatch.candidateGlobalRank,

        matchedPages: report.matchedPages,

        pageRankIntegration: true,

        globalRankIntegration: true,

        pageValidationIntegration: true,

        multipleMatchIntegration: true,

        failurePropagationVerified: true,

        capacityTest: capacityReport,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),

        rankingVerified: false,

        domainVerified: false,

        destinationUrlsVerified: false,

        pageSequenceVerified: false,

        scanComplete: false,

        syntheticPages: true,

        browserLaunches: 0,

        googleRequests: 0

    }, null, 4));

    console.log(

        `\nRANK INTEGRATION TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== RANK INTEGRATION ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
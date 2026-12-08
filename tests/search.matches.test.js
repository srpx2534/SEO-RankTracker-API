"use strict";

const assert = require("node:assert/strict");

const {
    calculatePageRanks
} = require("../src/search/search.rank");

const {
    createPageEvidence
} = require("../src/search/search.page.validator");

const {
    compareCandidateDomain,
    collectCandidateMatches
} = require("../src/search/search.matches");

const O = "ORGANIC";
const A = "ADVERTISEMENT";

const tests = [];

function test(name, operation) {

    tests.push({ name, operation });
}

function fixture(page, definitions) {

    let organic = 0;
    let advertisement = 0;

    const results = definitions.map(
        ([type, domain], index) => {

            const isAdvertisement = type === A;

            if (isAdvertisement) {
                advertisement++;
            } else {
                organic++;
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

                advertisementPosition:
                    isAdvertisement
                        ? "TOP"
                        : null,

                candidatePageRank:
                    index + 1,

                candidateOrganicPageRank:
                    isAdvertisement
                        ? null
                        : organic,

                candidateAdvertisementPageRank:
                    isAdvertisement
                        ? advertisement
                        : null,

                domainVerified: false,

                destinationUrlVerified: false
            };
        }
    );

    const ranked = calculatePageRanks(page, {

        status: "CANDIDATES_EXTRACTED",

        stage: "COMPLETE",

        totalCandidates: results.length,

        organicCandidates: organic,

        advertisementCandidates: advertisement,

        results
    });

    return createPageEvidence(

        ranked,

        `<html>Fixture page ${page}</html>`
    );
}

const entries = [

    fixture(1, [

        [A, "competitor.com"],

        [A, "www.example.com"],

        [O, "competitor.com"],

        [O, "example.com"],

        [O, "blog.example.com"],

        [O, "fakeexample.com"],

        [A, "another.com"]
    ]),

    fixture(2, [

        [A, "example.com"],

        [O, "competitor.com"],

        [O, "www.example.com"],

        [O, "example.com"],

        [O, "example.com.other.com"]
    ]),

    fixture(3, [

        [O, "competitor.com"],

        [O, "example.com"],

        [A, "shop.example.com"]
    ])
];

function collect(
    target = "example.com",
    options = {},
    input = entries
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

const report = collect();

test("Exact domain match", () => {

    assert.equal(
        compareCandidateDomain(
            "example.com",
            "example.com"
        ),
        "EXACT"
    );
});

test("WWW domain equivalence", () => {

    assert.equal(
        compareCandidateDomain(
            "www.example.com",
            "example.com"
        ),
        "WWW_EQUIVALENT"
    );
});

test("Reverse WWW domain equivalence", () => {

    assert.equal(
        compareCandidateDomain(
            "example.com",
            "www.example.com"
        ),
        "WWW_EQUIVALENT"
    );
});

test("Strict WWW matching", () => {

    assert.equal(
        compareCandidateDomain(
            "www.example.com",
            "example.com",
            { wwwEquivalent: false }
        ),
        null
    );
});

test("Case insensitive domain match", () => {

    assert.equal(
        compareCandidateDomain(
            "EXAMPLE.COM",
            "example.com"
        ),
        "EXACT"
    );
});

test("Trailing dot normalization", () => {

    assert.equal(
        compareCandidateDomain(
            "example.com.",
            "example.com"
        ),
        "EXACT"
    );
});

test("Subdomain exclusion by default", () => {

    assert.equal(
        compareCandidateDomain(
            "blog.example.com",
            "example.com"
        ),
        null
    );
});

test("Optional subdomain matching", () => {

    assert.equal(
        compareCandidateDomain(
            "blog.example.com",
            "example.com",
            { includeSubdomains: true }
        ),
        "SUBDOMAIN"
    );
});

test("Nested subdomain matching", () => {

    assert.equal(
        compareCandidateDomain(
            "a.b.example.com",
            "example.com",
            { includeSubdomains: true }
        ),
        "SUBDOMAIN"
    );
});

test("Deceptive prefix protection", () => {

    assert.equal(
        compareCandidateDomain(
            "fakeexample.com",
            "example.com",
            { includeSubdomains: true }
        ),
        null
    );
});

test("Deceptive suffix protection", () => {

    assert.equal(
        compareCandidateDomain(
            "example.com.other.com",
            "example.com",
            { includeSubdomains: true }
        ),
        null
    );
});

test("Different top level domain protection", () => {

    assert.equal(
        compareCandidateDomain(
            "example.net",
            "example.com"
        ),
        null
    );
});

test("Parent domain exclusion", () => {

    assert.equal(
        compareCandidateDomain(
            "example.com",
            "blog.example.com",
            { includeSubdomains: true }
        ),
        null
    );
});

test("International domain normalization", () => {

    assert.equal(
        compareCandidateDomain(
            "b\u00fccher.de",
            "xn--bcher-kva.de"
        ),
        "EXACT"
    );
});

test("Invalid domain protection", () => {

    for (const value of [

        null,

        "",

        "example.com/path",

        "example.com:8080",

        "bad domain.com"

    ]) {

        assert.throws(() =>
            compareCandidateDomain(
                value,
                "example.com"
            )
        );
    }
});

test("Invalid target domain protection", () => {

    assert.throws(() =>
        collect("bad domain")
    );
});

test("Invalid subdomain option protection", () => {

    assert.throws(() =>
        collect("example.com", {
            includeSubdomains: "true"
        })
    );
});

test("Invalid WWW option protection", () => {

    assert.throws(() =>
        collect("example.com", {
            wwwEquivalent: 1
        })
    );
});

test("Unknown option protection", () => {

    assert.throws(() =>
        collect("example.com", {
            unknown: true
        })
    );
});

test("Successful candidate match collection", () => {

    assert.equal(
        report.status,
        "CANDIDATE_MATCHES_FOUND"
    );
});

test("Total scanned page count", () => {

    assert.equal(report.pagesScanned, 3);
});

test("Total scanned candidate count", () => {

    assert.equal(report.totalCandidates, 15);
});

test("Total candidate match count", () => {

    assert.equal(report.totalMatches, 6);
});

test("Organic match count", () => {

    assert.equal(report.organicMatchCount, 4);

    assert.equal(report.organicMatches.length, 4);
});

test("Advertisement match count", () => {

    assert.equal(report.advertisementMatchCount, 2);

    assert.equal(report.advertisementMatches.length, 2);
});

test("Best organic match", () => {

    assert.equal(report.bestOrganicMatch.page, 1);

    assert.equal(
        report.bestOrganicMatch.candidateOrganicRank,
        2
    );

    assert.equal(
        report.bestOrganicMatch.candidateGlobalRank,
        4
    );
});

test("Best advertisement match", () => {

    assert.equal(
        report.bestAdvertisementMatch.page,
        1
    );

    assert.equal(
        report.bestAdvertisementMatch
            .candidateAdvertisementRank,
        2
    );
});

test("Best combined match", () => {

    assert.equal(
        report.bestCombinedMatch.candidateGlobalRank,
        2
    );

    assert.equal(
        report.bestCombinedMatch.type,
        A
    );
});

test("Global organic rank preservation", () => {

    assert.deepEqual(

        report.organicMatches.map(
            item => item.candidateOrganicRank
        ),

        [2, 6, 7, 10]
    );
});

test("Global advertisement rank preservation", () => {

    assert.deepEqual(

        report.advertisementMatches.map(
            item => item.candidateAdvertisementRank
        ),

        [2, 4]
    );
});

test("Combined match order preservation", () => {

    assert.deepEqual(

        report.matches.map(
            item => item.candidateGlobalRank
        ),

        [2, 4, 8, 10, 11, 14]
    );
});

test("Matched page collection", () => {

    assert.deepEqual(
        report.matchedPages,
        [1, 2, 3]
    );
});

test("Multiple matches on same page", () => {

    assert.equal(

        report.matches.filter(
            item => item.page === 2
        ).length,

        3
    );
});

test("Match type preservation", () => {

    assert.equal(
        report.matches[0].matchType,
        "WWW_EQUIVALENT"
    );

    assert.equal(
        report.matches[1].matchType,
        "EXACT"
    );
});

test("Optional subdomain collection", () => {

    const result = collect("example.com", {

        includeSubdomains: true
    });

    assert.equal(result.totalMatches, 8);

    assert.equal(result.organicMatchCount, 5);

    assert.equal(
        result.advertisementMatchCount,
        3
    );
});

test("Strict WWW collection", () => {

    const result = collect("example.com", {

        wwwEquivalent: false
    });

    assert.equal(result.totalMatches, 4);
});

test("No candidate match protection", () => {

    const result = collect("missing.com");

    assert.equal(
        result.status,
        "NO_CANDIDATE_MATCH"
    );

    assert.equal(result.totalMatches, 0);

    assert.equal(result.bestOrganicMatch, null);

    assert.equal(
        result.bestAdvertisementMatch,
        null
    );

    assert.equal(result.bestCombinedMatch, null);

    assert.deepEqual(result.matchedPages, []);

    assert.equal(result.scanComplete, false);
});

test("Organic-only target match", () => {

    const result = collect("blog.example.com");

    assert.equal(result.organicMatchCount, 1);

    assert.equal(
        result.advertisementMatchCount,
        0
    );

    assert.equal(
        result.bestAdvertisementMatch,
        null
    );
});

test("Advertisement-only target match", () => {

    const result = collect("another.com");

    assert.equal(result.organicMatchCount, 0);

    assert.equal(
        result.advertisementMatchCount,
        1
    );

    assert.equal(result.bestOrganicMatch, null);
});

test("Missing page suppression", () => {

    const result = collect(
        "example.com",
        { expectedPages: 4 }
    );

    assert.equal(
        result.status,
        "MATCH_COLLECTION_ERROR"
    );

    assert.equal(result.reason, "MISSING_PAGES");

    assert.equal(result.totalMatches, null);

    assert.equal(result.matches.length, 0);

    assert.equal(result.bestOrganicMatch, null);
});

test("Duplicate HTML suppression", () => {

    const input = structuredClone(entries);

    input[1].htmlHash = input[0].htmlHash;

    const result = collect(
        "example.com",
        {},
        input
    );

    assert.equal(
        result.status,
        "MATCH_COLLECTION_ERROR"
    );

    assert.equal(
        result.reason,
        "DUPLICATE_HTML"
    );

    assert.equal(result.matches.length, 0);
});

test("Fingerprint conflict suppression", () => {

    const input = structuredClone(entries);

    input[1].fingerprint.contentHash =
        "0".repeat(64);

    const result = collect(
        "example.com",
        {},
        input
    );

    assert.equal(
        result.reason,
        "FINGERPRINT_CONFLICT"
    );

    assert.equal(result.totalMatches, null);
});

test("Unresolved destination preservation", () => {

    assert.ok(

        report.matches.every(
            item => item.siteUrl === null
        )
    );
});

test("Unverified ranking preservation", () => {

    assert.equal(report.rankingVerified, false);

    assert.equal(report.domainVerified, false);

    assert.equal(
        report.destinationUrlsVerified,
        false
    );

    assert.equal(report.scanComplete, false);

    assert.ok(

        report.matches.every(item =>

            item.rankingVerified === false &&

            item.domainVerified === false &&

            item.destinationUrlVerified === false
        )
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

test("Immutable match collection", () => {

    for (const value of [

        report,

        report.matches,

        report.organicMatches,

        report.advertisementMatches,

        report.matchedPages,

        report.bestOrganicMatch,

        report.bestAdvertisementMatch,

        report.bestCombinedMatch

    ]) {

        assert.ok(Object.isFrozen(value));
    }
});

test("Independent organic and advertisement ranks", () => {

    assert.ok(

        report.organicMatches.every(
            item =>
                item.candidateAdvertisementRank === null
        )
    );

    assert.ok(

        report.advertisementMatches.every(
            item =>
                item.candidateOrganicRank === null
        )
    );
});

test("Duration measurement", () => {

    assert.ok(

        Number.isFinite(report.durationMs) &&

        report.durationMs >= 0
    );
});

let capacityReport;

test("Maximum capacity match collection", () => {

    const input = Array.from(

        { length: 100 },

        (_, index) => fixture(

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

    const result = collect(
        "example.com",
        {},
        input
    );

    assert.equal(result.pagesScanned, 100);

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.totalMatches, 200);

    assert.equal(result.organicMatchCount, 100);

    assert.equal(
        result.advertisementMatchCount,
        100
    );

    assert.equal(result.matchedPages.length, 100);

    assert.equal(
        result.organicMatches[99]
            .candidateOrganicRank,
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

        organicMatches:
            result.organicMatchCount,

        advertisementMatches:
            result.advertisementMatchCount,

        durationMs: result.durationMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== MULTIPLE MATCH TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== MATCHED RESULTS ===");

    console.table(

        report.matches.map(item => ({

            page: item.page,

            pageRank:
                item.candidatePageRank,

            organicPageRank:
                item.candidateOrganicPageRank,

            advertisementPageRank:
                item.candidateAdvertisementPageRank,

            globalRank:
                item.candidateGlobalRank,

            organicRank:
                item.candidateOrganicRank,

            advertisementRank:
                item.candidateAdvertisementRank,

            type: item.type,

            domain: item.domain,

            matchType: item.matchType
        }))
    );

    console.log("\n=== BEST ORGANIC MATCH ===");

    console.log(JSON.stringify(
        report.bestOrganicMatch,
        null,
        4
    ));

    console.log("\n=== BEST ADVERTISEMENT MATCH ===");

    console.log(JSON.stringify(
        report.bestAdvertisementMatch,
        null,
        4
    ));

    console.log("\n=== MULTIPLE MATCH REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        targetDomain: report.targetDomain,

        pagesScanned: report.pagesScanned,

        totalCandidates: report.totalCandidates,

        totalMatches: report.totalMatches,

        organicMatches: report.organicMatchCount,

        advertisementMatches:
            report.advertisementMatchCount,

        matchedPages: report.matchedPages,

        bestOrganicRank:
            report.bestOrganicMatch
                .candidateOrganicRank,

        bestAdvertisementRank:
            report.bestAdvertisementMatch
                .candidateAdvertisementRank,

        bestCombinedRank:
            report.bestCombinedMatch
                .candidateGlobalRank,

        durationMs: report.durationMs,

        multipleMatchSupport: true,

        independentRanking: true,

        wwwEquivalenceSupport: true,

        optionalSubdomainSupport: true,

        partialMatchSuppression: true,

        capacityTest: capacityReport,

        rankingVerified: false,

        domainVerified: false,

        destinationUrlsVerified: false,

        scanComplete: false,

        syntheticPages: true,

        browserLaunches: 0,

        googleRequests: 0

    }, null, 4));

    console.log(
        `\nMULTIPLE MATCH TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== MULTIPLE MATCH ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
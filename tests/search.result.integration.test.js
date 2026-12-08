"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    createIntegratedSearchResult
} = require("../src/search/search.result.integration");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const request = {
    keyword: "test keyword",
    targetDomain: "example.com",
    maxPages: 10
};

function organic(overrides = {}) {

    return {

        title: "Example Website",

        domain: "example.com",

        displayedUrl: "https://example.com",

        siteUrl: "https://example.com/services",

        rawGoogleHref: "https://example.com/services",

        googleUrl: null,

        destinationUrlSource: "DIRECT_HTML_LINK",

        type: "ORGANIC",

        isAdvertisement: false,

        advertisementPosition: null,

        page: 1,

        candidatePageRank: 1,

        candidateGlobalRank: 1,

        candidateOrganicPageRank: 1,

        candidateOrganicRank: 1,

        candidateAdvertisementPageRank: null,

        candidateAdvertisementRank: null,

        ...overrides
    };
}

function advertisement(overrides = {}) {

    return organic({

        type: "ADVERTISEMENT",

        isAdvertisement: true,

        advertisementPosition: "TOP",

        candidateOrganicPageRank: null,

        candidateOrganicRank: null,

        candidateAdvertisementPageRank: 1,

        candidateAdvertisementRank: 1,

        ...overrides
    });
}

function unresolved(overrides = {}) {

    return organic({

        siteUrl: null,

        rawGoogleHref: "/goto?url=opaque",

        googleUrl:
            "https://www.google.com/goto?url=opaque",

        destinationUrlSource: null,

        ...overrides
    });
}

function integrate(candidates, input = request, metadata = {}) {

    return createIntegratedSearchResult(
        input,
        candidates,
        metadata
    );
}

const sample = [

    advertisement(),

    organic({

        candidatePageRank: 2,

        candidateGlobalRank: 2
    }),

    unresolved({

        page: 2,

        candidateGlobalRank: 3,

        candidateOrganicRank: 2
    })
];

const result = integrate(sample);

test("Integrated result creation", () => {
    assert.equal(result.status, "INCOMPLETE");
});

test("Keyword preservation", () => {
    assert.equal(result.keyword, request.keyword);
});

test("Target domain preservation", () => {
    assert.equal(result.targetDomain, "example.com");
});

test("Candidate evidence status", () => {
    assert.equal(
        result.candidateStatus,
        "MATCH_EVIDENCE_INCOMPLETE"
    );
});

test("Candidate page count", () => {
    assert.equal(result.candidatePagesObserved, 2);
});

test("Candidate result count", () => {
    assert.equal(result.candidateResultsObserved, 3);
});

test("Candidate organic result count", () => {
    assert.equal(
        result.candidateOrganicResultsObserved,
        2
    );
});

test("Candidate advertisement result count", () => {
    assert.equal(
        result.candidateAdvertisementResultsObserved,
        1
    );
});

test("Total candidate matches", () => {
    assert.equal(result.candidateMatchCount, 3);
});

test("Organic candidate matches", () => {
    assert.equal(result.candidateOrganicMatchCount, 2);
});

test("Advertisement candidate matches", () => {
    assert.equal(
        result.candidateAdvertisementMatchCount,
        1
    );
});

test("Best organic candidate", () => {
    assert.equal(
        result.bestOrganicCandidate.candidateOrganicRank,
        1
    );
});

test("Best advertisement candidate", () => {
    assert.equal(
        result.bestAdvertisementCandidate
            .candidateAdvertisementRank,
        1
    );
});

test("Best combined candidate", () => {
    assert.equal(
        result.bestCombinedCandidate.type,
        "ADVERTISEMENT"
    );
});

test("Independent organic ranking", () => {
    assert.deepEqual(
        result.candidateOrganicMatches.map(
            item => item.candidateOrganicRank
        ),
        [1, 2]
    );
});

test("Independent advertisement ranking", () => {
    assert.equal(
        result.candidateAdvertisementMatches[0]
            .candidateOrganicRank,
        null
    );
});

test("Combined ordering preservation", () => {
    assert.deepEqual(
        result.candidateMatches.map(
            item => item.candidateGlobalRank
        ),
        [1, 2, 3]
    );
});

test("Unresolved destination preservation", () => {
    assert.equal(result.candidateMatches[2].siteUrl, null);
});

test("Google URL preservation", () => {
    assert.equal(
        result.candidateMatches[2].googleUrl,
        "https://www.google.com/goto?url=opaque"
    );
});

test("Evidence status preservation", () => {
    assert.equal(
        result.candidateMatches[2].evidenceStatus,
        "DISPLAYED_DOMAIN_ONLY"
    );
});

test("Legacy match isolation", () => {
    assert.equal(result.match, null);
});

test("Verified page count isolation", () => {
    assert.equal(result.pagesScanned, 0);
});

test("Verified organic count isolation", () => {
    assert.equal(result.organicResultsScanned, 0);
});

test("Scan completion protection", () => {
    assert.equal(result.scanComplete, false);
    assert.equal(result.endOfResultsVerified, false);
});

test("Verification flag protection", () => {
    assert.equal(result.domainVerified, false);
    assert.equal(result.destinationUrlsVerified, false);
    assert.equal(result.rankingVerified, false);
    assert.equal(result.pageSequenceVerified, false);
    assert.equal(result.liveNavigationPerformed, false);
});

test("Consistent candidate result", () => {

    const output = integrate([organic()]);

    assert.equal(
        output.candidateStatus,
        "MATCH_EVIDENCE_CONSISTENT"
    );

    assert.equal(output.status, "INCOMPLETE");
});

test("Advertisement only result", () => {

    const output = integrate([advertisement()]);

    assert.equal(output.candidateOrganicMatchCount, 0);

    assert.equal(output.bestOrganicCandidate, null);

    assert.equal(
        output.candidateAdvertisementMatchCount,
        1
    );
});

test("No match protection", () => {

    const output = integrate(
        [organic()],
        {
            ...request,
            targetDomain: "other.com"
        }
    );

    assert.equal(
        output.candidateStatus,
        "NO_CANDIDATE_MATCH"
    );

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(output.candidateMatchCount, 0);
});

test("Empty candidate protection", () => {

    const output = integrate([]);

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(output.candidatePagesObserved, 0);

    assert.equal(output.bestCombinedCandidate, null);
});

function checkFailure(candidates, reason, input = request) {

    const output = integrate(candidates, input);

    assert.equal(output.status, "PARSE_ERROR");

    assert.equal(
        output.candidateStatus,
        "CANDIDATE_VALIDATION_ERROR"
    );

    assert.equal(output.candidateReason, reason);

    assert.equal(output.candidateMatchCount, null);

    assert.equal(output.candidateMatches.length, 0);

    assert.equal(output.bestOrganicCandidate, null);

    assert.equal(output.bestAdvertisementCandidate, null);
}

test("Conflicting evidence suppression", () => {

    checkFailure(
        [organic({ siteUrl: "https://other.com" })],
        "REJECTED_CANDIDATE"
    );
});

test("Duplicate rank suppression", () => {

    checkFailure(
        [organic(), organic()],
        "DUPLICATE_OR_CONFLICTING_RANK"
    );
});

test("Missing first page suppression", () => {

    checkFailure(
        [organic({ page: 2 })],
        "INVALID_PAGE_SEQUENCE"
    );
});

test("Missing intermediate page suppression", () => {

    checkFailure(
        [
            organic(),

            organic({
                page: 3,
                candidateGlobalRank: 2,
                candidateOrganicRank: 2
            })
        ],
        "INVALID_PAGE_SEQUENCE"
    );
});

test("Requested page limit protection", () => {

    checkFailure(
        sample,
        "INVALID_PAGE_SEQUENCE",
        {
            ...request,
            maxPages: 1
        }
    );
});

test("Missing combined rank suppression", () => {

    checkFailure(
        [
            organic({
                candidatePageRank: 2,
                candidateGlobalRank: 2
            })
        ],
        "COMBINED_RANK_SEQUENCE_CONFLICT"
    );
});

test("Organic rank sequence suppression", () => {

    checkFailure(
        [
            advertisement(),

            organic({
                candidatePageRank: 2,
                candidateGlobalRank: 2,
                candidateOrganicPageRank: 2,
                candidateOrganicRank: 2
            })
        ],
        "ORGANIC_RANK_SEQUENCE_CONFLICT"
    );
});

test("Advertisement rank sequence suppression", () => {

    checkFailure(
        [
            organic(),

            advertisement({
                candidatePageRank: 2,
                candidateGlobalRank: 2,
                candidateAdvertisementPageRank: 2,
                candidateAdvertisementRank: 2
            })
        ],
        "ADVERTISEMENT_RANK_SEQUENCE_CONFLICT"
    );
});

test("Reversed candidate ordering suppression", () => {

    checkFailure(
        [sample[1], sample[0]],
        "COMBINED_RANK_SEQUENCE_CONFLICT"
    );
});

test("WWW equivalence integration", () => {

    const output = integrate(
        [organic()],
        {
            ...request,
            targetDomain: "www.example.com"
        }
    );

    assert.equal(output.candidateMatchCount, 1);
});

test("Optional subdomain integration", () => {

    const item = organic({

        domain: "shop.example.com",

        displayedUrl: "https://shop.example.com",

        siteUrl: "https://shop.example.com/services",

        rawGoogleHref: "https://shop.example.com/services"
    });

    assert.equal(
        integrate([item]).candidateMatchCount,
        0
    );

    assert.equal(
        integrate(
            [item],
            {
                ...request,
                includeSubdomains: true
            }
        ).candidateMatchCount,
        1
    );
});

test("Browser metadata integration", () => {

    const output = integrate(
        [organic()],
        request,
        {
            browser: {
                name: "Chrome",
                userAgent: "TEST_USER_AGENT"
            }
        }
    );

    assert.equal(output.browser.name, "Chrome");

    assert.equal(
        output.browser.userAgent,
        "TEST_USER_AGENT"
    );
});

test("Connection metadata integration", () => {

    const output = integrate(
        [organic()],
        request,
        {
            connection: {
                mode: "DIRECT",
                ip: "192.0.2.10"
            }
        }
    );

    assert.equal(output.connection.mode, "DIRECT");

    assert.equal(output.connection.ip, "192.0.2.10");
});

test("Device metadata integration", () => {

    const output = integrate(
        [organic()],
        request,
        {
            device: {
                type: "DESKTOP"
            }
        }
    );

    assert.equal(output.device.type, "DESKTOP");
});

test("Timing metadata integration", () => {

    const output = integrate(
        [organic()],
        request,
        {
            durationMs: 250,
            timing: {
                parsingMs: 50
            }
        }
    );

    assert.equal(output.durationMs, 250);

    assert.equal(output.timing.parsingMs, 50);
});

test("Invalid candidate collection protection", () => {

    assert.throws(() => integrate(null));
});

test("Invalid metadata protection", () => {

    assert.throws(() =>
        integrate([], request, null)
    );
});

test("Untrusted status override protection", () => {

    assert.throws(() =>
        integrate(
            [],
            request,
            {
                status: "FOUND"
            }
        )
    );
});

test("Untrusted verification override protection", () => {

    assert.throws(() =>
        integrate(
            [],
            request,
            {
                rankingVerified: true
            }
        )
    );
});

test("Original input preservation", () => {

    const before = JSON.stringify(sample);

    integrate(sample);

    assert.equal(JSON.stringify(sample), before);
});

test("Immutable integrated result", () => {

    assert.ok(Object.isFrozen(result));

    assert.ok(Object.isFrozen(result.candidateMatches));

    assert.ok(Object.isFrozen(result.candidateOrganicMatches));

    assert.ok(
        Object.isFrozen(result.candidateAdvertisementMatches)
    );

    assert.ok(Object.isFrozen(result.candidateMatches[0]));
});

test("Integration duration measurement", () => {

    assert.ok(
        Number.isFinite(result.integrationDurationMs)
    );

    assert.ok(result.integrationDurationMs >= 0);
});

let capacity;

test("Maximum integrated result workload", () => {

    const candidates = [];

    let combined = 0;

    let organicRank = 0;

    let advertisementRank = 0;

    for (let page = 1; page <= 100; page++) {

        let localOrganic = 0;

        let localAdvertisement = 0;

        for (let position = 1; position <= 15; position++) {

            combined++;

            const isAd =
                position <= 3 || position >= 14;

            if (isAd) {

                advertisementRank++;

                localAdvertisement++;

                candidates.push(advertisement({

                    page,

                    candidatePageRank: position,

                    candidateGlobalRank: combined,

                    candidateAdvertisementPageRank:
                        localAdvertisement,

                    candidateAdvertisementRank:
                        advertisementRank,

                    advertisementPosition:
                        position <= 3 ? "TOP" : "BOTTOM"
                }));

            } else {

                organicRank++;

                localOrganic++;

                candidates.push(organic({

                    page,

                    candidatePageRank: position,

                    candidateGlobalRank: combined,

                    candidateOrganicPageRank:
                        localOrganic,

                    candidateOrganicRank:
                        organicRank
                }));
            }
        }
    }

    const output = integrate(
        candidates,
        {
            ...request,
            maxPages: 100
        }
    );

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(output.candidatePagesObserved, 100);

    assert.equal(output.candidateResultsObserved, 1500);

    assert.equal(output.candidateMatchCount, 1500);

    assert.equal(output.candidateOrganicMatchCount, 1000);

    assert.equal(
        output.candidateAdvertisementMatchCount,
        500
    );

    capacity = {

        pages: output.candidatePagesObserved,

        totalCandidates:
            output.candidateResultsObserved,

        totalMatches:
            output.candidateMatchCount,

        organicMatches:
            output.candidateOrganicMatchCount,

        advertisementMatches:
            output.candidateAdvertisementMatchCount,

        durationMs:
            output.integrationDurationMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== RESULT INTEGRATION TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== INTEGRATED RESULT SAMPLE ===");

    console.log(JSON.stringify(result, null, 4));

    console.log("\n=== RESULT INTEGRATION REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        capacityTest: capacity,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),

        legacyModelIntegration: true,

        multipleCandidateMatches: true,

        independentOrganicResults: true,

        independentAdvertisementResults: true,

        metadataIntegration: true,

        rankSequenceValidation: true,

        unresolvedDestinationProtection: true,

        verifiedResultIsolation: true,

        domainVerified: false,

        destinationUrlsVerified: false,

        rankingVerified: false,

        scanComplete: false,

        syntheticData: true,

        browserLaunches: 0,

        googleRequests: 0,

        advertisementClicks: 0

    }, null, 4));

    console.log(
        `\nRESULT INTEGRATION TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== RESULT INTEGRATION ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
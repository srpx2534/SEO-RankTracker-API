"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {

    MATCH_STATUS,

    validateTargetMatch,

    validateTargetMatchCollection

} = require("../src/search/search.match.validator");

const started = performance.now();

const tests = [];

function test(name, operation) {

    tests.push({ name, operation });
}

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

        candidatePageRank: 2,

        candidateGlobalRank: 2,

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

        page: 1,

        candidatePageRank: 1,

        candidateGlobalRank: 1,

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

function check(
    input,
    status,
    reason,
    target = "example.com",
    options = {}
) {

    const result = validateTargetMatch(

        input,

        target,

        options
    );

    assert.equal(result.status, status);

    assert.equal(result.reason, reason);

    assert.equal(result.domainVerified, false);

    assert.equal(result.destinationUrlVerified, false);

    assert.equal(result.rankingVerified, false);

    assert.equal(result.liveNavigationPerformed, false);

    return result;
}

test("Consistent organic match", () => {

    const result = check(

        organic(),

        "CONSISTENT_MATCH",

        null
    );

    assert.equal(result.match.candidateOrganicRank, 1);
});

test("Consistent advertisement match", () => {

    const result = check(

        advertisement(),

        "CONSISTENT_MATCH",

        null
    );

    assert.equal(

        result.match.candidateAdvertisementRank,

        1
    );

    assert.equal(result.match.candidateOrganicRank, null);
});

test("Unresolved organic match", () => {

    const result = check(

        unresolved(),

        "UNRESOLVED_MATCH",

        "DESTINATION_UNRESOLVED"
    );

    assert.equal(result.match.siteUrl, null);
});

test("Unresolved advertisement match", () => {

    check(

        advertisement({

            siteUrl: null,

            rawGoogleHref: "/aclk?x=opaque",

            googleUrl:

                "https://www.google.com/aclk?x=opaque",

            destinationUrlSource: null
        }),

        "UNRESOLVED_MATCH",

        "DESTINATION_UNRESOLVED"
    );
});

test("Unconfirmed destination source", () => {

    check(

        organic({ destinationUrlSource: null }),

        "UNCONFIRMED_MATCH",

        "DESTINATION_SOURCE_UNAVAILABLE"
    );
});

test("Target domain mismatch", () => {

    const result = check(

        organic(),

        "NO_MATCH",

        "TARGET_DOMAIN_MISMATCH",

        "other.com"
    );

    assert.equal(result.match, null);
});

test("WWW equivalence", () => {

    check(

        organic(),

        "CONSISTENT_MATCH",

        null,

        "www.example.com"
    );
});

test("Strict WWW isolation", () => {

    check(

        organic(),

        "NO_MATCH",

        "TARGET_DOMAIN_MISMATCH",

        "www.example.com",

        { wwwEquivalent: false }
    );
});

const subdomain = organic({

    domain: "shop.example.com",

    displayedUrl: "https://shop.example.com",

    siteUrl: "https://shop.example.com/services",

    rawGoogleHref: "https://shop.example.com/services"
});

test("Default subdomain exclusion", () => {

    check(

        subdomain,

        "NO_MATCH",

        "TARGET_DOMAIN_MISMATCH"
    );
});

test("Optional subdomain inclusion", () => {

    check(

        subdomain,

        "CONSISTENT_MATCH",

        null,

        "example.com",

        { includeSubdomains: true }
    );
});

test("Deceptive domain exclusion", () => {

    check(

        organic({

            domain: "example.com.other.com",

            displayedUrl: "https://example.com.other.com",

            siteUrl: "https://example.com.other.com/services",

            rawGoogleHref:

                "https://example.com.other.com/services"
        }),

        "NO_MATCH",

        "TARGET_DOMAIN_MISMATCH",

        "example.com",

        { includeSubdomains: true }
    );
});

test("Conflicting destination domain", () => {

    check(

        organic({ siteUrl: "https://other.com" }),

        "REJECTED_MATCH",

        "DESTINATION_DOMAIN_CONFLICT"
    );
});

test("Conflicting raw link", () => {

    check(

        organic({

            rawGoogleHref: "https://example.com/other"

        }),

        "REJECTED_MATCH",

        "DIRECT_LINK_DESTINATION_MISMATCH"
    );
});

test("Invalid candidate", () => {

    check(

        null,

        "REJECTED_MATCH",

        "INVALID_CANDIDATE"
    );
});

const invalidCases = [

    [

        "Missing title",

        { title: "" },

        "INVALID_TITLE"
    ],

    [

        "Invalid page",

        { page: 0 },

        "INVALID_COMBINED_RANK"
    ],

    [

        "Excessive page",

        { page: 101 },

        "INVALID_COMBINED_RANK"
    ],

    [

        "Invalid local rank",

        { candidatePageRank: 0 },

        "INVALID_COMBINED_RANK"
    ],

    [

        "Invalid global rank",

        { candidateGlobalRank: 0 },

        "INVALID_COMBINED_RANK"
    ],

    [

        "First page combined conflict",

        { candidateGlobalRank: 3 },

        "COMBINED_RANK_CONFLICT"
    ],

    [

        "Invalid result type",

        { type: "UNKNOWN" },

        "INVALID_RESULT_TYPE"
    ],

    [

        "Conflicting result type",

        { isAdvertisement: true },

        "RESULT_TYPE_CONFLICT"
    ],

    [

        "Organic advertisement local rank conflict",

        { candidateAdvertisementPageRank: 1 },

        "RANK_TYPE_CONFLICT"
    ],

    [

        "Organic advertisement global rank conflict",

        { candidateAdvertisementRank: 1 },

        "RANK_TYPE_CONFLICT"
    ],

    [

        "Invalid organic local rank",

        { candidateOrganicPageRank: 0 },

        "INVALID_TYPE_RANK"
    ],

    [

        "Invalid organic global rank",

        { candidateOrganicRank: 0 },

        "INVALID_TYPE_RANK"
    ],

    [

        "Organic rank exceeds combined rank",

        {

            candidateOrganicPageRank: 3,

            candidateOrganicRank: 3
        },

        "INVALID_TYPE_RANK"
    ],

    [

        "First page organic rank conflict",

        { candidateOrganicRank: 2 },

        "INVALID_TYPE_RANK"
    ],

    [

        "Organic advertisement position conflict",

        { advertisementPosition: "TOP" },

        "ORGANIC_ADVERTISEMENT_POSITION_CONFLICT"
    ],

    [

        "Invalid displayed URL",

        { displayedUrl: "javascript:alert(1)" },

        "INVALID_DISPLAYED_URL"
    ]
];

for (const [name, overrides, reason] of invalidCases) {

    test(name, () => {

        check(

            organic(overrides),

            "REJECTED_MATCH",

            reason
        );
    });
}

test("Advertisement organic rank conflict", () => {

    check(

        advertisement({ candidateOrganicRank: 1 }),

        "REJECTED_MATCH",

        "RANK_TYPE_CONFLICT"
    );
});

test("Invalid advertisement position", () => {

    check(

        advertisement({

            advertisementPosition: "UNKNOWN"

        }),

        "REJECTED_MATCH",

        "INVALID_ADVERTISEMENT_POSITION"
    );
});

test("Invalid target domain rejection", () => {

    assert.throws(() =>

        validateTargetMatch(

            organic(),

            "https://example.com/path"
        )
    );
});

test("Invalid match options rejection", () => {

    assert.throws(() =>

        validateTargetMatch(

            organic(),

            "example.com",

            { includeSubdomains: "true" }
        )
    );
});

test("Unknown match options rejection", () => {

    assert.throws(() =>

        validateTargetMatch(

            organic(),

            "example.com",

            { verified: true }
        )
    );
});

test("Verification flag isolation", () => {

    const result = check(

        organic({

            domainVerified: true,

            destinationUrlVerified: true,

            rankingVerified: true
        }),

        "CONSISTENT_MATCH",

        null
    );

    assert.equal(result.match.domainVerified, false);

    assert.equal(result.match.destinationUrlVerified, false);

    assert.equal(result.match.rankingVerified, false);
});

test("Original candidate preservation", () => {

    const input = organic();

    const before = JSON.stringify(input);

    validateTargetMatch(input, "example.com");

    assert.equal(JSON.stringify(input), before);
});

test("Immutable match output", () => {

    const result = validateTargetMatch(

        organic(),

        "example.com"
    );

    assert.ok(Object.isFrozen(result));

    assert.ok(Object.isFrozen(result.match));

    assert.ok(Object.isFrozen(result.evidence));

    assert.ok(Object.isFrozen(MATCH_STATUS));
});

const batch = validateTargetMatchCollection([

    advertisement(),

    organic(),

    unresolved({

        page: 2,

        candidatePageRank: 1,

        candidateGlobalRank: 3,

        candidateOrganicPageRank: 1,

        candidateOrganicRank: 2
    })

], "example.com");

test("Mixed match collection", () => {

    assert.equal(

        batch.status,

        "MATCH_EVIDENCE_INCOMPLETE"
    );

    assert.equal(batch.totalMatches, 3);
});

test("Independent match counts", () => {

    assert.equal(batch.organicMatches, 2);

    assert.equal(batch.advertisementMatches, 1);

    assert.equal(batch.consistentMatches, 2);

    assert.equal(batch.unresolvedMatches, 1);
});

test("Best organic match", () => {

    assert.equal(

        batch.bestOrganicMatch.candidateOrganicRank,

        1
    );
});

test("Best advertisement match", () => {

    assert.equal(

        batch.bestAdvertisementMatch
            .candidateAdvertisementRank,

        1
    );
});

test("Best combined match", () => {

    assert.equal(

        batch.bestCombinedMatch.type,

        "ADVERTISEMENT"
    );
});

test("Global match ordering", () => {

    assert.deepEqual(

        batch.matches.map(item => item.candidateGlobalRank),

        [1, 2, 3]
    );
});

test("Consistent collection", () => {

    const result = validateTargetMatchCollection([

        advertisement(),

        organic()

    ], "example.com");

    assert.equal(

        result.status,

        "MATCH_EVIDENCE_CONSISTENT"
    );
});

test("No match does not produce NOT_FOUND", () => {

    const result = validateTargetMatchCollection([

        organic()

    ], "other.com");

    assert.equal(result.status, "NO_CANDIDATE_MATCH");

    assert.equal(result.scanComplete, false);
});

test("Empty collection protection", () => {

    const result = validateTargetMatchCollection(

        [],

        "example.com"
    );

    assert.equal(result.status, "NO_CANDIDATE_MATCH");

    assert.equal(result.rankingVerified, false);
});

test("Duplicate rank suppression", () => {

    const result = validateTargetMatchCollection([

        organic(),

        organic()

    ], "example.com");

    assert.equal(result.status, "MATCH_VALIDATION_ERROR");

    assert.equal(

        result.reason,

        "DUPLICATE_OR_CONFLICTING_RANK"
    );

    assert.equal(result.totalMatches, null);

    assert.equal(result.matches.length, 0);
});

test("Rejected candidate suppression", () => {

    const result = validateTargetMatchCollection([

        advertisement(),

        organic({ siteUrl: "https://other.com" })

    ], "example.com");

    assert.equal(result.status, "MATCH_VALIDATION_ERROR");

    assert.equal(result.matches.length, 0);

    assert.equal(result.bestOrganicMatch, null);

    assert.equal(result.bestAdvertisementMatch, null);
});

test("Invalid collection rejection", () => {

    assert.throws(() =>

        validateTargetMatchCollection(null, "example.com")
    );
});

test("Collection verification protection", () => {

    assert.equal(batch.domainVerified, false);

    assert.equal(batch.destinationUrlsVerified, false);

    assert.equal(batch.rankingVerified, false);

    assert.equal(batch.scanComplete, false);

    assert.equal(batch.liveNavigationPerformed, false);
});

test("Immutable collection", () => {

    assert.ok(Object.isFrozen(batch));

    assert.ok(Object.isFrozen(batch.matches));

    assert.ok(Object.isFrozen(batch.diagnostics));

    assert.ok(Object.isFrozen(batch.matches[0]));
});

test("Duration measurement", () => {

    assert.ok(Number.isFinite(batch.durationMs));

    assert.ok(batch.durationMs >= 0);
});

let capacity;

test("Maximum match validation workload", () => {

    const candidates = [];

    let globalRank = 0;

    let organicRank = 0;

    let advertisementRank = 0;

    for (let page = 1; page <= 100; page++) {

        let organicPageRank = 0;

        let advertisementPageRank = 0;

        for (let position = 1; position <= 15; position++) {

            globalRank++;

            const isAd =

                position <= 3 || position >= 14;

            if (isAd) {

                advertisementRank++;

                advertisementPageRank++;

                candidates.push(advertisement({

                    page,

                    advertisementPosition:

                        position <= 3 ? "TOP" : "BOTTOM",

                    candidatePageRank: position,

                    candidateGlobalRank: globalRank,

                    candidateAdvertisementPageRank:

                        advertisementPageRank,

                    candidateAdvertisementRank:

                        advertisementRank
                }));

            } else {

                organicRank++;

                organicPageRank++;

                candidates.push(organic({

                    page,

                    candidatePageRank: position,

                    candidateGlobalRank: globalRank,

                    candidateOrganicPageRank:

                        organicPageRank,

                    candidateOrganicRank:

                        organicRank
                }));
            }
        }
    }

    const result = validateTargetMatchCollection(

        candidates,

        "example.com"
    );

    assert.equal(

        result.status,

        "MATCH_EVIDENCE_CONSISTENT"
    );

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.totalMatches, 1500);

    assert.equal(result.organicMatches, 1000);

    assert.equal(result.advertisementMatches, 500);

    assert.equal(result.rejectedMatches, 0);

    capacity = {

        pages: 100,

        totalCandidates: result.totalCandidates,

        totalMatches: result.totalMatches,

        organicMatches: result.organicMatches,

        advertisementMatches:

            result.advertisementMatches,

        durationMs: result.durationMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== MATCH VALIDATOR TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== VALIDATED MATCH RESULTS ===");

    console.table(

        batch.matches.map(item => ({

            page: item.page,

            combined: item.candidateGlobalRank,

            organic: item.candidateOrganicRank,

            advertisement: item.candidateAdvertisementRank,

            type: item.type,

            domain: item.domain,

            evidence: item.evidenceStatus
        }))
    );

    console.log("\n=== MATCH VALIDATOR REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        sample: {

            status: batch.status,

            totalCandidates: batch.totalCandidates,

            totalMatches: batch.totalMatches,

            organicMatches: batch.organicMatches,

            advertisementMatches:

                batch.advertisementMatches,

            consistentMatches:

                batch.consistentMatches,

            unresolvedMatches:

                batch.unresolvedMatches,

            bestOrganicRank:

                batch.bestOrganicMatch.candidateOrganicRank,

            bestAdvertisementRank:

                batch.bestAdvertisementMatch
                    .candidateAdvertisementRank
        },

        capacityTest: capacity,

        durationMs: Number(

            (performance.now() - started).toFixed(3)
        ),

        organicMatchValidation: true,

        advertisementMatchValidation: true,

        independentRankValidation: true,

        evidenceIntegration: true,

        duplicateRankProtection: true,

        rejectedCandidateSuppression: true,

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

        `\nMATCH VALIDATOR TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== MATCH VALIDATOR ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
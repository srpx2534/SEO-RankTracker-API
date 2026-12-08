"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    calculatePageRanks
} = require("../src/search/search.rank");

const {
    createPageEvidence,
    validatePageSequence
} = require("../src/search/search.page.validator");

const {
    createIntegratedSearchResult
} = require("../src/search/search.result.integration");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const request = {
    keyword: "integration test",
    targetDomain: "example.com",
    maxPages: 3
};

function createPage(page, specifications) {

    let organic = 0;
    let advertisement = 0;

    const results = specifications.map((spec, index) => {

        const isAd = spec.type === "ADVERTISEMENT";

        if (isAd) {
            advertisement++;
        } else {
            organic++;
        }

        const domain = spec.domain || "other.com";

        const siteUrl = spec.unresolved
            ? null
            : `https://${domain}/page-${page}-${index + 1}`;

        return {

            title: `Page ${page} Result ${index + 1}`,

            domain,

            displayedUrl: `https://${domain}`,

            siteUrl,

            rawGoogleHref: spec.unresolved
                ? `/goto?url=opaque-${page}-${index + 1}`
                : siteUrl,

            googleUrl: spec.unresolved
                ? `https://www.google.com/goto?url=opaque-${page}-${index + 1}`
                : null,

            destinationUrlSource: spec.unresolved
                ? null
                : "DIRECT_HTML_LINK",

            type: spec.type,

            isAdvertisement: isAd,

            advertisementPosition: isAd
                ? spec.position ?? null
                : null,

            candidatePageRank: index + 1,

            candidateOrganicPageRank: isAd
                ? null
                : organic,

            candidateAdvertisementPageRank: isAd
                ? advertisement
                : null,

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

        results
    });
}

function evidence(page, specifications, html = null) {

    const ranked = createPage(page, specifications);

    assert.equal(
        ranked.status,
        "CANDIDATE_RANKS_CALCULATED"
    );

    return createPageEvidence(
        ranked,
        html || `<html>Fixture page ${page}</html>`
    );
}

function organic(domain = "example.com", unresolved = false) {

    return {
        type: "ORGANIC",
        domain,
        unresolved
    };
}

function ad(
    domain = "example.com",
    position = "TOP",
    unresolved = false
) {

    return {
        type: "ADVERTISEMENT",
        domain,
        position,
        unresolved
    };
}

function fixtures() {

    return [

        evidence(1, [

            ad(),

            organic("other.com"),

            organic(),

            ad("other.com", "MIDDLE"),

            organic("www.example.com"),

            ad("example.com", "BOTTOM")
        ]),

        evidence(2, [

            organic("other.com"),

            organic("example.com", true),

            ad("example.com", "BOTTOM", true)
        ]),

        evidence(3, [

            ad("other.com"),

            organic("example.com"),

            organic("shop.example.com"),

            organic("example.com.other.com")
        ])
    ];
}

function integrate(
    entries,
    input = request,
    expectedPages = input.maxPages
) {

    const validation = validatePageSequence(
        entries,
        { expectedPages }
    );

    if (validation.status !== "PAGE_CONTENT_CHECKS_PASSED") {

        return Object.freeze({

            status: "PAGE_VALIDATION_ERROR",

            reason: validation.reason,

            result: null,

            rankingVerified: false
        });
    }

    const result = createIntegratedSearchResult(
        input,
        validation.ranking.results
    );

    return Object.freeze({

        status: result.status,

        reason: result.candidateReason,

        result,

        rankingVerified: false
    });
}

const entries = fixtures();

const sample = integrate(entries);

const result = sample.result;

test("Page ranking integration", () => {

    assert.equal(entries.length, 3);

    for (const entry of entries) {

        assert.equal(
            entry.page.status,
            "CANDIDATE_RANKS_CALCULATED"
        );
    }
});

test("Page content validation integration", () => {

    const output = validatePageSequence(
        entries,
        { expectedPages: 3 }
    );

    assert.equal(
        output.status,
        "PAGE_CONTENT_CHECKS_PASSED"
    );
});

test("Integrated result status", () => {

    assert.equal(sample.status, "INCOMPLETE");
});

test("Candidate evidence status", () => {

    assert.equal(
        result.candidateStatus,
        "MATCH_EVIDENCE_INCOMPLETE"
    );
});

test("Observed page count", () => {

    assert.equal(result.candidatePagesObserved, 3);
});

test("Observed result count", () => {

    assert.equal(result.candidateResultsObserved, 13);
});

test("Observed organic count", () => {

    assert.equal(
        result.candidateOrganicResultsObserved,
        8
    );
});

test("Observed advertisement count", () => {

    assert.equal(
        result.candidateAdvertisementResultsObserved,
        5
    );
});

test("Total target match count", () => {

    assert.equal(result.candidateMatchCount, 7);
});

test("Organic target match count", () => {

    assert.equal(result.candidateOrganicMatchCount, 4);
});

test("Advertisement target match count", () => {

    assert.equal(
        result.candidateAdvertisementMatchCount,
        3
    );
});

test("Combined match rank accuracy", () => {

    assert.deepEqual(

        result.candidateMatches.map(
            item => item.candidateGlobalRank
        ),

        [1, 3, 5, 6, 8, 9, 11]
    );
});

test("Organic match rank accuracy", () => {

    assert.deepEqual(

        result.candidateOrganicMatches.map(
            item => item.candidateOrganicRank
        ),

        [2, 3, 5, 6]
    );
});

test("Advertisement match rank accuracy", () => {

    assert.deepEqual(

        result.candidateAdvertisementMatches.map(
            item => item.candidateAdvertisementRank
        ),

        [1, 3, 4]
    );
});

test("Best organic rank", () => {

    assert.equal(
        result.bestOrganicCandidate.candidateOrganicRank,
        2
    );
});

test("Best advertisement rank", () => {

    assert.equal(
        result.bestAdvertisementCandidate
            .candidateAdvertisementRank,
        1
    );
});

test("Best combined rank", () => {

    assert.equal(
        result.bestCombinedCandidate.candidateGlobalRank,
        1
    );
});

test("Best organic page rank", () => {

    assert.equal(
        result.bestOrganicCandidate
            .candidateOrganicPageRank,
        2
    );
});

test("Best organic page number", () => {

    assert.equal(
        result.bestOrganicCandidate.page,
        1
    );
});

test("WWW domain equivalence", () => {

    assert.ok(

        result.candidateMatches.some(
            item => item.domain === "www.example.com"
        )
    );
});

test("Default subdomain exclusion", () => {

    assert.ok(

        !result.candidateMatches.some(
            item => item.domain === "shop.example.com"
        )
    );
});

test("Optional subdomain inclusion", () => {

    const output = integrate(entries, {

        ...request,

        includeSubdomains: true
    });

    assert.equal(
        output.result.candidateMatchCount,
        8
    );
});

test("Deceptive domain exclusion", () => {

    const output = integrate(entries, {

        ...request,

        includeSubdomains: true
    });

    assert.ok(

        !output.result.candidateMatches.some(
            item => item.domain === "example.com.other.com"
        )
    );
});

test("Unresolved organic destination", () => {

    const match = result.candidateOrganicMatches.find(
        item => item.page === 2
    );

    assert.equal(match.siteUrl, null);

    assert.equal(
        match.evidenceStatus,
        "DISPLAYED_DOMAIN_ONLY"
    );
});

test("Unresolved advertisement destination", () => {

    const match = result.candidateAdvertisementMatches.find(
        item => item.page === 2
    );

    assert.equal(match.siteUrl, null);

    assert.equal(
        match.evidenceStatus,
        "DISPLAYED_DOMAIN_ONLY"
    );
});

test("Google URL preservation", () => {

    const match = result.candidateOrganicMatches.find(
        item => item.page === 2
    );

    assert.equal(
        match.googleUrl,
        "https://www.google.com/goto?url=opaque-2-2"
    );
});

test("Direct destination preservation", () => {

    assert.equal(
        result.bestOrganicCandidate.siteUrl,
        "https://example.com/page-1-3"
    );
});

test("Top advertisement position", () => {

    assert.equal(
        result.bestAdvertisementCandidate
            .advertisementPosition,
        "TOP"
    );
});

test("Bottom advertisement position", () => {

    assert.equal(
        result.candidateAdvertisementMatches[1]
            .advertisementPosition,
        "BOTTOM"
    );
});

test("Middle advertisement position", () => {

    const output = integrate(
        [
            evidence(1, [
                organic(),
                ad("example.com", "MIDDLE"),
                organic()
            ])
        ],
        {
            ...request,
            maxPages: 1
        }
    );

    assert.equal(
        output.result.bestAdvertisementCandidate
            .advertisementPosition,
        "MIDDLE"
    );
});

test("Organic advertisement rank isolation", () => {

    for (const item of result.candidateOrganicMatches) {

        assert.equal(
            item.candidateAdvertisementRank,
            null
        );
    }
});

test("Advertisement organic rank isolation", () => {

    for (const item of result.candidateAdvertisementMatches) {

        assert.equal(
            item.candidateOrganicRank,
            null
        );
    }
});

test("Missing final page suppression", () => {

    const output = integrate(entries.slice(0, 2));

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Missing intermediate page suppression", () => {

    const output = integrate(
        [entries[0], entries[2]],
        request,
        2
    );

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Reversed page suppression", () => {

    const output = integrate([...entries].reverse());

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Repeated page number suppression", () => {

    const output = integrate(
        [entries[0], entries[0], entries[2]]
    );

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Duplicate HTML suppression", () => {

    const output = integrate([

        entries[0],

        {
            ...entries[1],
            htmlHash: entries[0].htmlHash
        },

        entries[2]
    ]);

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.reason, "DUPLICATE_HTML");

    assert.equal(output.result, null);
});

test("Modified fingerprint suppression", () => {

    const output = integrate([

        entries[0],

        {
            ...entries[1],

            fingerprint: {
                ...entries[1].fingerprint,
                contentHash: "0".repeat(64)
            }
        },

        entries[2]
    ]);

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.reason, "FINGERPRINT_CONFLICT");

    assert.equal(output.result, null);
});

test("Invalid HTML hash suppression", () => {

    const output = integrate([

        entries[0],

        {
            ...entries[1],
            htmlHash: "invalid"
        },

        entries[2]
    ]);

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Empty page collection suppression", () => {

    const output = integrate([]);

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Unexpected page count suppression", () => {

    const output = integrate(entries, request, 2);

    assert.equal(output.status, "PAGE_VALIDATION_ERROR");

    assert.equal(output.result, null);
});

test("Destination conflict suppression", () => {

    const validation = validatePageSequence(
        entries,
        { expectedPages: 3 }
    );

    const candidates = validation.ranking.results.map(
        item => ({ ...item })
    );

    candidates[0].siteUrl = "https://other.com/";

    const output = createIntegratedSearchResult(
        request,
        candidates
    );

    assert.equal(output.status, "PARSE_ERROR");

    assert.equal(output.candidateMatches.length, 0);

    assert.equal(output.bestCombinedCandidate, null);
});

test("Combined rank conflict suppression", () => {

    const validation = validatePageSequence(
        entries,
        { expectedPages: 3 }
    );

    const candidates = validation.ranking.results.map(
        item => ({ ...item })
    );

    candidates[1].candidateGlobalRank = 1;

    const output = createIntegratedSearchResult(
        request,
        candidates
    );

    assert.equal(output.status, "PARSE_ERROR");

    assert.equal(output.candidateMatches.length, 0);
});

test("No target match protection", () => {

    const output = integrate(entries, {

        ...request,

        targetDomain: "missing.example.net"
    });

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(
        output.result.candidateStatus,
        "NO_CANDIDATE_MATCH"
    );

    assert.equal(output.result.candidateMatchCount, 0);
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

test("Domain verification isolation", () => {

    assert.equal(result.domainVerified, false);
});

test("Destination verification isolation", () => {

    assert.equal(result.destinationUrlsVerified, false);
});

test("Ranking verification isolation", () => {

    assert.equal(result.rankingVerified, false);
});

test("Page sequence verification isolation", () => {

    assert.equal(result.pageSequenceVerified, false);
});

test("Scan completion isolation", () => {

    assert.equal(result.scanComplete, false);

    assert.equal(result.endOfResultsVerified, false);
});

test("Live navigation isolation", () => {

    assert.equal(result.liveNavigationPerformed, false);
});

test("Original input preservation", () => {

    const before = JSON.stringify(entries);

    integrate(entries);

    assert.equal(JSON.stringify(entries), before);
});

test("Immutable result output", () => {

    assert.ok(Object.isFrozen(result));

    assert.ok(Object.isFrozen(result.candidateMatches));

    assert.ok(Object.isFrozen(result.candidateMatches[0]));
});

test("Deterministic match calculation", () => {

    const second = integrate(entries);

    assert.deepEqual(

        second.result.candidateMatches,

        result.candidateMatches
    );
});

test("Integration duration measurement", () => {

    assert.ok(
        Number.isFinite(result.integrationDurationMs)
    );

    assert.ok(result.integrationDurationMs >= 0);
});

let capacity = null;

test("Maximum integrated validation workload", () => {

    const pages = [];

    for (let page = 1; page <= 100; page++) {

        const specifications = [];

        for (let position = 1; position <= 15; position++) {

            if (position <= 3 || position >= 14) {

                specifications.push(

                    ad(

                        "example.com",

                        position <= 3 ? "TOP" : "BOTTOM"
                    )
                );

            } else {

                specifications.push(organic());
            }
        }

        pages.push(evidence(page, specifications));
    }

    const workloadStarted = performance.now();

    const output = integrate(

        pages,

        {
            ...request,
            maxPages: 100
        }
    );

    const durationMs = Number(
        (performance.now() - workloadStarted).toFixed(3)
    );

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(
        output.result.candidatePagesObserved,
        100
    );

    assert.equal(
        output.result.candidateResultsObserved,
        1500
    );

    assert.equal(
        output.result.candidateOrganicMatchCount,
        1000
    );

    assert.equal(
        output.result.candidateAdvertisementMatchCount,
        500
    );

    capacity = {

        pages: 100,

        totalCandidates: 1500,

        organicMatches: 1000,

        advertisementMatches: 500,

        durationMs
    };
});

test("Repeated integrated validation workload", () => {

    for (let iteration = 0; iteration < 100; iteration++) {

        const output = integrate(entries);

        assert.equal(
            output.result.candidateMatchCount,
            7
        );

        assert.equal(output.rankingVerified, false);
    }
});

let passed = 0;

const failures = [];

for (const item of tests) {

    try {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);

    } catch (error) {

        failures.push({

            name: item.name,

            message: error.message
        });

        console.error(`[FAIL] ${item.name}`);

        console.error(error.stack);
    }
}

const report = {

    status: failures.length === 0
        ? "SUCCESS"
        : "FAILED",

    tests: {

        total: tests.length,

        passed,

        failed: failures.length
    },

    capacityTest: capacity,

    durationMs: Number(
        (performance.now() - started).toFixed(3)
    ),

    domainVerified: false,

    destinationUrlsVerified: false,

    rankingVerified: false,

    scanComplete: false,

    syntheticData: true,

    browserLaunches: 0,

    googleRequests: 0,

    advertisementClicks: 0,

    failures
};

console.log(
    "COMPACT_REPORT=" + JSON.stringify(report)
);

console.log(
    `VALIDATION INTEGRATION TEST: ${passed}/${tests.length} ${report.status}`
);

if (failures.length > 0) {

    process.exitCode = 1;
}
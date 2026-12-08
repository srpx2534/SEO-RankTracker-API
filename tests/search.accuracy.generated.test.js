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
    canonicalDomain,
    equivalentDomains,
    validateCandidateDomain
} = require("../src/search/search.domain.validator");

const O = "ORGANIC";
const A = "ADVERTISEMENT";

const started = performance.now();

let passed = 0;
let failed = 0;

const metrics = {
    rankScenarios: 0,
    domainScenarios: 0,
    generatedPages: 0,
    generatedCandidates: 0,
    organicCandidates: 0,
    advertisementCandidates: 0,
    incorrectRanks: 0,
    incorrectDomainMatches: 0
};

function test(name, operation) {

    try {

        operation();

        passed++;

        console.log(`[OK] ${name}`);

    } catch (error) {

        failed++;

        console.error(
            `[FAIL] ${name}: ${error.stack}`
        );
    }
}

// Reproducible generated test data.

let seed = 20261208;

function randomInt(max) {

    seed = (
        Math.imul(seed, 1664525) + 1013904223
    ) >>> 0;

    return seed % max;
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

// Independent expected rank calculation.
// Does not call the production rank functions.

function expectedRanks(layout) {

    const expected = [];

    let global = 0;
    let organic = 0;
    let advertisement = 0;

    layout.forEach((types, pageIndex) => {

        let localOrganic = 0;
        let localAdvertisement = 0;

        types.forEach((type, index) => {

            global++;

            if (type === O) {

                organic++;
                localOrganic++;

            } else {

                advertisement++;
                localAdvertisement++;
            }

            expected.push({

                page: pageIndex + 1,

                candidatePageRank: index + 1,

                candidateGlobalRank: global,

                candidateOrganicRank:
                    type === O ? organic : null,

                candidateAdvertisementRank:
                    type === A ? advertisement : null,

                candidateOrganicPageRank:
                    type === O ? localOrganic : null,

                candidateAdvertisementPageRank:
                    type === A ? localAdvertisement : null
            });
        });
    });

    return {
        expected,
        organic,
        advertisement
    };
}

function verifyLayout(layout) {

    const expected = expectedRanks(layout);

    const pages = layout.map(
        (types, index) => fixture(index + 1, types)
    );

    const result = calculateGlobalRanks(pages);

    assert.equal(
        result.status,
        "GLOBAL_CANDIDATE_RANKS_CALCULATED"
    );

    assert.equal(result.rankingVerified, false);

    assert.equal(result.pagesScanned, layout.length);

    assert.equal(
        result.totalCandidates,
        expected.expected.length
    );

    assert.equal(
        result.organicCandidates,
        expected.organic
    );

    assert.equal(
        result.advertisementCandidates,
        expected.advertisement
    );

    assert.equal(
        result.results.length,
        expected.expected.length
    );

    for (let i = 0; i < result.results.length; i++) {

        const actual = result.results[i];
        const reference = expected.expected[i];

        for (const key of Object.keys(reference)) {

            assert.equal(
                actual[key],
                reference[key],
                `Candidate ${i}; field ${key}`
            );
        }

        assert.equal(actual.domainVerified, false);
        assert.equal(actual.destinationUrlVerified, false);
    }

    return result;
}

test("Variable page sizes", () => {

    const result = verifyLayout([

        [A, O, O, A],

        [O, O, O, O, O],

        [A, A, O],

        [O, A, O, A, O]
    ]);

    const organic = result.results.filter(
        item => !item.isAdvertisement
    );

    assert.equal(organic[2].page, 2);
    assert.equal(organic[2].candidateOrganicRank, 3);
    assert.equal(organic[7].page, 3);
    assert.equal(organic[7].candidateOrganicRank, 8);
});

test("Advertisement-only page does not advance organic rank", () => {

    const result = verifyLayout([

        [O, O],

        [A, A, A],

        [A, O, O]
    ]);

    const thirdPageOrganic = result.results.find(
        item =>
            item.page === 3 &&
            !item.isAdvertisement
    );

    assert.equal(
        thirdPageOrganic.candidateOrganicRank,
        3
    );

    assert.equal(
        thirdPageOrganic.candidateOrganicPageRank,
        1
    );
});

test("Same domain in advertisements and organic results", () => {

    const result = verifyLayout([
        [A, O, A, O],
        [A, O]
    ]);

    assert.ok(
        result.results.every(
            item => item.domain === "example.com"
        )
    );

    assert.deepEqual(

        result.results
            .filter(item => !item.isAdvertisement)
            .map(item => item.candidateOrganicRank),

        [1, 2, 3]
    );

    assert.ok(
        result.results
            .filter(item => item.isAdvertisement)
            .every(item => item.candidateOrganicRank === null)
    );
});

test("1000 generated ranking scenarios", () => {

    for (let scenario = 0; scenario < 1000; scenario++) {

        const pageCount = 1 + randomInt(10);

        const layout = [];

        for (let page = 0; page < pageCount; page++) {

            const count = 1 + randomInt(20);

            const types = [];

            for (let index = 0; index < count; index++) {

                types.push(
                    randomInt(5) < 2 ? A : O
                );
            }

            layout.push(types);
        }

        try {

            const result = verifyLayout(layout);

            metrics.rankScenarios++;

            metrics.generatedPages += layout.length;

            metrics.generatedCandidates +=
                result.totalCandidates;

            metrics.organicCandidates +=
                result.organicCandidates;

            metrics.advertisementCandidates +=
                result.advertisementCandidates;

        } catch (error) {

            metrics.incorrectRanks++;

            throw new Error(
                `Scenario ${scenario}: ${error.message}`,
                { cause: error }
            );
        }
    }

    assert.equal(metrics.rankScenarios, 1000);

    assert.equal(
        metrics.generatedCandidates,
        metrics.organicCandidates +
        metrics.advertisementCandidates
    );
});

test("Domain normalization and international names", () => {

    assert.equal(
        canonicalDomain("EXAMPLE.COM."),
        "example.com"
    );

    assert.equal(
        canonicalDomain("bücher.de"),
        "xn--bcher-kva.de"
    );

    assert.equal(
        equivalentDomains(
            "bücher.de",
            "xn--bcher-kva.de"
        ),
        true
    );

    assert.equal(
        equivalentDomains(
            "example.com",
            "www.example.com",
            false
        ),
        false
    );
});

test("1000 generated domain isolation scenarios", () => {

    for (let i = 0; i < 1000; i++) {

        const domain = `company-${i}.example.com`;

        const comparisons = [

            [domain, true],

            [domain.toUpperCase(), true],

            [`www.${domain}`, true],

            [`${domain}.other.com`, false],

            [`fake-${domain}`, false],

            [`blog.${domain}`, false],

            [`company-${i}.example.net`, false]
        ];

        for (const [candidate, expected] of comparisons) {

            const actual = equivalentDomains(
                domain,
                candidate
            );

            if (actual !== expected) {

                metrics.incorrectDomainMatches++;

                assert.equal(
                    actual,
                    expected,
                    `${domain} / ${candidate}`
                );
            }
        }

        metrics.domainScenarios++;
    }

    assert.equal(metrics.domainScenarios, 1000);
});

test("Destination domain conflict cannot become verified", () => {

    const result = validateCandidateDomain({

        title: "Local fixture",

        domain: "example.com",

        displayedUrl: "https://example.com",

        siteUrl: "https://example.com.other.com",

        type: O
    });

    assert.equal(result.status, "CONFLICT");
    assert.equal(result.domainVerified, false);
    assert.equal(result.destinationUrlVerified, false);
    assert.equal(result.rankingVerified, false);
});

test("Unresolved destination remains unverified", () => {

    const result = validateCandidateDomain({

        title: "Local fixture",

        domain: "example.com",

        displayedUrl: "https://example.com",

        siteUrl: null,

        type: O
    });

    assert.equal(result.status, "UNRESOLVED");
    assert.equal(result.domainVerified, false);
    assert.equal(result.destinationUrlVerified, false);
    assert.equal(result.rankingVerified, false);
});

console.log(
    "CAPACITY_JSON=" + JSON.stringify({

        ...metrics,

        domainComparisons:
            metrics.domainScenarios * 7,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),

        generatedDataOnly: true,

        liveGoogleNavigation: false,

        rankingVerified: false
    })
);

console.log(`TOTAL_PASSED=${passed}`);
console.log(`TOTAL_FAILED=${failed}`);

if (passed !== 8 || failed !== 0) {

    process.exitCode = 1;
}
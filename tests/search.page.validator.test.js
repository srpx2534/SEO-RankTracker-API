"use strict";

const assert = require("node:assert/strict");

const {
    calculatePageRanks
} = require("../src/search/search.rank");

const {
    createPageFingerprint,
    createPageEvidence,
    validatePageSequence
} = require("../src/search/search.page.validator");

const O = "ORGANIC";
const A = "ADVERTISEMENT";

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

function fixture(page, types, label = `Page ${page}`) {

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

            title: `${label} Result ${index + 1}`,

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

            advertisementPosition:
                isAdvertisement ? "TOP" : null,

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

function evidence(page, types, label, html) {

    return createPageEvidence(

        fixture(page, types, label),

        html ?? `<html>Page ${page}</html>`
    );
}

function validate(entries, expectedPages = entries.length) {

    return validatePageSequence(
        entries,
        { expectedPages }
    );
}

function assertFailure(
    result,
    reason,
    failedPage = null,
    duplicateOfPage = null
) {

    assert.equal(
        result.status,
        "PAGE_VALIDATION_ERROR"
    );

    assert.equal(result.reason, reason);

    assert.equal(result.failedPage, failedPage);

    assert.equal(
        result.duplicateOfPage,
        duplicateOfPage
    );

    assert.equal(result.ranking, null);

    assert.equal(result.validatedPages, null);

    assert.equal(result.contentChecksPassed, false);

    assert.equal(result.rankingVerified, false);

    assert.equal(result.pageSequenceVerified, false);
}

const entries = [

    evidence(1, [A, O, O]),

    evidence(2, [O, O, O, A]),

    evidence(3, [A, O, O, A])
];

const report = validate(entries);

test("Valid three page collection", () => {

    assert.equal(
        report.status,
        "PAGE_CONTENT_CHECKS_PASSED"
    );

    assert.equal(report.validatedPages, 3);

    assert.equal(report.contentChecksPassed, true);
});

test("Global rank integration", () => {

    assert.equal(report.ranking.totalCandidates, 11);

    assert.equal(report.ranking.organicCandidates, 7);

    assert.equal(
        report.ranking.advertisementCandidates,
        4
    );
});

test("Single page validation", () => {

    assert.equal(
        validate([entries[0]]).validatedPages,
        1
    );
});

test("SHA256 HTML fingerprint", () => {

    assert.match(
        entries[0].htmlHash,
        /^[a-f0-9]{64}$/
    );
});

test("SHA256 result fingerprint", () => {

    assert.match(
        entries[0].fingerprint.contentHash,
        /^[a-f0-9]{64}$/
    );
});

test("Deterministic fingerprint", () => {

    assert.deepEqual(

        createPageFingerprint(entries[0].page),

        createPageFingerprint(entries[0].page)
    );
});

test("Missing final page protection", () => {

    assertFailure(

        validate(entries.slice(0, 2), 3),

        "MISSING_PAGES"
    );
});

test("Missing intermediate page protection", () => {

    assertFailure(

        validate([entries[0], entries[2]], 2),

        "PAGE_SEQUENCE_CONFLICT",

        2
    );
});

test("Missing first page protection", () => {

    assertFailure(

        validate([entries[1]], 1),

        "PAGE_SEQUENCE_CONFLICT",

        1
    );
});

test("Unexpected page count protection", () => {

    assertFailure(

        validate(entries, 2),

        "UNEXPECTED_PAGE_COUNT"
    );
});

test("Repeated page number protection", () => {

    assertFailure(

        validate([entries[0], entries[0]]),

        "PAGE_SEQUENCE_CONFLICT",

        2
    );
});

test("Reversed page sequence protection", () => {

    assertFailure(

        validate([...entries].reverse()),

        "PAGE_SEQUENCE_CONFLICT",

        1
    );
});

test("Duplicate HTML protection", () => {

    const input = [

        evidence(1, [O], "First", "<html>same</html>"),

        evidence(2, [O], "Second", "<html>same</html>")
    ];

    assertFailure(

        validate(input),

        "DUPLICATE_HTML",

        2,

        1
    );
});

test("Duplicate result content protection", () => {

    const input = [

        evidence(1, [A, O, O], "Same"),

        evidence(2, [A, O, O], "Same")
    ];

    assertFailure(

        validate(input),

        "DUPLICATE_RESULT_CONTENT",

        2,

        1
    );
});

test("Non-adjacent duplicate page protection", () => {

    const input = [

        evidence(1, [O, O], "Same"),

        evidence(2, [O, O], "Different"),

        evidence(3, [O, O], "Same")
    ];

    assertFailure(

        validate(input),

        "DUPLICATE_RESULT_CONTENT",

        3,

        1
    );
});

test("Changed advertisement duplicate protection", () => {

    const first = fixture(1, [A, O, O], "Same");

    const second = structuredClone(
        fixture(2, [A, O, O], "Same")
    );

    second.results[0].title = "Different advertisement";

    assertFailure(

        validate([

            createPageEvidence(first, "<html>1</html>"),

            createPageEvidence(second, "<html>2</html>")
        ]),

        "DUPLICATE_ORGANIC_CONTENT",

        2,

        1
    );
});

test("Changed Google URL duplicate protection", () => {

    const first = structuredClone(
        fixture(1, [O], "Same")
    );

    const second = structuredClone(
        fixture(2, [O], "Same")
    );

    first.results[0].googleUrl =
        "https://www.google.com/goto?url=one";

    second.results[0].googleUrl =
        "https://www.google.com/goto?url=two";

    assertFailure(

        validate([

            createPageEvidence(first, "<html>1</html>"),

            createPageEvidence(second, "<html>2</html>")
        ]),

        "DUPLICATE_RESULT_CONTENT",

        2,

        1
    );
});

test("Changed destination semantic protection", () => {

    const first = structuredClone(
        fixture(1, [O], "Same")
    );

    const second = structuredClone(
        fixture(2, [O], "Same")
    );

    first.results[0].siteUrl =
        "https://example.com/one";

    second.results[0].siteUrl =
        "https://example.com/two";

    assertFailure(

        validate([

            createPageEvidence(first, "<html>1</html>"),

            createPageEvidence(second, "<html>2</html>")
        ]),

        "DUPLICATE_SEMANTIC_CONTENT",

        2,

        1
    );
});

test("Whitespace normalization", () => {

    const first = fixture(1, [O], "Same title");

    const second = fixture(2, [O], "Same   title");

    assert.equal(

        createPageFingerprint(first).contentHash,

        createPageFingerprint(second).contentHash
    );
});

test("Case normalization", () => {

    const first = fixture(1, [O], "SAME TITLE");

    const second = fixture(2, [O], "same title");

    assert.equal(

        createPageFingerprint(first).contentHash,

        createPageFingerprint(second).contentHash
    );
});

test("Unicode normalization", () => {

    const first = fixture(1, [O], "\u00e9");

    const second = fixture(2, [O], "e\u0301");

    assert.equal(

        createPageFingerprint(first).contentHash,

        createPageFingerprint(second).contentHash
    );
});

test("Repeated domain preservation", () => {

    assert.equal(report.ranking.results.length, 11);

    assert.ok(

        report.ranking.results.every(
            item => item.domain === "example.com"
        )
    );
});

test("Different result titles support", () => {

    assert.equal(

        validate([

            evidence(1, [O], "First"),

            evidence(2, [O], "Second")

        ]).contentChecksPassed,

        true
    );
});

test("Partial result overlap support", () => {

    const first = fixture(1, [O, O], "Same");

    const second = structuredClone(
        fixture(2, [O, O], "Same")
    );

    second.results[1].title = "Different title";

    assert.equal(

        validate([

            createPageEvidence(first, "<html>1</html>"),

            createPageEvidence(second, "<html>2</html>")

        ]).contentChecksPassed,

        true
    );
});

test("Organic-only page support", () => {

    assert.equal(

        validate([evidence(1, [O, O])])
            .contentChecksPassed,

        true
    );
});

test("Advertisement-only page support", () => {

    assert.equal(

        validate([evidence(1, [A, A])])
            .contentChecksPassed,

        true
    );
});

test("Empty organic fingerprint isolation", () => {

    const input = [

        evidence(1, [A], "First"),

        evidence(2, [A], "Second")
    ];

    assert.equal(input[0].fingerprint.organicHash, null);

    assert.equal(input[1].fingerprint.organicHash, null);

    assert.equal(
        validate(input).contentChecksPassed,
        true
    );
});

test("Repeated advertisement-only content protection", () => {

    assertFailure(

        validate([

            evidence(1, [A], "Same"),

            evidence(2, [A], "Same")
        ]),

        "DUPLICATE_RESULT_CONTENT",

        2,

        1
    );
});

test("Invalid evidence protection", () => {

    assertFailure(

        validate([null], 1),

        "INVALID_PAGE_EVIDENCE",

        1
    );
});

test("Invalid HTML hash protection", () => {

    const input = structuredClone(entries);

    input[1].htmlHash = "invalid";

    assertFailure(

        validate(input),

        "INVALID_HTML_HASH",

        2
    );
});

test("Missing fingerprint protection", () => {

    const input = structuredClone(entries);

    delete input[1].fingerprint;

    assertFailure(

        validate(input),

        "FINGERPRINT_CONFLICT",

        2
    );
});

test("Fingerprint modification protection", () => {

    const input = structuredClone(entries);

    input[1].fingerprint.contentHash =
        "0".repeat(64);

    assertFailure(

        validate(input),

        "FINGERPRINT_CONFLICT",

        2
    );
});

test("Result modification protection", () => {

    const input = structuredClone(entries);

    input[1].page.results[0].title =
        "Modified title";

    assertFailure(

        validate(input),

        "FINGERPRINT_CONFLICT",

        2
    );
});

test("Failed page propagation", () => {

    const input = structuredClone(entries);

    input[1].page.status = "PARSE_ERROR";

    assertFailure(

        validate(input),

        "INVALID_PAGE_STATUS",

        2
    );
});

test("Invalid local rank propagation", () => {

    const input = structuredClone(entries);

    input[1].page.results[0].candidatePageRank = 99;

    assertFailure(

        validate(input),

        "RANK_CONFLICT",

        2
    );
});

test("Empty collection protection", () => {

    assertFailure(

        validate([], 1),

        "MISSING_PAGES"
    );
});

test("Invalid expected page count protection", () => {

    for (const count of [
        undefined, null, 0, -1, 101, 1.5, "3"
    ]) {

        assert.throws(() =>

            validatePageSequence(
                entries,
                { expectedPages: count }
            )
        );
    }
});

test("Invalid collection protection", () => {

    for (const input of [null, {}, "invalid"]) {

        assert.throws(() =>
            validatePageSequence(
                input,
                { expectedPages: 1 }
            )
        );
    }
});

test("Invalid HTML evidence protection", () => {

    for (const html of [null, "", " ", 123]) {

        assert.throws(() =>
            createPageEvidence(entries[0].page, html)
        );
    }
});

test("Invalid result fingerprint protection", () => {

    for (const page of [null, {}, { results: [] }]) {

        assert.throws(() =>
            createPageFingerprint(page)
        );
    }
});

test("Original input preservation", () => {

    const before = JSON.stringify(entries);

    validate(entries);

    assert.equal(
        JSON.stringify(entries),
        before
    );
});

test("Immutable validation result", () => {

    assert.ok(Object.isFrozen(report));

    assert.ok(Object.isFrozen(report.ranking));

    assert.ok(Object.isFrozen(entries[0]));

    assert.ok(
        Object.isFrozen(entries[0].fingerprint)
    );
});

test("Unverified ranking preservation", () => {

    assert.equal(report.rankingVerified, false);

    assert.equal(report.pageSequenceVerified, false);

    assert.equal(report.ranking.rankingVerified, false);
});

test("Partial ranking suppression", () => {

    const input = [

        evidence(1, [O], "First"),

        evidence(2, [O], "Second"),

        evidence(3, [O], "First")
    ];

    const result = validate(input);

    assert.equal(result.ranking, null);

    assert.equal(result.validatedPages, null);
});

test("Duration measurement", () => {

    assert.ok(

        Number.isFinite(report.durationMs) &&

        report.durationMs >= 0
    );
});

let capacityReport;

test("Maximum supported page capacity", () => {

    const input = Array.from(
        { length: 100 },
        (_, index) => evidence(
            index + 1,
            [
                A, A, A,
                ...Array(10).fill(O),
                A, A
            ]
        )
    );

    const result = validate(input);

    assert.equal(
        result.status,
        "PAGE_CONTENT_CHECKS_PASSED"
    );

    assert.equal(result.validatedPages, 100);

    assert.equal(
        result.ranking.totalCandidates,
        1500
    );

    assert.equal(
        result.ranking.organicCandidates,
        1000
    );

    assert.equal(
        result.ranking.advertisementCandidates,
        500
    );

    capacityReport = {

        pages: result.validatedPages,

        totalCandidates:
            result.ranking.totalCandidates,

        organicCandidates:
            result.ranking.organicCandidates,

        advertisementCandidates:
            result.ranking.advertisementCandidates,

        validationMs: result.durationMs
    };
});

test("Duplicate detection at maximum capacity", () => {

    const input = Array.from(
        { length: 100 },
        (_, index) => evidence(
            index + 1,
            [O, O]
        )
    );

    input[99] = evidence(
        100,
        [O, O],
        "Page 1"
    );

    assertFailure(

        validate(input),

        "DUPLICATE_RESULT_CONTENT",

        100,

        1
    );
});

function run() {

    let passed = 0;

    console.log("\n=== PAGE VALIDATOR TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== PAGE VALIDATION REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        expectedPages: report.expectedPages,

        receivedPages: report.receivedPages,

        validatedPages: report.validatedPages,

        totalCandidates:
            report.ranking.totalCandidates,

        organicCandidates:
            report.ranking.organicCandidates,

        advertisementCandidates:
            report.ranking.advertisementCandidates,

        durationMs: report.durationMs,

        duplicateHtmlDetection: true,

        duplicateResultDetection: true,

        duplicateOrganicDetection: true,

        missingPageDetection: true,

        fingerprintIntegrityChecks: true,

        partialRankingProtection: true,

        contentChecksPassed:
            report.contentChecksPassed,

        capacityTest: capacityReport,

        rankingVerified: false,

        pageSequenceVerified: false,

        realMultiPageHtmlVerified: false,

        syntheticPages: true,

        browserLaunches: 0,

        googleRequests: 0

    }, null, 4));

    console.log(
        `\nPAGE VALIDATOR TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== PAGE VALIDATOR ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
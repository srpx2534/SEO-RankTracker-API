"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const {
    SERVICE_LIMITS,
    validatePageInputs,
    createSearchService
} = require("../src/search/search.service");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const request = Object.freeze({
    keyword: "service test",
    targetDomain: "example.com",
    maxPages: 10
});

const browserPage = {
    evaluate() {
        throw new Error("Unexpected browser evaluation.");
    }
};

function page(number = 1, overrides = {}) {

    return {
        page: number,
        html: `<html>Local page ${number}</html>`,
        httpStatus: 200,
        finalUrl:
            "https://www.google.com/search?q=local-test",
        captchaDetected: false,
        consentDetected: false,
        accessDeniedDetected: false,
        rateLimitDetected: false,
        resultsStructureRecognized: true,
        emptyResultsRecognized: false,
        ...overrides
    };
}

function candidate(
    number,
    index,
    type,
    domain,
    combinedRank,
    typeRank
) {

    const url = `https://${domain}/p${number}-${index}`;

    return {
        title: `Result ${number}-${index}`,
        domain,
        displayedHost: domain,
        displayedUrl: url,
        domainSource: "DISPLAYED_URL",
        domainVerified: false,
        siteUrl: url,
        googleUrl: null,
        rawGoogleHref: url,
        destinationUrlSource: "DIRECT_HTML_LINK",
        destinationUrlExtracted: true,
        destinationHostMatchesDisplay: true,
        destinationUrlVerified: false,
        type,
        isAdvertisement: type === "ADVERTISEMENT",
        advertisementPosition:
            type === "ADVERTISEMENT" ? "TOP" : null,
        candidateOrder: combinedRank,
        candidatePageRank: combinedRank,
        candidateOrganicPageRank:
            type === "ORGANIC" ? typeRank : null,
        candidateAdvertisementPageRank:
            type === "ADVERTISEMENT" ? typeRank : null,
        rankingVerified: false
    };
}

function parsedPage(number) {

    const results = [
        candidate(
            number, 1,
            "ADVERTISEMENT",
            "example.com", 1, 1
        ),
        candidate(
            number, 2,
            "ORGANIC",
            "example.com", 2, 1
        ),
        candidate(
            number, 3,
            "ORGANIC",
            "other.example", 3, 2
        )
    ];

    return {
        status: "CANDIDATES_EXTRACTED",
        stage: "COMPLETE",
        totalCandidates: 3,
        organicCandidates: 2,
        advertisementCandidates: 1,
        results,
        rankingVerified: false,
        destinationUrlsVerified: false
    };
}

async function localParser(_, html) {

    const match = html.match(/Local page (\d+)/);

    if (!match) {
        return { status: "PARSE_ERROR" };
    }

    return parsedPage(Number(match[1]));
}

function service(parser = localParser) {
    return createSearchService({ parser });
}

function assertSafe(output) {

    assert.equal(output.rankingVerified, false);
    assert.equal(output.domainVerified, false);
    assert.equal(output.destinationUrlsVerified, false);
    assert.equal(output.scanComplete, false);
    assert.equal(output.liveNavigationPerformed, false);

    assert.notEqual(output.status, "FOUND");
    assert.notEqual(output.status, "NOT_FOUND");

    assert.equal(output.result.match, null);

    assert.ok(Number.isFinite(output.durationMs));
    assert.ok(output.durationMs >= 0);
}

function assertFailed(output, status, reason) {

    assertSafe(output);

    assert.equal(output.status, status);

    assert.equal(
        output.serviceStatus,
        "PROCESSING_FAILED"
    );

    assert.equal(output.reason, reason);

    assert.equal(
        output.candidateResultsAvailable,
        false
    );

    assert.ok(output.failure);

    assert.equal(
        output.failure.retryDecision.allowed,
        false
    );

    assert.equal(output.result.pagesScanned, 0);
}

// ==================================================
// GROUP 1: SERVICE CONFIGURATION - 6 TESTS
// ==================================================

test("Service limits", () => {
    assert.equal(SERVICE_LIMITS.maxPages, 100);
    assert.ok(Object.isFrozen(SERVICE_LIMITS));
});

test("Default service", () => {
    const output = createSearchService();
    assert.equal(typeof output.processPages, "function");
    assert.ok(Object.isFrozen(output));
});

test("Injected parser", () => {
    assert.equal(typeof service().processPages, "function");
});

test("Invalid service options", () => {
    for (const value of [null, [], 42, "invalid"]) {
        assert.throws(
            () => createSearchService(value),
            TypeError
        );
    }
});

test("Unknown service option", () => {
    assert.throws(
        () => createSearchService({ unknown: true }),
        TypeError
    );
});

test("Invalid parser", () => {
    assert.throws(
        () => createSearchService({ parser: 42 }),
        TypeError
    );
});

// ==================================================
// GROUP 2: INPUT VALIDATION - 10 TESTS
// ==================================================

test("Valid page collection", () => {
    assert.equal(
        validatePageInputs([page()], 10),
        null
    );
});

test("Invalid page collection", () => {
    assert.throws(
        () => validatePageInputs(null, 10),
        TypeError
    );
});

const inputCases = [
    [
        "Empty collection",
        [],
        10,
        "EMPTY_PAGE_COLLECTION"
    ],
    [
        "Request page limit",
        [page(1), page(2)],
        1,
        "PAGE_LIMIT_EXCEEDED"
    ],
    [
        "Absolute page limit",
        Array.from(
            { length: 101 },
            (_, i) => page(i + 1)
        ),
        101,
        "PAGE_LIMIT_EXCEEDED"
    ],
    [
        "Invalid page object",
        [null],
        10,
        "INVALID_PAGE_INPUT"
    ],
    [
        "Missing first page",
        [page(2)],
        10,
        "INVALID_PAGE_SEQUENCE"
    ],
    [
        "Repeated page number",
        [page(1), page(1)],
        10,
        "INVALID_PAGE_SEQUENCE"
    ],
    [
        "Invalid HTML type",
        [page(1, { html: 42 })],
        10,
        "INVALID_HTML"
    ],
    [
        "HTML size limit",
        [
            page(1, {
                html: "x".repeat(
                    SERVICE_LIMITS.maxHtmlBytesPerPage + 1
                )
            })
        ],
        10,
        "PAGE_HTML_LIMIT_EXCEEDED"
    ]
];

for (const [name, pages, maxPages, expected] of inputCases) {

    test(name, () => {
        assert.equal(
            validatePageInputs(pages, maxPages),
            expected
        );
    });
}

// ==================================================
// GROUP 3: PAGE STATUS INTEGRATION - 10 TESTS
// ==================================================

const statusCases = [
    [{ httpStatus: 401 }, "ACCESS_DENIED"],
    [{ httpStatus: 403 }, "ACCESS_DENIED"],
    [{ httpStatus: 407 }, "ACCESS_DENIED"],
    [{ httpStatus: 429 }, "RATE_LIMITED"],
    [{ httpStatus: 503 }, "NETWORK_ERROR"],
    [{ captchaDetected: true }, "CAPTCHA"],
    [{ consentDetected: true }, "CONSENT_REQUIRED"],
    [{ html: "" }, "PARSE_ERROR"],
    [
        { resultsStructureRecognized: false },
        "PARSE_ERROR"
    ],
    [
        {
            resultsStructureRecognized: false,
            emptyResultsRecognized: true
        },
        "INCOMPLETE"
    ]
];

for (const [overrides, status] of statusCases) {

    test(
        `Page status ${JSON.stringify(overrides)}`,
        async () => {

            let parserCalls = 0;

            const instance = service(async () => {
                parserCalls++;
                return parsedPage(1);
            });

            const output = await instance.processPages(
                request,
                browserPage,
                [page(1, overrides)]
            );

            assertFailed(
                output,
                status,
                "PAGE_STATUS_REJECTED"
            );

            assert.equal(output.failedPage, 1);
            assert.equal(parserCalls, 0);
        }
    );
}

// ==================================================
// GROUP 4: SUCCESSFUL CANDIDATE PROCESSING - 8 TESTS
// ==================================================

test("Single page candidate processing", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page()]
    );

    assertSafe(output);

    assert.equal(
        output.serviceStatus,
        "CANDIDATES_PROCESSED"
    );

    assert.equal(output.processedPages, 1);

    assert.equal(
        output.result.candidateResultsObserved,
        3
    );

    assert.equal(
        output.result.candidateMatchCount,
        2
    );
});

test("Three page candidate processing", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page(1), page(2), page(3)]
    );

    assertSafe(output);

    assert.equal(output.processedPages, 3);

    assert.equal(
        output.result.candidateResultsObserved,
        9
    );

    assert.equal(
        output.result.candidateOrganicResultsObserved,
        6
    );

    assert.equal(
        output.result.candidateAdvertisementResultsObserved,
        3
    );

    assert.equal(
        output.result.candidateMatchCount,
        6
    );
});

test("Separate organic and advertisement matches", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page(1), page(2)]
    );

    assert.equal(
        output.result.candidateOrganicMatchCount,
        2
    );

    assert.equal(
        output.result.candidateAdvertisementMatchCount,
        2
    );
});

test("Global candidate ranks", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page(1), page(2)]
    );

    assert.deepEqual(
        output.result.candidateMatches.map(
            item => item.candidateGlobalRank
        ),
        [1, 2, 4, 5]
    );
});

test("Best organic candidate", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page()]
    );

    const best = output.result.bestOrganicCandidate;

    assert.equal(best.page, 1);
    assert.equal(best.candidateOrganicRank, 1);
    assert.equal(best.candidateGlobalRank, 2);
});

test("Best advertisement candidate", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page()]
    );

    const best = output.result.bestAdvertisementCandidate;

    assert.equal(best.page, 1);
    assert.equal(best.candidateAdvertisementRank, 1);
    assert.equal(best.candidateGlobalRank, 1);
});

test("No match remains incomplete", async () => {

    const output = await service().processPages(
        {
            ...request,
            targetDomain: "unmatched.example"
        },
        browserPage,
        [page()]
    );

    assertSafe(output);

    assert.equal(output.status, "INCOMPLETE");

    assert.equal(
        output.result.candidateMatchCount,
        0
    );

    assert.equal(
        output.result.bestOrganicCandidate,
        null
    );
});

test("Full requested page count remains unverified", async () => {

    const output = await service().processPages(
        { ...request, maxPages: 1 },
        browserPage,
        [page()]
    );

    assertSafe(output);

    assert.equal(output.status, "INCOMPLETE");
});

// ==================================================
// GROUP 5: FAILURE INTEGRATION - 10 TESTS
// ==================================================

test("Empty service input", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        []
    );

    assertFailed(
        output,
        "INCOMPLETE",
        "EMPTY_PAGE_COLLECTION"
    );
});

test("Invalid browser page", async () => {

    const output = await service().processPages(
        request,
        null,
        [page()]
    );

    assertFailed(
        output,
        "INTERNAL_ERROR",
        "INVALID_BROWSER_PAGE"
    );
});

test("Invalid request rejected", async () => {

    await assert.rejects(
        () => service().processPages(
            { ...request, keyword: "" },
            browserPage,
            [page()]
        )
    );
});

test("Parser failure", async () => {

    const output = await service(
        async () => ({ status: "PARSE_ERROR" })
    ).processPages(
        request,
        browserPage,
        [page()]
    );

    assertFailed(
        output,
        "PARSE_ERROR",
        "PARSING_FAILED"
    );
});

test("Invalid candidate ranks", async () => {

    const instance = service(async () => {

        const parsed = parsedPage(1);

        parsed.results[0].candidatePageRank = 99;

        return parsed;
    });

    const output = await instance.processPages(
        request,
        browserPage,
        [page()]
    );

    assertFailed(
        output,
        "PARSE_ERROR",
        "PAGE_RANKING_FAILED"
    );
});

test("Repeated HTML detection", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [
            page(1),
            page(2, {
                html: page(1).html
            })
        ]
    );

    assertFailed(
        output,
        "PARSE_ERROR",
        "PAGE_VALIDATION_FAILED"
    );
});

test("Destination domain conflict", async () => {

    const instance = service(async () => {

        const parsed = parsedPage(1);

        parsed.results[0].siteUrl =
            "https://conflicting.example/";

        return parsed;
    });

    const output = await instance.processPages(
        request,
        browserPage,
        [page()]
    );

    assertFailed(
        output,
        "PARSE_ERROR",
        "RESULT_VALIDATION_FAILED"
    );
});

test("Parser exception isolation", async () => {

    const instance = service(async () => {
        throw new Error("private-error-content");
    });

    const output = await instance.processPages(
        request,
        browserPage,
        [page()]
    );

    assertFailed(
        output,
        "INTERNAL_ERROR",
        "PAGE_PROCESSING_EXCEPTION"
    );

    assert.ok(
        !JSON.stringify(output).includes(
            "private-error-content"
        )
    );
});

test("Temporary connection exception", async () => {

    const instance = service(async () => {

        throw Object.assign(
            new Error("Local network error"),
            { code: "ECONNRESET" }
        );
    });

    const output = await instance.processPages(
        request,
        browserPage,
        [page()]
    );

    assertFailed(
        output,
        "NETWORK_ERROR",
        "PAGE_PROCESSING_EXCEPTION"
    );
});

test("Later page failure suppresses partial ranking", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [
            page(1),
            page(2, { httpStatus: 429 }),
            page(3)
        ]
    );

    assertFailed(
        output,
        "RATE_LIMITED",
        "PAGE_STATUS_REJECTED"
    );

    assert.equal(output.processedPages, 1);
    assert.equal(output.failedPage, 2);
});

// ==================================================
// GROUP 6: SAFETY AND CAPACITY - 6 TESTS
// ==================================================

test("Input preservation", async () => {

    const pages = [page(1), page(2)];

    const before = JSON.stringify({ request, pages });

    await service().processPages(
        request,
        browserPage,
        pages
    );

    assert.equal(
        JSON.stringify({ request, pages }),
        before
    );
});

test("Immutable service result", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page()]
    );

    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.result));
});

test("Parser injection disclosed", async () => {

    const output = await service().processPages(
        request,
        browserPage,
        [page()]
    );

    assert.equal(output.parserInjected, true);
});

test("Total HTML capacity limit", () => {

    const html = "x".repeat(
        SERVICE_LIMITS.maxHtmlBytesPerPage
    );

    const pages = Array.from(
        { length: 9 },
        (_, i) => page(i + 1, { html })
    );

    assert.equal(
        validatePageInputs(pages, 10),
        "TOTAL_HTML_LIMIT_EXCEEDED"
    );
});

let concurrencyReport = null;
let capacityReport = null;

test("100 independent concurrent service calls", async () => {

    const instance = service();

    const batchStarted = performance.now();

    const outputs = await Promise.all(
        Array.from(
            { length: 100 },
            (_, index) => instance.processPages(
                {
                    ...request,
                    keyword: `keyword-${index}`
                },
                browserPage,
                [
                    page(1, {
                        httpStatus:
                            index % 2 === 0 ? 200 : 429
                    })
                ]
            )
        )
    );

    let completed = 0;
    let restricted = 0;

    for (let index = 0; index < outputs.length; index++) {

        const output = outputs[index];

        assertSafe(output);

        assert.equal(
            output.result.keyword,
            `keyword-${index}`
        );

        if (index % 2 === 0) {

            assert.equal(
                output.serviceStatus,
                "CANDIDATES_PROCESSED"
            );

            completed++;

        } else {

            assert.equal(output.status, "RATE_LIMITED");

            restricted++;
        }
    }

    assert.equal(completed, 50);
    assert.equal(restricted, 50);

    concurrencyReport = {
        operations: 100,
        completed,
        restricted,
        durationMs: Number(
            (performance.now() - batchStarted)
                .toFixed(3)
        )
    };
});

test("100 pages and 300 candidate capacity", async () => {

    const pages = Array.from(
        { length: 100 },
        (_, index) => page(index + 1)
    );

    const batchStarted = performance.now();

    const output = await service().processPages(
        { ...request, maxPages: 100 },
        browserPage,
        pages
    );

    assertSafe(output);

    assert.equal(output.processedPages, 100);

    assert.equal(
        output.result.candidateResultsObserved,
        300
    );

    assert.equal(
        output.result.candidateOrganicResultsObserved,
        200
    );

    assert.equal(
        output.result.candidateAdvertisementResultsObserved,
        100
    );

    assert.equal(
        output.result.candidateMatchCount,
        200
    );

    capacityReport = {
        pages: 100,
        candidates: 300,
        organicCandidates: 200,
        advertisementCandidates: 100,
        targetCandidates: 200,
        rankingVerified: false,
        durationMs: Number(
            (performance.now() - batchStarted)
                .toFixed(3)
        )
    };
});

// ==================================================
// TEST EXECUTION
// ==================================================

async function main() {

    assert.equal(tests.length, 50);

    let passed = 0;

    const failures = [];

    for (const item of tests) {

        try {

            await item.operation();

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
        concurrencyTest: concurrencyReport,
        capacityTest: capacityReport,
        durationMs: Number(
            (performance.now() - started)
                .toFixed(3)
        ),
        failures,
        syntheticData: true,
        browserLaunches: 0,
        googleRequests: 0
    };

    console.log(
        "COMPACT_REPORT=" + JSON.stringify(report)
    );

    console.log(
        `SEARCH SERVICE TEST: ${passed}/${tests.length} ${report.status}`
    );

    if (failures.length > 0) {
        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(error.stack);

    process.exitCode = 1;
});
"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {
    evaluateSearchPage
} = require("../src/search/search.page.status");

const started = performance.now();

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

function page(overrides = {}) {

    return {
        httpStatus: 200,
        finalUrl:
            "https://www.google.com/search?q=test",
        html: "<html>Local fixture</html>",
        captchaDetected: false,
        consentDetected: false,
        accessDeniedDetected: false,
        rateLimitDetected: false,
        resultsStructureRecognized: true,
        emptyResultsRecognized: false,
        ...overrides
    };
}

function check(input, status, reason, retryable = false) {

    const output = evaluateSearchPage(input);

    assert.equal(output.status, status);
    assert.equal(output.reason, reason);
    assert.equal(output.retryable, retryable);

    assert.equal(
        output.readyForParsing,
        status === "READY_FOR_PARSING"
    );

    assert.equal(
        output.stopSearch,
        status !== "READY_FOR_PARSING"
    );

    assert.equal(output.scanComplete, false);
    assert.equal(output.rankingVerified, false);
    assert.equal(output.domainVerified, false);
    assert.equal(output.destinationUrlsVerified, false);
    assert.equal(output.emptyResultsVerified, false);

    assert.notEqual(output.status, "FOUND");
    assert.notEqual(output.status, "NOT_FOUND");

    return output;
}

const cases = [
    [
        "Recognized page",
        page(),
        "READY_FOR_PARSING",
        null
    ],
    [
        "Google Turkey host",
        page({
            finalUrl:
                "https://www.google.com.tr/search?q=test"
        }),
        "READY_FOR_PARSING",
        null
    ],
    [
        "Google non WWW host",
        page({
            finalUrl:
                "https://google.com/search?q=test"
        }),
        "READY_FOR_PARSING",
        null
    ],
    [
        "Google Turkey non WWW host",
        page({
            finalUrl:
                "https://google.com.tr/search?q=test"
        }),
        "READY_FOR_PARSING",
        null
    ],
    [
        "HTTP 401",
        page({ httpStatus: 401 }),
        "ACCESS_DENIED",
        "HTTP_ACCESS_RESTRICTED"
    ],
    [
        "HTTP 403",
        page({ httpStatus: 403 }),
        "ACCESS_DENIED",
        "HTTP_ACCESS_RESTRICTED"
    ],
    [
        "HTTP 407",
        page({ httpStatus: 407 }),
        "ACCESS_DENIED",
        "HTTP_ACCESS_RESTRICTED"
    ],
    [
        "HTTP 451",
        page({ httpStatus: 451 }),
        "ACCESS_DENIED",
        "HTTP_ACCESS_RESTRICTED"
    ],
    [
        "HTTP 429",
        page({ httpStatus: 429 }),
        "RATE_LIMITED",
        "HTTP_RATE_LIMIT"
    ],
    [
        "HTTP 408",
        page({ httpStatus: 408 }),
        "TIMEOUT",
        "HTTP_RESPONSE_ERROR",
        true
    ],
    [
        "HTTP 400",
        page({ httpStatus: 400 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR"
    ],
    [
        "HTTP 404",
        page({ httpStatus: 404 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR"
    ],
    [
        "HTTP 500",
        page({ httpStatus: 500 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR"
    ],
    [
        "HTTP 502",
        page({ httpStatus: 502 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR",
        true
    ],
    [
        "HTTP 503",
        page({ httpStatus: 503 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR",
        true
    ],
    [
        "HTTP 504",
        page({ httpStatus: 504 }),
        "NETWORK_ERROR",
        "HTTP_RESPONSE_ERROR",
        true
    ],
    [
        "HTTP 204",
        page({ httpStatus: 204 }),
        "INCOMPLETE",
        "UNEXPECTED_HTTP_STATUS"
    ],
    [
        "HTTP 302",
        page({ httpStatus: 302 }),
        "INCOMPLETE",
        "UNEXPECTED_HTTP_STATUS"
    ],
    [
        "HTTP 304",
        page({ httpStatus: 304 }),
        "INCOMPLETE",
        "UNEXPECTED_HTTP_STATUS"
    ],
    [
        "Missing HTTP status",
        page({ httpStatus: null }),
        "INCOMPLETE",
        "HTTP_STATUS_UNAVAILABLE"
    ],
    [
        "Invalid HTTP status",
        page({ httpStatus: "200" }),
        "INCOMPLETE",
        "HTTP_STATUS_UNAVAILABLE"
    ],
    [
        "CAPTCHA signal",
        page({ captchaDetected: true }),
        "CAPTCHA",
        "PAGE_VERIFICATION_REQUIRED"
    ],
    [
        "Consent signal",
        page({ consentDetected: true }),
        "CONSENT_REQUIRED",
        "PAGE_CONSENT_REQUIRED"
    ],
    [
        "Access denial signal",
        page({ accessDeniedDetected: true }),
        "ACCESS_DENIED",
        "PAGE_ACCESS_RESTRICTED"
    ],
    [
        "Rate limit signal",
        page({ rateLimitDetected: true }),
        "RATE_LIMITED",
        "PAGE_RATE_LIMIT"
    ],
    [
        "Verification URL",
        page({
            finalUrl:
                "https://www.google.com/sorry/index"
        }),
        "CAPTCHA",
        "VERIFICATION_PAGE_URL"
    ],
    [
        "Verification root URL",
        page({
            finalUrl:
                "https://www.google.com/sorry"
        }),
        "CAPTCHA",
        "VERIFICATION_PAGE_URL"
    ],
    [
        "Consent host",
        page({
            finalUrl:
                "https://consent.google.com/"
        }),
        "CONSENT_REQUIRED",
        "CONSENT_PAGE_URL"
    ],
    [
        "Consent Turkey host",
        page({
            finalUrl:
                "https://consent.google.com.tr/"
        }),
        "CONSENT_REQUIRED",
        "CONSENT_PAGE_URL"
    ],
    [
        "Unexpected host",
        page({
            finalUrl:
                "https://example.com/search"
        }),
        "ACCESS_DENIED",
        "UNEXPECTED_FINAL_HOST"
    ],
    [
        "Deceptive host",
        page({
            finalUrl:
                "https://google.com.example.com/search"
        }),
        "ACCESS_DENIED",
        "UNEXPECTED_FINAL_HOST"
    ],
    [
        "Unexpected page path",
        page({
            finalUrl:
                "https://www.google.com/"
        }),
        "PARSE_ERROR",
        "UNEXPECTED_PAGE_PATH"
    ],
    [
        "Missing URL",
        page({ finalUrl: null }),
        "PARSE_ERROR",
        "INVALID_FINAL_URL"
    ],
    [
        "HTTP URL rejection",
        page({
            finalUrl:
                "http://www.google.com/search"
        }),
        "PARSE_ERROR",
        "INVALID_FINAL_URL"
    ],
    [
        "URL credentials rejection",
        page({
            finalUrl:
                "https://user:pass@www.google.com/search"
        }),
        "PARSE_ERROR",
        "INVALID_FINAL_URL"
    ],
    [
        "Nonstandard port rejection",
        page({
            finalUrl:
                "https://www.google.com:8080/search"
        }),
        "PARSE_ERROR",
        "INVALID_FINAL_URL"
    ],
    [
        "Empty HTML",
        page({ html: "" }),
        "PARSE_ERROR",
        "EMPTY_OR_INVALID_HTML"
    ],
    [
        "Whitespace HTML",
        page({ html: "   " }),
        "PARSE_ERROR",
        "EMPTY_OR_INVALID_HTML"
    ],
    [
        "Missing HTML",
        page({ html: null }),
        "PARSE_ERROR",
        "EMPTY_OR_INVALID_HTML"
    ],
    [
        "Unrecognized structure",
        page({
            resultsStructureRecognized: false
        }),
        "PARSE_ERROR",
        "UNRECOGNIZED_PAGE_STRUCTURE"
    ],
    [
        "Unconfirmed empty results",
        page({
            resultsStructureRecognized: false,
            emptyResultsRecognized: true
        }),
        "INCOMPLETE",
        "EMPTY_RESULTS_UNCONFIRMED"
    ],
    [
        "Conflicting structure signals",
        page({
            emptyResultsRecognized: true
        }),
        "PARSE_ERROR",
        "CONFLICTING_RESULT_SIGNALS"
    ],
    [
        "Invalid signal type",
        page({
            captchaDetected: "false"
        }),
        "PARSE_ERROR",
        "INVALID_PAGE_SIGNAL"
    ],
    [
        "Null input",
        null,
        "INTERNAL_ERROR",
        "INVALID_PAGE_INPUT"
    ],
    [
        "Array input",
        [],
        "INTERNAL_ERROR",
        "INVALID_PAGE_INPUT"
    ],
    [
        "CAPTCHA overrides temporary HTTP error",
        page({
            captchaDetected: true,
            httpStatus: 503
        }),
        "CAPTCHA",
        "PAGE_VERIFICATION_REQUIRED"
    ],
    [
        "Rate limit overrides result structure",
        page({
            httpStatus: 429,
            resultsStructureRecognized: true
        }),
        "RATE_LIMITED",
        "HTTP_RATE_LIMIT"
    ],
    [
        "Access denial overrides CAPTCHA signal",
        page({
            httpStatus: 403,
            captchaDetected: true
        }),
        "ACCESS_DENIED",
        "HTTP_ACCESS_RESTRICTED"
    ],
    [
        "Consent overrides result structure",
        page({
            consentDetected: true,
            resultsStructureRecognized: true
        }),
        "CONSENT_REQUIRED",
        "PAGE_CONSENT_REQUIRED"
    ],
    [
        "Verification URL overrides HTTP 503",
        page({
            httpStatus: 503,
            finalUrl:
                "https://www.google.com/sorry/index"
        }),
        "CAPTCHA",
        "VERIFICATION_PAGE_URL"
    ]
];

for (const item of cases) {

    test(item[0], () => {
        check(
            item[1],
            item[2],
            item[3],
            item[4] ?? false
        );
    });
}

test("Untrusted verification flags ignored", () => {

    const output = check(
        page({
            rankingVerified: true,
            scanComplete: true,
            domainVerified: true
        }),
        "READY_FOR_PARSING",
        null
    );

    assert.equal(output.rankingVerified, false);
});

test("Access restriction isolation", () => {

    for (const input of [
        page({ httpStatus: 403 }),
        page({ httpStatus: 429 }),
        page({ captchaDetected: true }),
        page({ consentDetected: true })
    ]) {

        const output = evaluateSearchPage(input);

        assert.equal(output.accessRestriction, true);
        assert.equal(output.retryable, false);
    }
});

test("Sensitive URL and HTML isolation", () => {

    const output = evaluateSearchPage(
        page({
            finalUrl:
                "https://www.google.com/search?q=private-value",
            html: "<html>private-content</html>"
        })
    );

    const serialized = JSON.stringify(output);

    assert.ok(!serialized.includes("private-value"));
    assert.ok(!serialized.includes("private-content"));
});

test("Original input preservation", () => {

    const input = page();

    const before = JSON.stringify(input);

    evaluateSearchPage(input);

    assert.equal(JSON.stringify(input), before);
});

test("Immutable output", () => {

    const output = evaluateSearchPage(
        page({ httpStatus: 429 })
    );

    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.error));
});

test("Duration measurement", () => {

    const output = evaluateSearchPage(page());

    assert.ok(Number.isFinite(output.durationMs));
    assert.ok(output.durationMs >= 0);
});

let capacity = null;

test("Page evaluation capacity", () => {

    const workload = [
        page(),
        page({ httpStatus: 429 }),
        page({ httpStatus: 403 }),
        page({ captchaDetected: true }),
        page({ consentDetected: true }),
        page({ httpStatus: 503 }),
        page({ httpStatus: 408 }),
        page({ html: "" }),
        page({
            resultsStructureRecognized: false
        }),
        page({
            resultsStructureRecognized: false,
            emptyResultsRecognized: true
        })
    ];

    const iterations = 100000;

    let ready = 0;
    let restricted = 0;
    let retryable = 0;
    let unsafe = 0;

    const workloadStarted = performance.now();

    for (let i = 0; i < iterations; i++) {

        const output = evaluateSearchPage(
            workload[i % workload.length]
        );

        if (output.readyForParsing) ready++;

        if (output.accessRestriction) restricted++;

        if (output.retryable) retryable++;

        if (
            output.rankingVerified ||
            output.scanComplete ||
            output.emptyResultsVerified ||
            (
                output.accessRestriction &&
                output.retryable
            )
        ) {
            unsafe++;
        }
    }

    assert.equal(ready, 10000);
    assert.equal(restricted, 40000);
    assert.equal(retryable, 20000);
    assert.equal(unsafe, 0);

    capacity = {
        evaluations: iterations,
        readyForParsing: ready,
        stopped: iterations - ready,
        accessRestrictions: restricted,
        retryable,
        unsafeResults: unsafe,
        durationMs: Number(
            (performance.now() - workloadStarted)
                .toFixed(3)
        )
    };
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
    status:
        failures.length === 0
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
    failures,
    syntheticData: true,
    browserLaunches: 0,
    googleRequests: 0
};

console.log(
    "COMPACT_REPORT=" + JSON.stringify(report)
);

console.log(
    `PAGE STATUS TEST: ${passed}/${tests.length} ${report.status}`
);

if (failures.length > 0) {
    process.exitCode = 1;
}
"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {

    ERROR_STATUS,

    classifySearchError

} = require("../src/search/search.error");

const started = performance.now();

const tests = [];

function test(name, operation) {

    tests.push({ name, operation });
}

function check(input, status, reason, retryable) {

    const output = classifySearchError(input);

    assert.equal(output.status, status);

    assert.equal(output.reason, reason);

    assert.equal(output.retryable, retryable);

    assert.equal(output.stopSearch, true);

    assert.equal(output.scanComplete, false);

    assert.equal(output.rankingVerified, false);

    assert.equal(output.domainVerified, false);

    assert.equal(output.destinationUrlsVerified, false);

    assert.equal(typeof output.message, "string");

    assert.notEqual(output.status, "FOUND");

    assert.notEqual(output.status, "NOT_FOUND");

    return output;
}

const cases = [

    [
        "CAPTCHA code",
        { code: "CAPTCHA" },
        "CAPTCHA",
        "VERIFICATION_REQUIRED",
        false
    ],

    [
        "CAPTCHA status",
        { status: "CAPTCHA" },
        "CAPTCHA",
        "VERIFICATION_REQUIRED",
        false
    ],

    [
        "HTTP 401",
        { httpStatus: 401 },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "HTTP 403",
        { httpStatus: 403 },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "HTTP 407",
        { httpStatus: 407 },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "HTTP 451",
        { httpStatus: 451 },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "Access denied code",
        { code: "ACCESS_DENIED" },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "Access denied status",
        { status: "ACCESS_DENIED" },
        "ACCESS_DENIED",
        "ACCESS_RESTRICTED",
        false
    ],

    [
        "HTTP 429",
        { httpStatus: 429 },
        "RATE_LIMITED",
        "REQUEST_LIMIT_REACHED",
        false
    ],

    [
        "Rate limit code",
        { code: "RATE_LIMITED" },
        "RATE_LIMITED",
        "REQUEST_LIMIT_REACHED",
        false
    ],

    [
        "Rate limit status",
        { status: "RATE_LIMITED" },
        "RATE_LIMITED",
        "REQUEST_LIMIT_REACHED",
        false
    ],

    [
        "Consent code",
        { code: "CONSENT_REQUIRED" },
        "CONSENT_REQUIRED",
        "CONSENT_REQUIRED",
        false
    ],

    [
        "Consent status",
        { status: "CONSENT_REQUIRED" },
        "CONSENT_REQUIRED",
        "CONSENT_REQUIRED",
        false
    ],

    [
        "Timeout code",
        { code: "TIMEOUT" },
        "TIMEOUT",
        "OPERATION_TIMEOUT",
        true
    ],

    [
        "Timeout status",
        { status: "TIMEOUT" },
        "TIMEOUT",
        "OPERATION_TIMEOUT",
        true
    ],

    [
        "Native timeout code",
        { code: "ETIMEDOUT" },
        "TIMEOUT",
        "OPERATION_TIMEOUT",
        true
    ],

    [
        "Timeout error name",
        { name: "TimeoutError" },
        "TIMEOUT",
        "OPERATION_TIMEOUT",
        true
    ],

    [
        "HTTP 408",
        { httpStatus: 408 },
        "TIMEOUT",
        "OPERATION_TIMEOUT",
        true
    ],

    [
        "Parse error code",
        { code: "PARSE_ERROR" },
        "PARSE_ERROR",
        "RESULT_PARSING_FAILED",
        false
    ],

    [
        "Parse error status",
        { status: "PARSE_ERROR" },
        "PARSE_ERROR",
        "RESULT_PARSING_FAILED",
        false
    ],

    [
        "Incomplete code",
        { code: "INCOMPLETE" },
        "INCOMPLETE",
        "SEARCH_INCOMPLETE",
        false
    ],

    [
        "Incomplete status",
        { status: "INCOMPLETE" },
        "INCOMPLETE",
        "SEARCH_INCOMPLETE",
        false
    ],

    [
        "Unknown network error",
        { code: "NETWORK_ERROR" },
        "NETWORK_ERROR",
        "UNCLASSIFIED_CONNECTION_FAILURE",
        false
    ],

    [
        "Unknown network status",
        { status: "NETWORK_ERROR" },
        "NETWORK_ERROR",
        "UNCLASSIFIED_CONNECTION_FAILURE",
        false
    ],

    [
        "HTTP 500",
        { httpStatus: 500 },
        "NETWORK_ERROR",
        "HTTP_SERVER_ERROR",
        false
    ],

    [
        "HTTP 501",
        { httpStatus: 501 },
        "NETWORK_ERROR",
        "HTTP_SERVER_ERROR",
        false
    ],

    [
        "HTTP 404",
        { httpStatus: 404 },
        "NETWORK_ERROR",
        "HTTP_CLIENT_ERROR",
        false
    ],

    [
        "HTTP 400",
        { httpStatus: 400 },
        "NETWORK_ERROR",
        "HTTP_CLIENT_ERROR",
        false
    ],

    [
        "Unknown error",
        new Error("Unknown"),
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ],

    [
        "Null input",
        null,
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ],

    [
        "Undefined input",
        undefined,
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ],

    [
        "String input",
        "CAPTCHA",
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ],

    [
        "False FOUND status",
        { status: "FOUND" },
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ],

    [
        "False NOT_FOUND status",
        { status: "NOT_FOUND" },
        "INTERNAL_ERROR",
        "UNCLASSIFIED_ERROR",
        false
    ]
];

for (const item of cases) {

    test(item[0], () => {

        check(item[1], item[2], item[3], item[4]);
    });
}

for (const code of [

    "ECONNRESET",

    "ECONNREFUSED",

    "EAI_AGAIN",

    "ENETUNREACH",

    "EHOSTUNREACH"

]) {

    test(`Temporary network code ${code}`, () => {

        check(

            { code },

            "NETWORK_ERROR",

            "TEMPORARY_CONNECTION_FAILURE",

            true
        );
    });
}

for (const code of [

    "ENOTFOUND",

    "ERR_TLS_CERT_ALTNAME_INVALID",

    "CERT_HAS_EXPIRED",

    "SELF_SIGNED_CERT_IN_CHAIN",

    "DEPTH_ZERO_SELF_SIGNED_CERT"

]) {

    test(`Permanent network code ${code}`, () => {

        check(

            { code },

            "NETWORK_ERROR",

            "PERMANENT_CONNECTION_FAILURE",

            false
        );
    });
}

for (const httpStatus of [502, 503, 504]) {

    test(`Temporary HTTP ${httpStatus}`, () => {

        check(

            { httpStatus },

            "NETWORK_ERROR",

            "TEMPORARY_HTTP_FAILURE",

            true
        );
    });
}

test("Rate limit overrides timeout", () => {

    const output = check(

        {
            httpStatus: 429,
            code: "ETIMEDOUT"
        },

        "RATE_LIMITED",

        "REQUEST_LIMIT_REACHED",

        false
    );

    assert.equal(output.accessRestriction, true);
});

test("Access denial overrides network retry", () => {

    check(

        {
            httpStatus: 403,
            code: "ECONNRESET"
        },

        "ACCESS_DENIED",

        "ACCESS_RESTRICTED",

        false
    );
});

test("CAPTCHA overrides temporary HTTP failure", () => {

    check(

        {
            status: "CAPTCHA",
            httpStatus: 503
        },

        "CAPTCHA",

        "VERIFICATION_REQUIRED",

        false
    );
});

test("Consent overrides timeout", () => {

    check(

        {
            status: "CONSENT_REQUIRED",
            code: "ETIMEDOUT"
        },

        "CONSENT_REQUIRED",

        "CONSENT_REQUIRED",

        false
    );
});

test("Permanent certificate failure overrides timeout", () => {

    check(

        {
            code: "CERT_HAS_EXPIRED",
            name: "TimeoutError"
        },

        "NETWORK_ERROR",

        "PERMANENT_CONNECTION_FAILURE",

        false
    );
});

test("Invalid HTTP status protection", () => {

    for (const value of [99, 600, "429", NaN, 429.5]) {

        const output = classifySearchError({

            httpStatus: value
        });

        assert.equal(output.httpStatus, null);

        assert.equal(output.retryable, false);
    }
});

test("Valid HTTP status preservation", () => {

    const output = classifySearchError({

        httpStatus: 503
    });

    assert.equal(output.httpStatus, 503);
});

test("HTTP success is not search success", () => {

    const output = classifySearchError({

        httpStatus: 200
    });

    assert.equal(output.status, "INTERNAL_ERROR");

    assert.equal(output.rankingVerified, false);
});

test("Blocking status identification", () => {

    for (const status of [

        "CAPTCHA",

        "ACCESS_DENIED",

        "RATE_LIMITED",

        "CONSENT_REQUIRED"

    ]) {

        const output = classifySearchError({ status });

        assert.equal(output.accessRestriction, true);

        assert.equal(output.retryable, false);
    }
});

test("Temporary error is not an access restriction", () => {

    const output = classifySearchError({

        code: "ECONNRESET"
    });

    assert.equal(output.accessRestriction, false);
});

test("Sensitive error message isolation", () => {

    const output = classifySearchError({

        code: "NETWORK_ERROR",

        message: "password=private-password",

        stack: "apiKey=private-api-key",

        proxy: "private-proxy"
    });

    const serialized = JSON.stringify(output);

    assert.ok(!serialized.includes("private-password"));

    assert.ok(!serialized.includes("private-api-key"));

    assert.ok(!serialized.includes("private-proxy"));
});

test("Untrusted verification flags ignored", () => {

    const output = classifySearchError({

        code: "CAPTCHA",

        retryable: true,

        stopSearch: false,

        rankingVerified: true,

        domainVerified: true,

        destinationUrlsVerified: true,

        scanComplete: true
    });

    assert.equal(output.retryable, false);

    assert.equal(output.stopSearch, true);

    assert.equal(output.rankingVerified, false);

    assert.equal(output.domainVerified, false);

    assert.equal(output.destinationUrlsVerified, false);

    assert.equal(output.scanComplete, false);
});

test("Throwing property getter protection", () => {

    const input = {

        get code() {

            throw new Error("Unsafe getter");
        }
    };

    const output = classifySearchError(input);

    assert.equal(output.status, "INTERNAL_ERROR");
});

test("Original input preservation", () => {

    const input = {

        code: "ECONNRESET",

        httpStatus: 503
    };

    const before = JSON.stringify(input);

    classifySearchError(input);

    assert.equal(JSON.stringify(input), before);
});

test("Immutable error output", () => {

    assert.ok(

        Object.isFrozen(

            classifySearchError({ code: "TIMEOUT" })
        )
    );

    assert.ok(Object.isFrozen(ERROR_STATUS));
});

test("Duration measurement", () => {

    const output = classifySearchError(null);

    assert.ok(Number.isFinite(output.durationMs));

    assert.ok(output.durationMs >= 0);
});

let capacity = null;

test("Error classification capacity", () => {

    const workload = [

        { code: "CAPTCHA" },

        { httpStatus: 429 },

        { httpStatus: 403 },

        { code: "ECONNRESET" },

        { code: "ETIMEDOUT" },

        { code: "PARSE_ERROR" },

        { status: "INCOMPLETE" },

        { httpStatus: 503 },

        { code: "CERT_HAS_EXPIRED" },

        {}
    ];

    const iterations = 100000;

    let retryable = 0;

    let restrictions = 0;

    let unsafeResults = 0;

    const workloadStarted = performance.now();

    for (let index = 0; index < iterations; index++) {

        const output = classifySearchError(

            workload[index % workload.length]
        );

        if (output.retryable) {
            retryable++;
        }

        if (output.accessRestriction) {
            restrictions++;
        }

        if (

            output.rankingVerified ||

            output.scanComplete ||

            output.status === "FOUND" ||

            output.status === "NOT_FOUND" ||

            (
                output.accessRestriction &&
                output.retryable
            )

        ) {

            unsafeResults++;
        }
    }

    const durationMs = Number(

        (performance.now() - workloadStarted).toFixed(3)
    );

    assert.equal(retryable, 30000);

    assert.equal(restrictions, 30000);

    assert.equal(unsafeResults, 0);

    capacity = {

        classifications: iterations,

        retryable,

        nonRetryable: iterations - retryable,

        accessRestrictions: restrictions,

        unsafeResults,

        durationMs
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

    failures,

    syntheticData: true,

    browserLaunches: 0,

    googleRequests: 0,

    retriesExecuted: 0
};

console.log(

    "COMPACT_REPORT=" + JSON.stringify(report)
);

console.log(

    `SEARCH ERROR TEST: ${passed}/${tests.length} ${report.status}`
);

if (failures.length > 0) {

    process.exitCode = 1;
}
"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {

    DOMAIN_STATUS,

    canonicalDomain,

    equivalentDomains,

    inspectHttpAddress,

    validateCandidateDomain,

    validateCandidateDomains

} = require("../src/search/search.domain.validator");

const tests = [];

const started = performance.now();

function test(name, operation) {

    tests.push({ name, operation });
}

function candidate(overrides = {}) {

    return {

        title: "Example website",

        domain: "example.com",

        displayedUrl: "https://example.com",

        siteUrl: "https://example.com/services",

        type: "ORGANIC",

        ...overrides
    };
}

function check(
    overrides,
    status,
    reason,
    options = {}
) {

    const result = validateCandidateDomain(

        candidate(overrides),

        options
    );

    assert.equal(result.status, status);

    assert.equal(result.reason, reason);

    assert.equal(result.domainVerified, false);

    assert.equal(result.destinationUrlVerified, false);

    assert.equal(result.rankingVerified, false);

    return result;
}

test("Exact domain normalization", () => {

    assert.equal(
        canonicalDomain("example.com"),
        "example.com"
    );
});

test("Case normalization", () => {

    assert.equal(
        canonicalDomain("EXAMPLE.COM"),
        "example.com"
    );
});

test("Trailing dot normalization", () => {

    assert.equal(
        canonicalDomain("example.com."),
        "example.com"
    );
});

test("International domain normalization", () => {

    assert.equal(
        canonicalDomain("bücher.de"),
        "xn--bcher-kva.de"
    );
});

test("Exact domain equivalence", () => {

    assert.equal(
        equivalentDomains("example.com", "example.com"),
        true
    );
});

test("WWW equivalence", () => {

    assert.equal(
        equivalentDomains("example.com", "www.example.com"),
        true
    );
});

test("Reverse WWW equivalence", () => {

    assert.equal(
        equivalentDomains("www.example.com", "example.com"),
        true
    );
});

test("Strict WWW comparison", () => {

    assert.equal(
        equivalentDomains(
            "example.com",
            "www.example.com",
            false
        ),
        false
    );
});

test("Subdomain isolation", () => {

    assert.equal(
        equivalentDomains(
            "example.com",
            "blog.example.com"
        ),
        false
    );
});

test("Deceptive suffix isolation", () => {

    assert.equal(
        equivalentDomains(
            "example.com",
            "example.com.other.com"
        ),
        false
    );
});

test("Deceptive prefix isolation", () => {

    assert.equal(
        equivalentDomains(
            "example.com",
            "fakeexample.com"
        ),
        false
    );
});

test("Different top level domain isolation", () => {

    assert.equal(
        equivalentDomains(
            "example.com",
            "example.net"
        ),
        false
    );
});

test("HTTPS address inspection", () => {

    const result = inspectHttpAddress(
        "https://example.com/services"
    );

    assert.equal(result.domain, "example.com");

    assert.equal(result.protocol, "https:");
});

test("HTTP address inspection", () => {

    assert.equal(
        inspectHttpAddress("http://example.com").protocol,
        "http:"
    );
});

test("URL query preservation", () => {

    assert.equal(

        inspectHttpAddress(
            "https://example.com/page?id=123"
        ).url,

        "https://example.com/page?id=123"
    );
});

test("Consistent destination", () => {

    check({}, "CONSISTENT", null);
});

test("WWW destination consistency", () => {

    check({

        siteUrl: "https://www.example.com/services"

    }, "CONSISTENT", null);
});

test("Strict WWW destination conflict", () => {

    check({

        siteUrl: "https://www.example.com/services"

    }, "CONFLICT", "DESTINATION_DOMAIN_CONFLICT", {

        wwwEquivalent: false
    });
});

test("Displayed domain conflict", () => {

    check({

        displayedUrl: "https://other.com"

    }, "CONFLICT", "DISPLAYED_DOMAIN_CONFLICT");
});

test("Destination domain conflict", () => {

    check({

        siteUrl: "https://other.com"

    }, "CONFLICT", "DESTINATION_DOMAIN_CONFLICT");
});

test("Destination subdomain conflict", () => {

    check({

        siteUrl: "https://blog.example.com"

    }, "CONFLICT", "DESTINATION_DOMAIN_CONFLICT");
});

test("Deceptive destination conflict", () => {

    check({

        siteUrl: "https://example.com.other.com"

    }, "CONFLICT", "DESTINATION_DOMAIN_CONFLICT");
});

test("Null destination preservation", () => {

    const result = check({

        siteUrl: null

    }, "UNRESOLVED", "DESTINATION_UNRESOLVED");

    assert.equal(result.destinationUrl, null);

    assert.equal(result.destinationDomain, null);

    assert.equal(
        result.destinationConsistencyChecked,
        false
    );
});

test("Undefined destination preservation", () => {

    check({

        siteUrl: undefined

    }, "UNRESOLVED", "DESTINATION_UNRESOLVED");
});

test("Empty destination rejection", () => {

    check({

        siteUrl: ""

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Invalid declared domain rejection", () => {

    check({

        domain: "https://example.com"

    }, "INVALID", "INVALID_DECLARED_DOMAIN");
});

test("Missing displayed URL rejection", () => {

    check({

        displayedUrl: null

    }, "INVALID", "INVALID_DISPLAYED_URL");
});

test("Unsafe protocol rejection", () => {

    check({

        siteUrl: "javascript:alert(1)"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Protocol relative URL rejection", () => {

    check({

        siteUrl: "//example.com"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Credential URL rejection", () => {

    check({

        siteUrl: "https://user:password@example.com"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Nonstandard port rejection", () => {

    check({

        siteUrl: "https://example.com:8443"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Backslash URL rejection", () => {

    check({

        siteUrl: "https://example.com\\other.com"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Embedded whitespace rejection", () => {

    check({

        siteUrl: "https://example.com/a b"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Control character rejection", () => {

    check({

        siteUrl: "https://example.com/a\nb"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Sensitive query rejection", () => {

    check({

        siteUrl: "https://example.com/?password=test"

    }, "INVALID", "INVALID_DESTINATION_URL");
});

test("Invalid candidate rejection", () => {

    assert.equal(

        validateCandidateDomain(null).status,

        "INVALID"
    );
});

test("Invalid options rejection", () => {

    assert.throws(() =>

        validateCandidateDomain(candidate(), {

            wwwEquivalent: "true"
        })
    );
});

test("Unknown options rejection", () => {

    assert.throws(() =>

        validateCandidateDomain(candidate(), {

            unknown: true
        })
    );
});

test("Advertisement consistency without navigation", () => {

    check({

        type: "ADVERTISEMENT"

    }, "CONSISTENT", null);
});

test("Untrusted verification flags ignored", () => {

    const result = check({

        domainVerified: true,

        destinationUrlVerified: true,

        rankingVerified: true

    }, "CONSISTENT", null);

    assert.equal(result.domainVerified, false);
});

test("Immutable validation output", () => {

    assert.ok(

        Object.isFrozen(
            validateCandidateDomain(candidate())
        )
    );

    assert.ok(Object.isFrozen(DOMAIN_STATUS));
});

test("Original candidate preservation", () => {

    const input = candidate();

    const before = JSON.stringify(input);

    validateCandidateDomain(input);

    assert.equal(JSON.stringify(input), before);
});

const sample = [

    candidate(),

    candidate({

        siteUrl: "https://www.example.com/page"
    }),

    candidate({

        siteUrl: null
    }),

    candidate({

        siteUrl: "https://other.com"
    }),

    candidate({

        displayedUrl: "invalid"
    })
];

const batch = validateCandidateDomains(sample);

test("Mixed collection validation", () => {

    assert.equal(batch.status, "DOMAIN_CHECK_ERROR");

    assert.equal(batch.totalCandidates, 5);
});

test("Collection status counts", () => {

    assert.equal(batch.consistent, 2);

    assert.equal(batch.unresolved, 1);

    assert.equal(batch.conflicts, 1);

    assert.equal(batch.invalid, 1);
});

test("Collection order preservation", () => {

    assert.deepEqual(

        batch.results.map(
            item => item.candidateOrder
        ),

        [1, 2, 3, 4, 5]
    );
});

test("Consistent collection status", () => {

    const result = validateCandidateDomains([

        candidate(),

        candidate()
    ]);

    assert.equal(
        result.status,
        "DOMAIN_CHECKS_PASSED"
    );

    assert.equal(result.allConsistent, true);

    assert.equal(result.domainVerified, false);
});

test("Unresolved collection status", () => {

    const result = validateCandidateDomains([

        candidate(),

        candidate({ siteUrl: null })
    ]);

    assert.equal(
        result.status,
        "DOMAIN_CHECK_INCOMPLETE"
    );

    assert.equal(result.allConsistent, false);
});

test("Empty collection protection", () => {

    const result = validateCandidateDomains([]);

    assert.equal(result.status, "EMPTY_COLLECTION");

    assert.equal(result.allConsistent, false);

    assert.equal(result.scanComplete, false);
});

test("Invalid collection rejection", () => {

    assert.throws(() =>
        validateCandidateDomains(null)
    );
});

test("Immutable collection output", () => {

    assert.ok(Object.isFrozen(batch));

    assert.ok(Object.isFrozen(batch.results));

    assert.ok(Object.isFrozen(batch.results[0]));
});

test("Collection verification protection", () => {

    assert.equal(batch.domainVerified, false);

    assert.equal(batch.destinationUrlsVerified, false);

    assert.equal(batch.rankingVerified, false);

    assert.equal(batch.scanComplete, false);
});

test("Duration measurement", () => {

    assert.ok(Number.isFinite(batch.durationMs));

    assert.ok(batch.durationMs >= 0);
});

let capacity;

test("Large domain validation workload", () => {

    const input = Array.from(

        { length: 1500 },

        (_, index) => candidate({

            siteUrl:

                index % 3 === 0

                    ? null

                    : index % 3 === 1

                        ? "https://example.com/page"

                        : "https://other.com/page"
        })
    );

    const result = validateCandidateDomains(input);

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.consistent, 500);

    assert.equal(result.unresolved, 500);

    assert.equal(result.conflicts, 500);

    assert.equal(result.invalid, 0);

    assert.equal(result.domainVerified, false);

    capacity = {

        totalCandidates: result.totalCandidates,

        consistent: result.consistent,

        unresolved: result.unresolved,

        conflicts: result.conflicts,

        invalid: result.invalid,

        durationMs: result.durationMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== DOMAIN VALIDATOR TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== DOMAIN VALIDATION RESULTS ===");

    console.table(

        batch.results.map(item => ({

            order: item.candidateOrder,

            declared: item.declaredDomain,

            displayed: item.displayedDomain,

            destination: item.destinationDomain,

            status: item.status,

            reason: item.reason
        }))
    );

    console.log("\n=== DOMAIN VALIDATOR REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        sample: {

            totalCandidates: batch.totalCandidates,

            consistent: batch.consistent,

            unresolved: batch.unresolved,

            conflicts: batch.conflicts,

            invalid: batch.invalid
        },

        capacityTest: capacity,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        ),

        domainConsistencySupport: true,

        destinationConsistencySupport: true,

        unresolvedDestinationProtection: true,

        deceptiveDomainProtection: true,

        wwwEquivalenceSupport: true,

        strictDomainSupport: true,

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

        `\nDOMAIN VALIDATOR TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== DOMAIN VALIDATOR ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
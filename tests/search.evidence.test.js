"use strict";

const assert = require("node:assert/strict");

const { performance } = require("node:perf_hooks");

const {

    EVIDENCE_STATUS,

    inspectGoogleEvidence,

    evaluateCandidateEvidence,

    evaluateCandidateEvidenceCollection

} = require("../src/search/search.evidence");

const tests = [];

const started = performance.now();

function test(name, operation) {

    tests.push({ name, operation });
}

function candidate(overrides = {}) {

    return {

        title: "Example Website",

        type: "ORGANIC",

        domain: "example.com",

        displayedUrl: "https://example.com",

        siteUrl: null,

        googleUrl: null,

        rawGoogleHref: null,

        destinationUrlSource: null,

        ...overrides
    };
}

function direct(overrides = {}) {

    return candidate({

        siteUrl: "https://example.com/services",

        rawGoogleHref: "https://example.com/services",

        destinationUrlSource: "DIRECT_HTML_LINK",

        ...overrides
    });
}

function check(input, status, reason, options = {}) {

    const result = evaluateCandidateEvidence(
        input,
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

test("Displayed domain only", () => {

    check(

        candidate(),

        "DISPLAYED_DOMAIN_ONLY",

        "DESTINATION_UNRESOLVED"
    );
});

test("Opaque Google link preservation", () => {

    const result = check(

        candidate({

            googleUrl: "https://www.google.com/goto?url=opaque"

        }),

        "DISPLAYED_DOMAIN_ONLY",

        "DESTINATION_UNRESOLVED"
    );

    assert.equal(result.siteUrl, null);

    assert.equal(result.googleLinkAvailable, true);
});

test("Advertisement opaque link", () => {

    check(

        candidate({

            type: "ADVERTISEMENT",

            googleUrl: "https://www.google.com/aclk?x=opaque"

        }),

        "DISPLAYED_DOMAIN_ONLY",

        "DESTINATION_UNRESOLVED"
    );
});

test("Direct link consistency", () => {

    const result = check(

        direct(),

        "DIRECT_LINK_CONSISTENT",

        null
    );

    assert.equal(result.directLinkConsistent, true);

    assert.equal(result.directLinkEvidenceAvailable, true);
});

test("Direct advertisement evidence", () => {

    check(

        direct({ type: "ADVERTISEMENT" }),

        "DIRECT_LINK_CONSISTENT",

        null
    );
});

test("WWW equivalence evidence", () => {

    check(

        direct({

            siteUrl: "https://www.example.com/page",

            rawGoogleHref: "https://www.example.com/page"

        }),

        "DIRECT_LINK_CONSISTENT",

        null
    );
});

test("Strict WWW conflict", () => {

    check(

        direct({

            siteUrl: "https://www.example.com/page",

            rawGoogleHref: "https://www.example.com/page"

        }),

        "EVIDENCE_CONFLICT",

        "DESTINATION_DOMAIN_CONFLICT",

        { wwwEquivalent: false }
    );
});

test("Destination without source", () => {

    check(

        candidate({

            siteUrl: "https://example.com/page"

        }),

        "DESTINATION_SOURCE_UNKNOWN",

        "DESTINATION_SOURCE_UNAVAILABLE"
    );
});

test("Missing raw link", () => {

    check(

        direct({ rawGoogleHref: null }),

        "DESTINATION_SOURCE_UNKNOWN",

        "RAW_LINK_UNAVAILABLE"
    );
});

test("Raw link path conflict", () => {

    check(

        direct({

            rawGoogleHref: "https://example.com/other"

        }),

        "EVIDENCE_CONFLICT",

        "DIRECT_LINK_DESTINATION_MISMATCH"
    );
});

test("Raw link query conflict", () => {

    check(

        direct({

            rawGoogleHref: "https://example.com/services?id=2"

        }),

        "EVIDENCE_CONFLICT",

        "DIRECT_LINK_DESTINATION_MISMATCH"
    );
});

test("Raw link domain conflict", () => {

    check(

        direct({

            rawGoogleHref: "https://other.com/services"

        }),

        "EVIDENCE_CONFLICT",

        "DIRECT_LINK_DESTINATION_MISMATCH"
    );
});

test("Declared domain conflict", () => {

    check(

        candidate({ domain: "other.com" }),

        "EVIDENCE_CONFLICT",

        "DISPLAYED_DOMAIN_CONFLICT"
    );
});

test("Destination domain conflict", () => {

    check(

        direct({ siteUrl: "https://other.com" }),

        "EVIDENCE_CONFLICT",

        "DESTINATION_DOMAIN_CONFLICT"
    );
});

test("Direct source without destination", () => {

    check(

        candidate({

            destinationUrlSource: "DIRECT_HTML_LINK"

        }),

        "EVIDENCE_CONFLICT",

        "DIRECT_LINK_WITHOUT_DESTINATION"
    );
});

test("Conflicting Google and direct sources", () => {

    check(

        direct({

            googleUrl: "https://www.google.com/url?q=opaque"

        }),

        "EVIDENCE_CONFLICT",

        "CONFLICTING_LINK_SOURCES"
    );
});

test("Google redirect is not direct destination", () => {

    check(

        direct({

            rawGoogleHref: "https://www.google.com/url?q=opaque"

        }),

        "EVIDENCE_CONFLICT",

        "GOOGLE_LINK_IS_NOT_DIRECT_DESTINATION"
    );
});

test("Unknown source rejection", () => {

    check(

        direct({

            destinationUrlSource: "UNTRUSTED_SOURCE"

        }),

        "INVALID_EVIDENCE",

        "UNKNOWN_DESTINATION_SOURCE"
    );
});

test("Unknown result type rejection", () => {

    check(

        candidate({ type: "UNKNOWN" }),

        "INVALID_EVIDENCE",

        "INVALID_RESULT_TYPE"
    );
});

test("Invalid candidate rejection", () => {

    check(

        null,

        "INVALID_EVIDENCE",

        "INVALID_CANDIDATE"
    );
});

test("Unsafe direct link rejection", () => {

    check(

        direct({ rawGoogleHref: "javascript:alert(1)" }),

        "INVALID_EVIDENCE",

        "INVALID_DIRECT_LINK"
    );
});

test("Relative direct link rejection", () => {

    check(

        direct({ rawGoogleHref: "/services" }),

        "INVALID_EVIDENCE",

        "INVALID_DIRECT_LINK"
    );
});

test("Credential direct link rejection", () => {

    check(

        direct({

            rawGoogleHref: "https://user:pass@example.com"

        }),

        "INVALID_EVIDENCE",

        "INVALID_DIRECT_LINK"
    );
});

test("Valid Google link evidence", () => {

    const result = inspectGoogleEvidence(

        "https://www.google.com/goto?url=opaque"
    );

    assert.equal(result.path, "/goto");

    assert.equal(result.destinationResolved, false);
});

test("Google country domain evidence", () => {

    assert.equal(

        inspectGoogleEvidence(

            "https://www.google.com.tr/url?q=opaque"

        ).host,

        "www.google.com.tr"
    );
});

test("Missing Google link remains unknown", () => {

    assert.equal(inspectGoogleEvidence(null), null);
});

const invalidGoogleLinks = [

    ["HTTP Google link", "http://www.google.com/url?q=x"],

    ["Deceptive Google host", "https://google.com.other.com/url?q=x"],

    ["Unknown Google path", "https://www.google.com/search?q=x"],

    ["Missing Google query", "https://www.google.com/goto"],

    ["Google fragment", "https://www.google.com/goto?url=x#test"],

    ["Google credentials", "https://user:pass@www.google.com/url?q=x"],

    ["Google nonstandard port", "https://www.google.com:8443/url?q=x"],

    ["Relative Google link", "/goto?url=x"],

    ["Google backslash", "https://www.google.com\\url?q=x"]
];

for (const [name, url] of invalidGoogleLinks) {

    test(`${name} rejection`, () => {

        check(

            candidate({ googleUrl: url }),

            "INVALID_EVIDENCE",

            "INVALID_GOOGLE_LINK"
        );
    });
}

test("Verification flag isolation", () => {

    check(

        direct({

            domainVerified: true,

            destinationUrlVerified: true,

            rankingVerified: true

        }),

        "DIRECT_LINK_CONSISTENT",

        null
    );
});

test("Immutable evidence result", () => {

    assert.ok(

        Object.isFrozen(
            evaluateCandidateEvidence(direct())
        )
    );

    assert.ok(Object.isFrozen(EVIDENCE_STATUS));
});

test("Original candidate preservation", () => {

    const input = direct();

    const before = JSON.stringify(input);

    evaluateCandidateEvidence(input);

    assert.equal(JSON.stringify(input), before);
});

const batch = evaluateCandidateEvidenceCollection([

    candidate(),

    direct(),

    candidate({

        siteUrl: "https://example.com/page"
    }),

    direct({

        rawGoogleHref: "https://other.com"
    }),

    candidate({

        type: "UNKNOWN"
    })
]);

test("Mixed evidence collection", () => {

    assert.equal(batch.status, "EVIDENCE_ERROR");

    assert.equal(batch.totalCandidates, 5);
});

test("Evidence collection counts", () => {

    assert.equal(batch.displayedDomainOnly, 1);

    assert.equal(batch.directLinkConsistent, 1);

    assert.equal(batch.destinationSourceUnknown, 1);

    assert.equal(batch.conflicts, 1);

    assert.equal(batch.invalid, 1);
});

test("Evidence collection order", () => {

    assert.deepEqual(

        batch.results.map(item => item.candidateOrder),

        [1, 2, 3, 4, 5]
    );
});

test("Incomplete evidence collection", () => {

    const result = evaluateCandidateEvidenceCollection([

        candidate(),

        direct()
    ]);

    assert.equal(result.status, "EVIDENCE_INCOMPLETE");
});

test("Consistent evidence collection", () => {

    const result = evaluateCandidateEvidenceCollection([

        direct(),

        direct()
    ]);

    assert.equal(result.status, "EVIDENCE_CONSISTENT");

    assert.equal(result.rankingVerified, false);
});

test("Empty evidence collection", () => {

    const result = evaluateCandidateEvidenceCollection([]);

    assert.equal(result.status, "EMPTY_COLLECTION");

    assert.equal(result.scanComplete, false);
});

test("Invalid evidence collection", () => {

    assert.throws(() =>

        evaluateCandidateEvidenceCollection(null)
    );
});

test("Invalid options with empty collection", () => {

    assert.throws(() =>

        evaluateCandidateEvidenceCollection([], {

            wwwEquivalent: "true"
        })
    );
});

test("Immutable evidence collection", () => {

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

test("Maximum evidence workload", () => {

    const input = Array.from(

        { length: 1500 },

        (_, index) => {

            switch (index % 5) {

                case 0:

                    return candidate();

                case 1:

                    return direct();

                case 2:

                    return candidate({

                        siteUrl: "https://example.com/page"
                    });

                case 3:

                    return direct({

                        rawGoogleHref: "https://other.com"
                    });

                default:

                    return candidate({

                        type: "UNKNOWN"
                    });
            }
        }
    );

    const result = evaluateCandidateEvidenceCollection(input);

    assert.equal(result.totalCandidates, 1500);

    assert.equal(result.displayedDomainOnly, 300);

    assert.equal(result.directLinkConsistent, 300);

    assert.equal(result.destinationSourceUnknown, 300);

    assert.equal(result.conflicts, 300);

    assert.equal(result.invalid, 300);

    capacity = {

        totalCandidates: result.totalCandidates,

        displayedDomainOnly: result.displayedDomainOnly,

        directLinkConsistent: result.directLinkConsistent,

        destinationSourceUnknown: result.destinationSourceUnknown,

        conflicts: result.conflicts,

        invalid: result.invalid,

        durationMs: result.durationMs
    };
});

function run() {

    let passed = 0;

    console.log("\n=== SEARCH EVIDENCE TESTS ===");

    for (const item of tests) {

        item.operation();

        passed++;

        console.log(`[OK] ${item.name}`);
    }

    console.log("\n=== EVIDENCE RESULTS ===");

    console.table(

        batch.results.map(item => ({

            order: item.candidateOrder,

            domain: item.domain,

            status: item.status,

            reason: item.reason
        }))
    );

    console.log("\n=== SEARCH EVIDENCE REPORT ===");

    console.log(JSON.stringify({

        status: "SUCCESS",

        tests: {

            total: tests.length,

            passed,

            failed: tests.length - passed
        },

        sample: {

            totalCandidates: batch.totalCandidates,

            displayedDomainOnly: batch.displayedDomainOnly,

            directLinkConsistent: batch.directLinkConsistent,

            destinationSourceUnknown: batch.destinationSourceUnknown,

            conflicts: batch.conflicts,

            invalid: batch.invalid
        },

        capacityTest: capacity,

        durationMs: Number(

            (performance.now() - started).toFixed(3)
        ),

        evidenceEvaluationSupport: true,

        opaqueDestinationProtection: true,

        directLinkConsistencySupport: true,

        conflictingEvidenceProtection: true,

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

        `\nSEARCH EVIDENCE TEST: ${passed}/${tests.length} SUCCESS`
    );
}

try {

    run();

} catch (error) {

    console.error("\n=== SEARCH EVIDENCE ERROR ===");

    console.error(error);

    process.exitCode = 1;
}
"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const {
    createPublicSearchResult: publish
} = require("../src/search/search.api.result");

let passed = 0;

function test(name, fn) {

    try {

        fn();
        passed++;
        console.log(`[OK] ${name}`);

    } catch (error) {

        console.error(`[FAIL] ${name}: ${error.stack}`);
        process.exitCode = 1;
    }
}

const statuses = [
    "INCOMPLETE",
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED",
    "TIMEOUT",
    "NETWORK_ERROR",
    "PARSE_ERROR",
    "INTERNAL_ERROR"
];

const restricted = new Set([
    "CAPTCHA",
    "ACCESS_DENIED",
    "RATE_LIMITED",
    "CONSENT_REQUIRED"
]);

function fixture(status = "INCOMPLETE") {

    const flags = {
        rankingVerified: false,
        domainVerified: false,
        destinationUrlsVerified: false,
        scanComplete: false,
        liveNavigationPerformed: false
    };

    const id =
        "job_00000000-0000-4000-8000-000000000001";

    return {
        id,
        state: "COMPLETED",
        payload: {
            type: "SEO_SEARCH",
            keyword: "local fixture",
            targetDomain: "example.com"
        },
        result: {
            result: {
                status,
                taskStatus: "PROCESSED",
                ...flags,
                durationMs: 12.5,
                queue: {
                    jobId: id,
                    browserWorkerId: "PRIVATE_WORKER"
                },
                search: {
                    status,
                    ...flags,
                    result: {
                        status,
                        keyword: "local fixture",
                        targetDomain: "example.com",
                        match: null,
                        scanComplete: false,
                        endOfResultsVerified: false,
                        candidateMatches: [{
                            page: 2,
                            organicRank: 11,
                            siteUrl: "PRIVATE_URL"
                        }]
                    }
                }
            },
            retry: {
                attempts: 1,
                retries: 0,
                durationMs: 15,
                history: [{
                    message: "PRIVATE_ERROR"
                }]
            }
        }
    };
}

for (const status of statuses) {

    test(`Public status: ${status}`, () => {

        const output = publish(fixture(status));

        assert.ok(output);
        assert.equal(output.status, status);
        assert.equal(output.match, null);
        assert.equal(output.rankingVerified, false);
        assert.equal(output.scanComplete, false);

        assert.equal(
            output.accessRestricted,
            restricted.has(status)
        );
    });
}

for (const state of [
    "PENDING",
    "RUNNING",
    "FAILED",
    "CANCELLED"
]) {

    test(`Unfinished or failed state: ${state}`, () => {

        const job = fixture();
        job.state = state;

        assert.equal(publish(job), null);
    });
}

const mutations = [
    ["Missing job", () => null],
    ["Missing envelope", j => {
        delete j.result;
        return j;
    }],
    ["Non-search task", j => {
        j.payload.type = "OTHER";
        return j;
    }],
    ["Unsupported FOUND", j => {
        j.result.result.status = "FOUND";
        return j;
    }],
    ["Unsupported NOT_FOUND", j => {
        j.result.result.status = "NOT_FOUND";
        return j;
    }],
    ["Unsafe ranking flag", j => {
        j.result.result.rankingVerified = true;
        return j;
    }],
    ["Unsafe match", j => {
        j.result.result.search.result.match = {
            organicRank: 1
        };
        return j;
    }],
    ["Unsafe scan completion", j => {
        j.result.result.scanComplete = true;
        return j;
    }],
    ["Unsafe live flag", j => {
        j.result.result.liveNavigationPerformed = true;
        return j;
    }],
    ["Mismatched keyword", j => {
        j.result.result.search.result.keyword = "other";
        return j;
    }],
    ["Mismatched domain", j => {
        j.result.result.search.result.targetDomain =
            "other.example";
        return j;
    }],
    ["Mismatched job ID", j => {
        j.result.result.queue.jobId = "other";
        return j;
    }],
    ["Invalid duration", j => {
        j.result.result.durationMs = Infinity;
        return j;
    }],
    ["Negative duration", j => {
        j.result.result.durationMs = -1;
        return j;
    }],
    ["Invalid retry count", j => {
        j.result.retry.retries = 3;
        return j;
    }],
    ["Invalid attempt count", j => {
        j.result.retry.attempts = 0;
        return j;
    }],
    ["Invalid retry duration", j => {
        j.result.retry.durationMs = NaN;
        return j;
    }],
    ["Missing retry", j => {
        delete j.result.retry;
        return j;
    }],
    ["Mismatched nested status", j => {
        j.result.result.search.status = "CAPTCHA";
        return j;
    }]
];

for (const [name, mutate] of mutations) {

    test(name, () => {
        assert.equal(
            publish(mutate(fixture())),
            null
        );
    });
}

test("Public field allowlist", () => {

    const result = publish(fixture());

    assert.deepEqual(
        Object.keys(result).sort(),
        [
            "status",
            "keyword",
            "targetDomain",
            "match",
            "rankingVerified",
            "domainVerified",
            "destinationUrlsVerified",
            "scanComplete",
            "liveNavigationPerformed",
            "accessRestricted",
            "durationMs",
            "retry"
        ].sort()
    );
});

test("Sensitive information excluded", () => {

    const serialized = JSON.stringify(
        publish(fixture())
    );

    assert.equal(serialized.includes("PRIVATE_"), false);
    assert.equal(serialized.includes("candidateMatches"), false);
    assert.equal(serialized.includes("organicRank"), false);
    assert.equal(serialized.includes("history"), false);
});

test("Valid retry metadata", () => {

    const job = fixture();

    job.result.retry.attempts = 3;
    job.result.retry.retries = 2;

    const output = publish(job);

    assert.equal(output.retry.attempts, 3);
    assert.equal(output.retry.retries, 2);
});

test("Immutable public result", () => {

    const output = publish(fixture());

    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.retry));
});

test("Original job preserved", () => {

    const job = fixture();
    const original = JSON.stringify(job);

    publish(job);

    assert.equal(JSON.stringify(job), original);
});

test("100000 result capacity evaluations", () => {

    const started = performance.now();

    const normal = fixture();
    const blocked = fixture("RATE_LIMITED");
    const invalid = fixture();

    invalid.result.result.rankingVerified = true;

    let incomplete = 0;
    let restrictedCount = 0;
    let rejected = 0;

    for (let i = 0; i < 100000; i++) {

        const mode = i % 4;

        const output = publish(
            mode < 2
                ? normal
                : mode === 2
                    ? blocked
                    : invalid
        );

        if (output === null) {

            rejected++;

        } else {

            assert.equal(output.rankingVerified, false);
            assert.equal(output.match, null);

            if (output.accessRestricted) {
                restrictedCount++;
            } else {
                incomplete++;
            }
        }
    }

    assert.equal(incomplete, 50000);
    assert.equal(restrictedCount, 25000);
    assert.equal(rejected, 25000);

    console.log("CAPACITY " + JSON.stringify({
        evaluations: 100000,
        incomplete,
        restricted: restrictedCount,
        rejected,
        durationMs: Number(
            (performance.now() - started).toFixed(3)
        )
    }));
});

console.log(`TOTAL_PASSED=${passed}`);

if (passed !== 38) {
    process.exitCode = 1;
}
"use strict";

const assert = require("node:assert/strict");
const Fastify = require("fastify");
const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const searchRoutes = require("../src/api/search.routes");

const {
    registerErrorMiddleware
} = require("../src/middleware/error.middleware");

const {
    createSearchRequest
} = require("../src/search/search.request");

const {
    SEARCH_DEFAULTS,
    SEARCH_LIMITS
} = require("../src/search/search.constants");

let passed = 0;

async function test(name, operation) {

    try {

        await operation();

        passed++;

        console.log(`[OK] ${name}`);

    } catch (error) {

        console.error(`[FAIL] ${name}: ${error.message}`);

        process.exitCode = 1;
    }
}

async function main() {

    const apiKey = randomUUID() + randomUUID();

    const jobs = new Map();

    let enqueueCalls = 0;
    let closing = false;
    let remainingCapacity = 10000;
    let forceCapacityError = false;

    const queue = {

        enqueue(payload) {

            if (forceCapacityError) {

                throw new Error("Queue capacity reached.");
            }

            enqueueCalls++;

            const job = {
                id: "job_" + randomUUID(),
                state: "PENDING",
                payload: structuredClone(payload),
                result: null,
                attempts: 0,
                createdAt: new Date().toISOString(),
                startedAt: null,
                completedAt: null,
                durationMs: null
            };

            jobs.set(job.id, job);

            return job;
        },

        getJob(id) {

            return jobs.get(id) ?? null;
        },

        listJobs() {

            return [...jobs.values()];
        },

        cancelJob(id) {

            const job = jobs.get(id);

            job.state = "CANCELLED";

            return job;
        },

        removeJob(id) {

            return jobs.delete(id);
        },

        getStatus() {

            return {
                closing,
                queue: {
                    remainingCapacity,
                    pending: jobs.size,
                    totalJobs: jobs.size
                }
            };
        },

        async run() {

            throw new Error("Unexpected queue execution.");
        }
    };

    const app = Fastify({

        logger: false,

        bodyLimit: 65536,

        ajv: {
            customOptions: {
                removeAdditional: false
            }
        }
    });

    const base = {
        keyword: "istanbul web tasarim",
        targetDomain: "example.com"
    };

    async function submit(payload, auth = true) {

        const response = await app.inject({

            method: "POST",

            url: "/api/search",

            headers: auth
                ? { "x-api-key": apiKey }
                : {},

            payload
        });

        return {
            status: response.statusCode,
            body: response.json()
        };
    }

    async function accept(name, payload, inspect) {

        await test(name, async () => {

            const before = enqueueCalls;

            const expected = createSearchRequest(payload);

            const response = await submit(payload);

            assert.equal(response.status, 202);

            assert.equal(enqueueCalls, before + 1);

            const job = [...jobs.values()].at(-1);

            assert.deepEqual(job.payload, {
                type: "SEO_SEARCH",
                ...expected
            });

            assert.equal(response.body.data.id, job.id);

            assert.equal(response.body.data.state, "PENDING");

            assert.equal(response.body.data.result, null);

            assert.deepEqual(
                response.body.data.payload,
                expected
            );

            if (inspect) {

                inspect(job.payload);
            }
        });
    }

    async function reject(name, payload, status = 422) {

        await test(name, async () => {

            const before = enqueueCalls;

            const response = await submit(payload);

            assert.equal(response.status, status);

            assert.equal(enqueueCalls, before);
        });
    }

    let capacity = null;

    try {

        registerErrorMiddleware(app);

        await app.register(searchRoutes, {
            queueService: queue,
            apiKey
        });

        await app.ready();

        await test("Central defaults unchanged", () => {

            assert.equal(SEARCH_DEFAULTS.maxPages, 10);
            assert.equal(SEARCH_DEFAULTS.language, "tr");
            assert.equal(SEARCH_DEFAULTS.country, "TR");
            assert.equal(SEARCH_DEFAULTS.includeSubdomains, false);
            assert.equal(SEARCH_LIMITS.maxKeywordLength, 500);
            assert.equal(SEARCH_LIMITS.maxPages, 100);
        });

        await accept("Default request", base);

        await accept("Keyword trimming", {
            ...base,
            keyword: "  seo test  "
        }, payload => {
            assert.equal(payload.keyword, "seo test");
        });

        await accept("Domain normalization", {
            ...base,
            targetDomain: "EXAMPLE.COM"
        }, payload => {
            assert.equal(payload.targetDomain, "example.com");
        });

        await accept("Minimum keyword length", {
            ...base,
            keyword: "a"
        });

        await accept("Maximum keyword length", {
            ...base,
            keyword: "a".repeat(500)
        });

        await accept("Turkish keyword", {
            ...base,
            keyword: "İstanbul web tasarımı"
        });

        await accept("Minimum page count", {
            ...base,
            maxPages: 1
        });

        await accept("Previous maximum page count", {
            ...base,
            maxPages: 10
        });

        await accept("Extended page count", {
            ...base,
            maxPages: 11
        });

        await accept("Maximum page count", {
            ...base,
            maxPages: 100
        });

        await accept("Turkish language", {
            ...base,
            language: "tr"
        });

        await accept("English language", {
            ...base,
            language: "en"
        });

        await accept("Regional English language", {
            ...base,
            language: "en-US"
        });

        await accept("Regional Turkish language", {
            ...base,
            language: "tr-TR"
        });

        await accept("Regional German language", {
            ...base,
            language: "de-DE",
            country: "DE"
        });

        await accept("Explicit subdomain inclusion", {
            ...base,
            includeSubdomains: true
        });

        await accept("Explicit subdomain exclusion", {
            ...base,
            includeSubdomains: false
        });

        await accept("All request parameters", {
            keyword: "technical seo",
            targetDomain: "example.org",
            maxPages: 75,
            language: "en-GB",
            country: "GB",
            includeSubdomains: true
        });

        await reject("Missing keyword", {
            targetDomain: "example.com"
        });

        await reject("Missing domain", {
            keyword: "seo"
        });

        await reject("Empty keyword", {
            ...base,
            keyword: ""
        });

        await reject("Whitespace keyword", {
            ...base,
            keyword: "   "
        });

        await reject("Control character keyword", {
            ...base,
            keyword: "seo\u0000test"
        });

        await reject("Keyword exceeds 500 characters", {
            ...base,
            keyword: "a".repeat(501)
        });

        await reject("Former 512 character limit rejected", {
            ...base,
            keyword: "a".repeat(512)
        });

        await reject("Invalid URL as target domain", {
            ...base,
            targetDomain: "https://example.com/path"
        });

        await reject("Invalid domain whitespace", {
            ...base,
            targetDomain: "example .com"
        });

        await reject("Zero pages", {
            ...base,
            maxPages: 0
        });

        await reject("Negative pages", {
            ...base,
            maxPages: -1
        });

        await reject("Pages exceed maximum", {
            ...base,
            maxPages: 101
        });

        await reject("Fractional pages", {
            ...base,
            maxPages: 1.5
        });

        await reject("Invalid uppercase language", {
            ...base,
            language: "EN"
        });

        await reject("Invalid regional language", {
            ...base,
            language: "en-us"
        });

        await reject("Invalid language separator", {
            ...base,
            language: "en_US"
        });

        await reject("Invalid country case", {
            ...base,
            country: "tr"
        });

        await reject("Invalid country length", {
            ...base,
            country: "TUR"
        });

        await reject("Invalid subdomain option", {
            ...base,
            includeSubdomains: "invalid"
        });

        await reject("Unknown request property", {
            ...base,
            unknown: true
        });

        await reject("External task type rejected", {
            ...base,
            type: "SEO_SEARCH"
        });

        await reject("External result rejected", {
            ...base,
            result: { status: "FOUND" }
        });

        await reject("External ranking flag rejected", {
            ...base,
            rankingVerified: true
        });

        await test("Unauthorized request not enqueued", async () => {

            const before = enqueueCalls;

            const response = await submit(base, false);

            assert.equal(response.status, 401);

            assert.equal(enqueueCalls, before);
        });

        await test("Closing service rejects valid request", async () => {

            closing = true;

            const before = enqueueCalls;

            try {

                const response = await submit(base);

                assert.equal(response.status, 503);

                assert.equal(enqueueCalls, before);

            } finally {

                closing = false;
            }
        });

        await test("Full queue rejects valid request", async () => {

            remainingCapacity = 0;

            const before = enqueueCalls;

            try {

                const response = await submit(base);

                assert.equal(response.status, 429);

                assert.equal(enqueueCalls, before);

            } finally {

                remainingCapacity = 10000;
            }
        });

        await test("Queue capacity race handled", async () => {

            forceCapacityError = true;

            const before = enqueueCalls;

            try {

                const response = await submit(base);

                assert.equal(response.status, 429);

                assert.equal(enqueueCalls, before);

            } finally {

                forceCapacityError = false;
            }
        });

        await test("GET returns normalized request", async () => {

            const response = await submit({
                ...base,
                maxPages: 100,
                language: "en-US"
            });

            assert.equal(response.status, 202);

            const id = response.body.data.id;

            const fetched = await app.inject({

                method: "GET",

                url: "/api/search/" + id,

                headers: {
                    "x-api-key": apiKey
                }
            });

            assert.equal(fetched.statusCode, 200);

            const data = fetched.json().data;

            assert.equal(data.payload.maxPages, 100);

            assert.equal(data.payload.language, "en-US");

            assert.equal(data.result, null);
        });

        await test("1000 request capacity and isolation", async () => {

            const total = 1000;

            const before = enqueueCalls;

            const started = performance.now();

            let accepted = 0;
            let rejected = 0;
            let invalidResults = 0;

            const ids = new Set();

            for (let offset = 0; offset < total; offset += 100) {

                const batch = Array.from(
                    { length: 100 },
                    (_, index) => {

                        const number = offset + index;

                        const valid = number % 2 === 0;

                        const payload = {
                            ...base,
                            keyword: "capacity-" + number,
                            maxPages: valid ? 100 : 101,
                            language: "en-US"
                        };

                        return submit(payload).then(response => ({
                            response,
                            payload,
                            valid
                        }));
                    }
                );

                const results = await Promise.all(batch);

                for (const item of results) {

                    const { response, payload, valid } = item;

                    if (valid && response.status === 202) {

                        accepted++;

                        const data = response.body.data;

                        const job = jobs.get(data.id);

                        ids.add(data.id);

                        if (
                            !job ||
                            job.payload.keyword !== payload.keyword ||
                            job.payload.maxPages !== 100 ||
                            job.payload.language !== "en-US" ||
                            data.result !== null
                        ) {

                            invalidResults++;
                        }

                    } else if (
                        !valid &&
                        response.status === 422
                    ) {

                        rejected++;

                    } else {

                        invalidResults++;
                    }
                }
            }

            const durationMs = Number(
                (performance.now() - started).toFixed(3)
            );

            capacity = {
                requests: total,
                accepted,
                rejected,
                invalidResults,
                uniqueJobs: ids.size,
                enqueueCalls: enqueueCalls - before,
                concurrency: 100,
                durationMs,
                requestsPerSecond: Number(
                    (total * 1000 / durationMs).toFixed(2)
                )
            };

            assert.equal(accepted, 500);

            assert.equal(rejected, 500);

            assert.equal(invalidResults, 0);

            assert.equal(ids.size, 500);

            assert.equal(enqueueCalls - before, 500);
        });

    } finally {

        await app.close();
    }

    await test("Fastify shutdown verified", async () => {

        await assert.rejects(
            app.inject({
                method: "GET",
                url: "/api/queue/jobs"
            })
        );
    });

    console.log(
        "CAPACITY_JSON=" + JSON.stringify(capacity)
    );

    console.log(`TEST_RESULT=${passed}/49`);

    if (passed !== 49) {

        process.exitCode = 1;
    }
}

main().catch(error => {

    console.error(`[FAIL] Fatal: ${error.message}`);

    process.exitCode = 1;
});
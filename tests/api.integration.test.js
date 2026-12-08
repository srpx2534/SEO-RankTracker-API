"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createServer } = require("../src/server");
const config = require("../src/config/server.config");

let passed = 0;

const warnings = [];

process.on("warning", warning => {
    warnings.push({
        code: warning.code,
        name: warning.name
    });
});

async function test(name, operation) {
    await operation();
    passed++;
    console.log(`[OK] ${name}`);
}

async function run() {

    let server;
    let secondServer;
    let restartedServer;
    let address;
    let port;
    let jobId;

    const apiKey = config.apiKey;

    const unknownProfile = "profile_" + randomUUID();
    const unknownWorker = "worker_" + randomUUID();
    const unknownJob = "job_" + randomUUID();

    const routes = [
        ["GET", "/api/system/status"],
        ["GET", "/api/system/resources"],
        ["GET", "/api/system/queue"],

        ["GET", "/api/profiles"],
        ["GET", "/api/profiles/status"],
        ["GET", "/api/profiles/" + unknownProfile],

        ["GET", "/api/browsers"],
        ["GET", "/api/browsers/status"],
        ["GET", "/api/browsers/health"],

        ["POST", "/api/browsers/start"],
        ["POST", "/api/browsers/stop"],

        ["POST", "/api/search"],
        ["GET", "/api/search/" + unknownJob],

        ["GET", "/api/queue/jobs"],
        ["POST", "/api/queue/run"],
        ["POST", "/api/queue/jobs/" + unknownJob + "/cancel"],
        ["DELETE", "/api/queue/jobs/" + unknownJob]
    ];

    async function request(method, path, options = {}) {

        const headers = {};

        if (options.auth !== false) {
            headers["x-api-key"] =
                options.apiKey ?? apiKey;
        }

        let body;

        if (options.raw !== undefined) {
            headers["content-type"] = "application/json";
            body = options.raw;
        } else if (options.payload !== undefined) {
            headers["content-type"] = "application/json";
            body = JSON.stringify(options.payload);
        }

        const response = await fetch(address + path, {
            method,
            headers,
            body,
            signal: AbortSignal.timeout(15000)
        });

        const text = await response.text();

        return {
            status: response.status,
            text,
            body: JSON.parse(text)
        };
    }

    const get = path => request("GET", path);

    const post = (path, payload = {}) =>
        request("POST", path, { payload });

    const search = (payload = {}) =>
        post("/api/search", {
            keyword: "final integration test",
            targetDomain: "example.com",
            ...payload
        });

    try {

        await test("Real environment configuration", () => {
            assert.equal(typeof apiKey, "string");
            assert.ok(apiKey.trim().length > 0);
            assert.ok(Number.isInteger(config.port));
            assert.ok(config.port > 0);
        });

        await test("Default native logger initialization", async () => {
            server = await createServer();
            assert.ok(server.app.log);
            assert.equal(typeof server.app.log.child, "function");
        });

        await test("Real service initialization", () => {
            assert.ok(server.services.profileManager);
            assert.ok(server.services.connectionManager);
            assert.ok(server.services.browserManager);
            assert.ok(server.services.queueService);
        });

        await test("Local HTTP listener startup", async () => {
            address = await server.start({
                host: "127.0.0.1",
                port: 0
            });

            port = server.app.server.address().port;

            assert.ok(port > 0);
            assert.equal(server.app.server.listening, true);

            console.log(`[INFO] Test address: ${address}`);
        });

        await test("All 17 endpoints authentication protection", async () => {

            for (const [method, path] of routes) {

                const response = await request(method, path, {
                    auth: false,
                    ...(method === "POST"
                        ? { payload: {} }
                        : {})
                });

                assert.equal(
                    response.status,
                    401,
                    `${method} ${path}`
                );
            }
        });

        await test("Invalid API key protection", async () => {
            const response = await request(
                "GET",
                "/api/system/status",
                { apiKey: "invalid-key" }
            );

            assert.equal(response.status, 401);
        });

        await test("Real API key authentication", async () => {
            const response = await get("/api/system/status");

            assert.equal(response.status, 200);
            assert.equal(response.body.success, true);
        });

        await test("System availability reporting", async () => {
            const response = await get("/api/system/status");

            assert.equal(response.body.data.apiOnline, true);
            assert.equal(response.body.data.operational, false);
        });

        await test("System resource reporting", async () => {
            const response = await get("/api/system/resources");

            assert.equal(response.status, 200);
            assert.ok(response.body.data.memory.totalMB > 0);
            assert.ok(response.body.data.logicalCpus > 0);
        });

        await test("Profile configuration consistency", async () => {
            const profile = await get("/api/profiles/status");
            const system = await get("/api/system/status");

            assert.equal(profile.status, 200);

            assert.equal(
                profile.body.data.targetProfiles,
                system.body.data.profiles.targetProfiles
            );
        });

        await test("Profile inventory endpoint", async () => {
            const response = await get("/api/profiles?limit=10");

            assert.equal(response.status, 200);
            assert.ok(Array.isArray(response.body.data.items));
        });

        await test("Unknown profile protection", async () => {
            const response = await get(
                "/api/profiles/" + unknownProfile
            );

            assert.equal(response.status, 404);
        });

        await test("Invalid profile identifier protection", async () => {
            const response = await get("/api/profiles/invalid");

            assert.equal(response.status, 422);
        });

        await test("Empty browser inventory", async () => {
            const response = await get("/api/browsers");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.total, 0);
        });

        await test("Browser capacity configuration", async () => {
            const response = await get("/api/browsers/status");

            assert.equal(response.status, 200);
            assert.ok(response.body.data.pool.maxBrowsers >= 1);
        });

        await test("Browser health endpoint", async () => {
            const response = await get("/api/browsers/health");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.total, 0);
        });

        await test("Unavailable default launcher protection", async () => {
            const response = await post("/api/browsers/start");

            assert.equal(response.status, 503);

            assert.equal(
                server.services.browserManager
                    .getStatus().pool.totalBrowsers,
                0
            );
        });

        await test("Unknown browser shutdown protection", async () => {
            const response = await post("/api/browsers/stop", {
                workerId: unknownWorker
            });

            assert.equal(response.status, 404);
        });

        await test("Unknown request property protection", async () => {
            const response = await search({
                unexpectedField: true
            });

            assert.equal(response.status, 422);
        });

        await test("Invalid search domain protection", async () => {
            const response = await search({
                targetDomain: "https://example.com"
            });

            assert.equal(response.status, 422);
        });

        await test("Invalid JSON protection", async () => {
            const response = await request(
                "POST",
                "/api/search",
                { raw: '{"keyword":' }
            );

            assert.equal(response.status, 400);
        });

        await test("Request body size protection", async () => {
            const response = await search({
                keyword: "a".repeat(70000)
            });

            assert.equal(response.status, 413);
        });

        await test("Invalid pagination protection", async () => {
            const response = await get(
                "/api/queue/jobs?limit=1001"
            );

            assert.equal(response.status, 422);
        });

        await test("Invalid request queue isolation", async () => {
            const response = await get("/api/system/queue");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.queue.totalJobs, 0);
        });

        await test("Real search job submission", async () => {
            const response = await search();

            assert.equal(response.status, 202);

            jobId = response.body.data.id;

            assert.equal(response.body.data.state, "PENDING");
            assert.equal(response.body.data.result, null);
        });

        await test("Search job lookup", async () => {
            const response = await get("/api/search/" + jobId);

            assert.equal(response.status, 200);
            assert.equal(response.body.data.id, jobId);
        });

        await test("Unknown job protection", async () => {
            const response = await get(
                "/api/search/" + unknownJob
            );

            assert.equal(response.status, 404);
        });

        await test("Queue inventory consistency", async () => {
            const response = await get("/api/queue/jobs");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.pagination.total, 1);
            assert.equal(response.body.data.items[0].id, jobId);
        });

        await test("Unavailable execution protection", async () => {
            const response = await post("/api/queue/run");

            assert.equal(response.status, 503);

            assert.equal(
                server.services.queueService.getJob(jobId).state,
                "PENDING"
            );
        });

        await test("Pending job deletion protection", async () => {
            const response = await request(
                "DELETE",
                "/api/queue/jobs/" + jobId
            );

            assert.equal(response.status, 409);
        });

        await test("Pending job cancellation", async () => {
            const response = await post(
                "/api/queue/jobs/" + jobId + "/cancel"
            );

            assert.equal(response.status, 200);
            assert.equal(response.body.data.state, "CANCELLED");
        });

        await test("Terminal job removal", async () => {
            const response = await request(
                "DELETE",
                "/api/queue/jobs/" + jobId
            );

            assert.equal(response.status, 200);
            assert.equal(response.body.data.removed, true);
        });

        await test("Empty queue execution protection", async () => {
            const response = await post("/api/queue/run");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.reason, "QUEUE_EMPTY");
        });

        await test("Central unknown endpoint handling", async () => {
            const response = await get("/api/not-found");

            assert.equal(response.status, 404);
            assert.equal(response.body.error.code, "NOT_FOUND");
        });

        await test("Sensitive configuration isolation", async () => {

            for (const path of [
                "/api/system/status",
                "/api/system/resources",
                "/api/profiles/status",
                "/api/browsers/status",
                "/api/queue/jobs"
            ]) {

                const response = await get(path);

                assert.equal(response.status, 200);

                for (const secret of [
                    apiKey,
                    "serviceKey",
                    "profileDirectory",
                    "password"
                ]) {
                    assert.equal(
                        response.text.includes(secret),
                        false
                    );
                }
            }
        });

        let performanceReport;

        await test("100 concurrent HTTP requests", async () => {

            const started = performance.now();

            const durations = [];

            const responses = await Promise.all(
                Array.from({ length: 100 }, async () => {

                    const requestStarted = performance.now();

                    const response = await get(
                        "/api/browsers/status"
                    );

                    durations.push(
                        performance.now() - requestStarted
                    );

                    return response;
                })
            );

            const elapsed = performance.now() - started;

            assert.ok(
                responses.every(response => response.status === 200)
            );

            const requestIds = new Set(
                responses.map(response => response.body.requestId)
            );

            assert.equal(requestIds.size, 100);

            durations.sort((a, b) => a - b);

            performanceReport = {
                requests: 100,
                successful: 100,
                failed: 0,
                uniqueRequestIds: requestIds.size,
                totalDurationMs: Math.round(elapsed),
                averageResponseMs: Math.round(
                    durations.reduce((a, b) => a + b, 0) / 100
                ),
                p95ResponseMs: Math.round(durations[94]),
                maxResponseMs: Math.round(durations[99]),
                requestsPerSecond: Number(
                    (100 / (elapsed / 1000)).toFixed(2)
                )
            };
        });

        await test("Service recovery after concurrent requests", async () => {
            const response = await get("/api/system/status");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.apiOnline, true);
        });

        await test("Port collision protection", async () => {

            secondServer = await createServer();

            await assert.rejects(
                secondServer.start({
                    host: "127.0.0.1",
                    port
                }),
                error => error.code === "EADDRINUSE"
            );

            await secondServer.shutdown();

            assert.equal(server.app.server.listening, true);
        });

        await test("Final resource consistency", () => {

            assert.equal(
                server.services.browserManager
                    .getStatus().pool.totalBrowsers,
                0
            );

            assert.equal(
                server.services.queueService
                    .getStatus().queue.totalJobs,
                0
            );
        });

        await test("Graceful server shutdown", async () => {
            const result = await server.shutdown();

            assert.equal(result.success, true);
            assert.equal(result.remainingBrowsers, 0);
            assert.equal(server.app.server.listening, false);
        });

        await test("Closed listener protection", async () => {
            await assert.rejects(
                fetch(address + "/api/system/status", {
                    signal: AbortSignal.timeout(2000)
                })
            );
        });

        await test("Repeated shutdown safety", async () => {
            const result = await server.shutdown();

            assert.equal(result.success, true);
        });

        await test("Server restart on released port", async () => {

            restartedServer = await createServer();

            address = await restartedServer.start({
                host: "127.0.0.1",
                port
            });

            const response = await get("/api/system/status");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.apiOnline, true);
        });

        await test("Restarted server resource isolation", async () => {

            const response = await get("/api/system/queue");

            assert.equal(response.status, 200);
            assert.equal(response.body.data.queue.totalJobs, 0);

            assert.equal(
                restartedServer.services.browserManager
                    .getStatus().pool.totalBrowsers,
                0
            );
        });

        await test("Restarted server graceful shutdown", async () => {

            const result = await restartedServer.shutdown();

            assert.equal(result.success, true);

            assert.equal(
                restartedServer.app.server.listening,
                false
            );
        });

        await test("Fastify deprecation warning protection", async () => {

            await new Promise(resolve => setImmediate(resolve));

            assert.equal(
                warnings.some(warning =>
                    warning.code === "FSTDEP023"
                ),
                false
            );
        });

        console.log("\n=== HTTP PERFORMANCE REPORT ===");

        console.log(JSON.stringify(
            performanceReport,
            null,
            4
        ));

    } finally {

        for (const instance of [
            restartedServer,
            secondServer,
            server
        ]) {

            if (instance) {
                await instance.shutdown();
            }
        }
    }

    assert.equal(passed, 46);

    console.log("\n=== FINAL REST API REPORT ===");

    console.log(JSON.stringify({
        status: "SUCCESS",
        endpoints: routes.length,
        realEnvironmentConfiguration: true,
        defaultLogger: true,
        realHttpListener: true,
        authentication: true,
        requestBodyProtection: true,
        validationProtection: true,
        concurrentRequests: 100,
        portCollisionProtection: true,
        restartProtection: true,
        gracefulShutdown: true,
        remainingBrowsers: 0,
        remainingJobs: 0,
        openHttpListeners: 0,
        realBrowserLaunches: 0,
        realGoogleRequests: 0,
        warnings
    }, null, 4));

    console.log(
        `\nFINAL REST API TEST: ${passed}/46 SUCCESS`
    );
}

run().catch(error => {
    console.error("\n=== FINAL REST API ERROR ===");
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
"use strict";

const createAuthMiddleware = require(
    "../middleware/auth.middleware"
);

const {
    ApiError
} = require("../middleware/error.middleware");

const {
    successResponse
} = require("../utils/helpers");

const WORKER_ID_PATTERN =
    /^worker_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function publicBrowser(browser) {

    return {
        id: browser.id ?? browser.workerId ?? null,
        state: browser.state ?? null,
        busy: browser.busy === true,
        createdAt: browser.createdAt ?? null,
        startedAt: browser.startedAt ?? null,
        stoppedAt: browser.stoppedAt ?? null,
        launchMs: browser.launchMs ?? null,
        uptimeMs: browser.uptimeMs ?? null
    };
}

function publicPool(pool) {

    return {
        maxBrowsers: pool.maxBrowsers,
        totalBrowsers: pool.totalBrowsers,
        starting: pool.starting,
        ready: pool.ready,
        stopping: pool.stopping,
        stopped: pool.stopped,
        errors: pool.errors,
        busy: pool.busy,
        available: pool.available,
        remainingCapacity: pool.remainingCapacity,
        closing: pool.closing
    };
}

function publicMetrics(metrics) {

    return {
        totalTasks: metrics.totalTasks,
        successfulTasks: metrics.successfulTasks,
        failedTasks: metrics.failedTasks,
        activeTasks: metrics.activeTasks,
        completedTasks: metrics.completedTasks,
        averageTaskDurationMs: metrics.averageTaskDurationMs,
        successRate: metrics.successRate
    };
}

async function browserRoutes(app, options = {}) {

    const manager = options.browserManager;

    const requiredMethods = [
        "getStatus",
        "listBrowsers",
        "startBrowser",
        "stopBrowser",
        "checkHealth"
    ];

    if (
        !manager ||
        requiredMethods.some(
            method => typeof manager[method] !== "function"
        )
    ) {
        throw new TypeError(
            "Valid browser manager is required."
        );
    }

    const connectionManager = options.connectionManager;

    if (
        !connectionManager ||
        typeof connectionManager.getStatus !== "function"
    ) {
        throw new TypeError(
            "Valid connection manager is required."
        );
    }

    const authenticate = createAuthMiddleware({
        apiKey: options.apiKey
    });

    let managementBusy = false;

    async function exclusive(operation) {

        if (managementBusy) {
            throw new ApiError(409);
        }

        managementBusy = true;

        try {
            return await operation();
        } finally {
            managementBusy = false;
        }
    }

    app.addHook("onRequest", authenticate);

    app.get("/api/browsers", async request => {

        const browsers = await manager.listBrowsers();

        return successResponse({
            total: browsers.length,
            items: browsers.map(publicBrowser)
        }, request.id);
    });

    app.get("/api/browsers/status", async request => {

        const status = manager.getStatus();

        return successResponse({
            managementBusy,
            pool: publicPool(status.pool),
            metrics: publicMetrics(status.metrics),
            timestamp: new Date().toISOString()
        }, request.id);
    });

    app.get("/api/browsers/health", async request => {

        const health = await manager.checkHealth();

        return successResponse({
            total: health.total,
            healthy: health.healthy,
            unhealthy: health.unhealthy,
            browsers: health.browsers.map(browser => ({
                id: browser.id ?? browser.workerId ?? null,
                healthy: browser.healthy === true,
                connected: browser.connected === true,
                responsive: browser.responsive === true,
                browserVersion: browser.browserVersion ?? null,
                pageCount: browser.pageCount ?? null,
                responseMs: browser.responseMs ?? null,
                checkedAt: browser.checkedAt ?? null
            }))
        }, request.id);
    });

    app.post("/api/browsers/start", {

        schema: {
            body: {
                type: "object",
                additionalProperties: false,
                maxProperties: 0
            }
        }

    }, async (request, reply) => {

        if (
            request.body &&
            Object.keys(request.body).length > 0
        ) {
            throw new ApiError(422);
        }

        return exclusive(async () => {

            const connection =
                connectionManager.getStatus();

            if (
                connection.ready !== true ||
                connection.mode !== "DIRECT"
            ) {
                throw new ApiError(503);
            }

            const before = manager.getStatus().pool;

            if (before.closing) {
                throw new ApiError(503);
            }

            if (before.remainingCapacity < 1) {
                throw new ApiError(409);
            }

            const existingIds = new Set(
                (await manager.listBrowsers()).map(
                    browser => browser.id ?? browser.workerId
                )
            );

            await manager.startBrowser();

            const browsers = await manager.listBrowsers();

            const created = browsers.filter(browser =>
                !existingIds.has(
                    browser.id ?? browser.workerId
                )
            );

            if (created.length !== 1) {
                throw new ApiError(500);
            }

            reply.code(201);

            return successResponse({
                browser: publicBrowser(created[0]),
                pool: publicPool(manager.getStatus().pool)
            }, request.id);
        });
    });

    app.post("/api/browsers/stop", {

        schema: {
            body: {
                type: "object",
                required: ["workerId"],
                additionalProperties: false,
                properties: {
                    workerId: {
                        type: "string",
                        pattern: WORKER_ID_PATTERN.source
                    }
                }
            }
        }

    }, async request => {

        return exclusive(async () => {

            const workerId = request.body.workerId;

            const browsers = await manager.listBrowsers();

            const browser = browsers.find(item =>
                (item.id ?? item.workerId) === workerId
            );

            if (!browser) {
                throw new ApiError(404);
            }

            if (
                browser.busy === true ||
                browser.state === "STARTING" ||
                browser.state === "STOPPING"
            ) {
                throw new ApiError(409);
            }

            try {

                await manager.stopBrowser(workerId);

            } catch (error) {

                const current = (
                    await manager.listBrowsers()
                ).find(item =>
                    (item.id ?? item.workerId) === workerId
                );

                if (current?.busy === true) {
                    throw new ApiError(409);
                }

                throw error;
            }

            const remaining = await manager.listBrowsers();

            if (remaining.some(item =>
                (item.id ?? item.workerId) === workerId
            )) {
                throw new ApiError(500);
            }

            return successResponse({
                workerId,
                stopped: true,
                pool: publicPool(manager.getStatus().pool)
            }, request.id);
        });
    });
}

module.exports = browserRoutes;
"use strict";

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    ApiError
} = require("../middleware/error.middleware");

const createAuthMiddleware = require(
    "../middleware/auth.middleware"
);

const {
    getSystemStatus,
    getCpuSnapshot,
    calculateCpuUsage,
    successResponse
} = require("../utils/helpers");

function requireService(service, name) {

    if (
        !service ||
        typeof service.getStatus !== "function"
    ) {

        throw new TypeError(
            `${name} service is required.`
        );
    }

    return service;
}

async function systemRoutes(app, options = {}) {

    const browserManager = requireService(
        options.browserManager,
        "Browser manager"
    );

    const queueService = requireService(
        options.queueService,
        "Queue"
    );

    const profileManager = requireService(
        options.profileManager,
        "Profile manager"
    );

    const connectionManager = requireService(
        options.connectionManager,
        "Connection manager"
    );

    const authenticate = createAuthMiddleware({
        apiKey: options.apiKey
    });

    const cpuSampleMs = options.cpuSampleMs ?? 250;

    if (
        !Number.isSafeInteger(cpuSampleMs) ||
        cpuSampleMs < 50 ||
        cpuSampleMs > 2000
    ) {

        throw new RangeError(
            "Invalid CPU sampling interval."
        );
    }

    const startedAt = Date.now();

    let resourcePromise = null;

    function getResources() {

        if (resourcePromise) {

            return resourcePromise;
        }

        resourcePromise = (async () => {

            const before = getCpuSnapshot();

            await sleep(cpuSampleMs);

            const after = getCpuSnapshot();

            return {

                ...getSystemStatus(),

                cpu: {

                    usagePercent: calculateCpuUsage(
                        before,
                        after
                    ),

                    sampleIntervalMs: cpuSampleMs
                }
            };

        })().finally(() => {

            resourcePromise = null;
        });

        return resourcePromise;
    }

    app.addHook("onRequest", authenticate);

    app.get("/api/system/status", async request => {

        const browserStatus =
            browserManager.getStatus();

        const queueStatus =
            queueService.getStatus();

        const profileStatus =
            await profileManager.getStatus();

        const connectionStatus =
            connectionManager.getStatus();

        const operational =

            connectionStatus.ready === true &&

            queueStatus.closing === false &&

            browserStatus.pool.closing === false &&

            browserStatus.pool.ready > 0;

        const data = {

            service: "seo-ranktracker-api",

            status: operational
                ? "READY"
                : "NOT_READY",

            apiOnline: true,

            operational,

            uptimeSeconds: Math.max(

                0,

                Math.floor(
                    (Date.now() - startedAt) / 1000
                )
            ),

            timestamp: new Date().toISOString(),

            connection: {

                mode: connectionStatus.mode,

                ready: connectionStatus.ready,

                proxyEnabled:
                    connectionStatus.proxyEnabled,

                configuredProxies:
                    connectionStatus.configuredProxies,

                enabledProxies:
                    connectionStatus.enabledProxies
            },

            browsers: {

                capacity:
                    browserStatus.pool.maxBrowsers,

                total:
                    browserStatus.pool.totalBrowsers,

                ready:
                    browserStatus.pool.ready,

                available:
                    browserStatus.pool.available,

                busy:
                    browserStatus.pool.busy,

                errors:
                    browserStatus.pool.errors
            },

            queue: {

                totalJobs:
                    queueStatus.queue.totalJobs,

                pending:
                    queueStatus.queue.pending,

                running:
                    queueStatus.queue.running,

                completed:
                    queueStatus.queue.completed,

                failed:
                    queueStatus.queue.failed,

                cancelled:
                    queueStatus.queue.cancelled
            },

            profiles: {

                totalProfiles:
                    profileStatus.totalProfiles ?? null,

                targetProfiles:
                    profileStatus.targetProfiles ??
                    profileStatus.targetProfileCount ??
                    profileStatus.profileCount ??
                    null
            }
        };

        return successResponse(
            data,
            request.id
        );
    });

    app.get("/api/system/resources", async request => {

        const resources = await getResources();

        return successResponse(
            resources,
            request.id
        );
    });

    app.get("/api/system/queue", async request => {

        const status = queueService.getStatus();

        if (!status.queue || !status.scheduler) {

            throw new ApiError(503);
        }

        const queue = status.queue;

        const scheduler = status.scheduler;

        return successResponse({

            closing: status.closing,

            concurrency: status.concurrency,

            queue: {

                maxJobs: queue.maxJobs,

                totalJobs: queue.totalJobs,

                pending: queue.pending,

                running: queue.running,

                completed: queue.completed,

                failed: queue.failed,

                cancelled: queue.cancelled,

                processed: queue.processed,

                remainingCapacity:
                    queue.remainingCapacity,

                averageDurationMs:
                    queue.averageDurationMs,

                successRate:
                    queue.successRate
            },

            scheduler: {

                state: scheduler.state,

                concurrency: scheduler.concurrency,

                totalWorkers:
                    scheduler.totalWorkers,

                busyWorkers:
                    scheduler.busyWorkers,

                idleWorkers:
                    scheduler.idleWorkers,

                stoppedWorkers:
                    scheduler.stoppedWorkers,

                metrics: {

                    totalRuns:
                        scheduler.metrics.totalRuns,

                    completedRuns:
                        scheduler.metrics.completedRuns,

                    failedRuns:
                        scheduler.metrics.failedRuns,

                    processedJobs:
                        scheduler.metrics.processedJobs,

                    successfulJobs:
                        scheduler.metrics.successfulJobs,

                    failedJobs:
                        scheduler.metrics.failedJobs,

                    activeJobs:
                        scheduler.metrics.activeJobs,

                    peakActiveJobs:
                        scheduler.metrics.peakActiveJobs,

                    successRate:
                        scheduler.metrics.successRate
                }
            },

            timestamp: new Date().toISOString()

        }, request.id);
    });
}

module.exports = systemRoutes;
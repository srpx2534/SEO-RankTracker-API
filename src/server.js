"use strict";

const Fastify = require("fastify");
const { randomUUID } = require("node:crypto");

const serverConfig = require("./config/server.config");
const browserConfig = require("./config/browser.config");

const ProfileManager = require("./profiles/profile.manager");
const ConnectionManager = require("./proxies/connection.manager");
const BrowserManager = require("./browsers/browser.manager");
const BrowserQueueService = require("./queue/browser.queue.service");

const {
    createSearchQueueHandler
} = require("./search/search.queue.handler");

const systemRoutes = require("./api/system.routes");
const profileRoutes = require("./api/profile.routes");
const browserRoutes = require("./api/browser.routes");
const searchRoutes = require("./api/search.routes");

const {
    registerErrorMiddleware
} = require("./middleware/error.middleware");

const {
    ApiError
} = require("./middleware/error.middleware");

const pino = require("pino");

async function unavailableLauncher() {
    throw new ApiError(503);
}

async function unavailableSearchHandler() {
    const error = new Error("Search integration unavailable.");
    error.code = "SEARCH_NOT_IMPLEMENTED";
    throw error;
}

async function createServer(options = {}) {

    const config = options.config ?? serverConfig;

    const maxBrowsers =
        options.maxBrowsers ??
        browserConfig.maxActiveBrowsers;

    const profileManager =
        options.profileManager ??
        new ProfileManager();

    const connectionManager =
        options.connectionManager ??
        new ConnectionManager();

    const browserManager = new BrowserManager({

        maxBrowsers,

        launcher:
            options.launcher ??
            unavailableLauncher
    });

    const queueService = new BrowserQueueService({

        browserManager,

        concurrency: maxBrowsers,

        maxJobs: options.maxJobs ?? 10000,

        handler:
            options.searchHandler ??
            (
                options.pageProvider !== undefined
                    ? createSearchQueueHandler({
                        pageProvider: options.pageProvider
                    })
                    : unavailableSearchHandler
            )
    });

    const app = Fastify({

        loggerInstance:

            options.logger ??
            pino({
                level: config.logLevel ?? "info",
                base: {
                    service: "seo-ranktracker-api",
                    pid: process.pid
                },
                redact: {
                    paths: [
                        "req.headers",
                        "request.headers",
                        "headers",
                        "authorization",
                        "apiKey",
                        "password",
                        "token",
                        "serviceKey"
                    ],
                    censor: "[REDACTED]"
                }
            }),

        logController: new Fastify.LogController({
            disableRequestLogging: true
        }),

        requestIdHeader: false,

        genReqId: () => randomUUID(),

        bodyLimit: 65536,

        ajv: {
            customOptions: {
                removeAdditional: false
            }
        }
    });

    let shutdownPromise = null;

        global.browserManager = browserManager;
    global.queueService = queueService;
const services = Object.freeze({

        profileManager,
        connectionManager,
        browserManager,
        queueService
    });

    async function shutdownServices() {

        if (!shutdownPromise) {

            shutdownPromise = queueService.shutdown();
        }

        return shutdownPromise;
    }

    app.addHook("onClose", async () => {

        const result = await shutdownServices();

        if (!result.success) {

            throw new Error(
                "Service shutdown incomplete."
            );
        }
    });

    try {

        await profileManager.initialize();

        await connectionManager.initialize();

        registerErrorMiddleware(app);

        const routeOptions = {

            apiKey: config.apiKey,

            ...services
        };

        await app.register(
            systemRoutes,
            routeOptions
        );

        await app.register(
            profileRoutes,
            routeOptions
        );

        await app.register(
            browserRoutes,
            routeOptions
        );

        await app.register(
            searchRoutes,
            routeOptions
        );

        await app.ready();

        return {

            app,

            services,

            async start(listenOptions = {}) {

                return app.listen({

                    host:
                        listenOptions.host ??
                        config.host,

                    port:
                        listenOptions.port ??
                        config.port
                });
            },

            async shutdown() {

                await app.close();

                return shutdownServices();
            }
        };

    } catch (error) {

        try {
            await app.close();
        } catch {
            // Preserve the original startup error.
        }

        throw error;
    }
}

async function main() {

    const { createBrowserLauncher } =
        require("./browsers/browser.launcher");

    const { searchProvider } =
        require("./search/search.provider");

    const server = await createServer({
        maxBrowsers: require("./config/browser.config").maxActiveBrowsers,
        launcher: createBrowserLauncher({
            headless: false
        }),
        pageProvider: searchProvider
    });

    let stopping = false;

    async function stop() {

        if (stopping) {
            return;
        }

        stopping = true;

        try {

            await server.shutdown();

            console.log(
                "SEO RankTracker API stopped."
            );

        } catch {

            console.error(
                "Graceful shutdown failed."
            );

            process.exitCode = 1;
        }
    }

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);

    try {

        const address = await server.start();

        console.log(
            `SEO RankTracker API listening: ${address}`
        );

    } catch (error) {

        await stop();

        throw error;
    }
}

if (require.main === module) {

    main().catch(() => {

        console.error(
            "SEO RankTracker API startup failed."
        );

        process.exitCode = 1;
    });
}

module.exports = {
    createServer
};


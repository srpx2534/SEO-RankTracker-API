"use strict";

const QueueManager = require("./queue.manager");
const QueueScheduler = require("./queue.scheduler");
const QueueRetry = require("./queue.retry");

const {
    createGuardedSearchHandler
} = require("../search/search.queue.outcome");

const BrowserManager = require(
    "../browsers/browser.manager"
);

class BrowserQueueService {

    #browserManager;

    #queue;

    #scheduler;

    #retry;

    #handler;

    #closing = false;

    #shutdownPromise = null;

    #runPromise = null;

    constructor(options = {}) {

        if (!(options.browserManager instanceof BrowserManager)) {

            throw new TypeError(
                "Browser manager is required."
            );
        }

        if (typeof options.handler !== "function") {

            throw new TypeError(
                "Browser task handler is required."
            );
        }

        this.#browserManager =
            options.browserManager;

        const originalHandler = options.handler;

        const guardedSearchHandler =
            createGuardedSearchHandler(originalHandler);

        this.#handler = (page, payload, context) => {

            const handler = payload?.type === "SEO_SEARCH"
                ? guardedSearchHandler
                : originalHandler;

            return handler(page, payload, context);
        };

        const browserCapacity =

            this.#browserManager
                .getStatus()
                .pool
                .maxBrowsers;

        const concurrency =

            options.concurrency ??
            Math.min(browserCapacity, 100);

        if (
            !Number.isSafeInteger(concurrency) ||
            concurrency < 1 ||
            concurrency > browserCapacity ||
            concurrency > 100
        ) {

            throw new RangeError(
                "Concurrency exceeds browser capacity."
            );
        }

        this.concurrency = concurrency;

        this.createdAt = new Date().toISOString();

        this.#queue = new QueueManager({

            maxJobs: options.maxJobs ?? 10000
        });

        this.#retry = new QueueRetry(

            options.retryOptions ?? {}
        );

        this.#scheduler = new QueueScheduler({

            queue: this.#queue,

            concurrency,

            handler: this.#retry.wrap(

                async (payload, context) => {

                    return this.#browserManager.executeTask(

                        async (page, browserContext) => {

                            return this.#handler(

                                page,

                                payload,

                                Object.freeze({

                                    ...context,

                                    browserWorkerId:
                                        browserContext.workerId
                                })
                            );
                        }
                    );
                }
            )
        });
    }

    enqueue(payload) {

        if (this.#closing) {

            throw new Error(
                "Browser queue service is closing."
            );
        }

        return this.#queue.enqueue(payload);
    }

    run() {

        if (this.#closing) {

            throw new Error(
                "Browser queue service is closing."
            );
        }

        if (this.#runPromise) {

            return this.#runPromise;
        }

        if (this.#queue.getStatus().pending === 0) {

            return Promise.resolve({

                processed: 0,

                completed: 0,

                failed: 0,

                stopped: false,

                pending: 0,

                durationMs: 0
            });
        }

        const browserStatus =

            this.#browserManager.getStatus().pool;

        const requiredBrowsers = Math.min(

            this.concurrency,

            this.#queue.getStatus().pending
        );

        if (
            browserStatus.closing ||
            browserStatus.available < requiredBrowsers
        ) {

            throw new Error(
                "Insufficient available browsers."
            );
        }

        const operation = this.#scheduler.run()

            .finally(() => {

                this.#runPromise = null;
            });

        this.#runPromise = operation;

        return operation;
    }

    getJob(jobId) {

        return this.#queue.getJob(jobId);
    }

    listJobs(options = {}) {

        return this.#queue.listJobs(options);
    }

    cancelJob(jobId) {

        return this.#queue.cancel(jobId);
    }

    removeJob(jobId) {

        return this.#queue.removeJob(jobId);
    }

    getStatus() {

        const scheduler =
            this.#scheduler.getStatus();

        const browsers =
            this.#browserManager.getStatus();

        return {

            createdAt: this.createdAt,

            closing: this.#closing,

            concurrency: this.concurrency,

            ready:

                !this.#closing &&

                !browsers.pool.closing &&

                browsers.pool.available > 0,

            queue: this.#queue.getStatus(),

            scheduler,

            browsers
        };
    }

    shutdown() {

        if (this.#shutdownPromise) {

            return this.#shutdownPromise;
        }

        this.#closing = true;

        this.#shutdownPromise =

            Promise.resolve().then(

                () => this.#shutdownInternal()
            );

        return this.#shutdownPromise;
    }

    async #shutdownInternal() {

        let scheduler = null;

        let browsers = null;

        const errors = [];

        try {

            scheduler =
                await this.#scheduler.stop();

        } catch {

            errors.push(
                "Scheduler shutdown failed."
            );
        }

        try {

            browsers =
                await this.#browserManager.shutdown();

            if (!browsers.success) {

                errors.push(
                    "Browser shutdown incomplete."
                );
            }

        } catch {

            errors.push(
                "Browser shutdown failed."
            );
        }

        return {

            success: errors.length === 0,

            schedulerState:
                scheduler?.state ?? null,

            stoppedWorkers:
                scheduler?.stoppedWorkers ?? null,

            stoppedBrowsers:
                browsers?.stopped ?? null,

            remainingBrowsers:

                this.#browserManager
                    .getStatus()
                    .pool
                    .totalBrowsers,

            pendingJobs:
                this.#queue.getStatus().pending,

            errors
        };
    }
}

module.exports = BrowserQueueService;
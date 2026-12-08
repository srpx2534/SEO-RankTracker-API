"use strict";

const QueueManager = require("./queue.manager");
const QueueWorker = require("./queue.worker");

const STATES = Object.freeze({
    IDLE: "IDLE",
    RUNNING: "RUNNING",
    STOPPING: "STOPPING",
    STOPPED: "STOPPED"
});

class QueueScheduler {

    #queue;

    #workers = [];

    #state = STATES.IDLE;

    #runPromise = null;

    #stopPromise = null;

    #stopRequested = false;

    #metrics = {
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        processedJobs: 0,
        successfulJobs: 0,
        failedJobs: 0,
        activeJobs: 0,
        peakActiveJobs: 0
    };

    constructor(options = {}) {

        if (!(options.queue instanceof QueueManager)) {

            throw new TypeError(
                "Queue manager is required."
            );
        }

        if (typeof options.handler !== "function") {

            throw new TypeError(
                "Task handler is required."
            );
        }

        const concurrency = options.concurrency ?? 1;

        if (
            !Number.isSafeInteger(concurrency) ||
            concurrency < 1 ||
            concurrency > 100
        ) {

            throw new RangeError(
                "Invalid concurrency limit."
            );
        }

        this.#queue = options.queue;

        this.concurrency = concurrency;

        this.createdAt = new Date().toISOString();

        this.lastRunStartedAt = null;

        this.lastRunCompletedAt = null;

        for (let index = 0; index < concurrency; index++) {

            const worker = new QueueWorker({

                queue: this.#queue,

                handler: options.handler
            });

            this.#workers.push(worker);
        }
    }

    run() {

        if (this.#stopRequested) {

            throw new Error(
                "Scheduler is stopped or stopping."
            );
        }

        if (this.#runPromise) {

            return this.#runPromise;
        }

        this.#state = STATES.RUNNING;

        this.#metrics.totalRuns++;

        this.lastRunStartedAt =
            new Date().toISOString();

        const operation = Promise.resolve()

            .then(() => this.#runInternal())

            .then(result => {

                this.#metrics.completedRuns++;

                return result;
            })

            .catch(error => {

                this.#metrics.failedRuns++;

                throw error;
            })

            .finally(() => {

                this.#runPromise = null;

                this.lastRunCompletedAt =
                    new Date().toISOString();

                this.#state = this.#stopRequested

                    ? STATES.STOPPING

                    : STATES.IDLE;
            });

        this.#runPromise = operation;

        return operation;
    }

    async #runInternal() {

        const summary = {

            processed: 0,

            completed: 0,

            failed: 0
        };

        const startedAt = Date.now();

        const results = await Promise.allSettled(

            this.#workers.map(

                worker => this.#workerLoop(
                    worker,
                    summary
                )
            )
        );

        const errors = results

            .filter(
                result => result.status === "rejected"
            )

            .map(result => result.reason);

        if (errors.length > 0) {

            throw new AggregateError(

                errors,

                "Scheduler worker execution failed."
            );
        }

        return {

            ...summary,

            stopped: this.#stopRequested,

            pending: this.#queue.getStatus().pending,

            durationMs: Date.now() - startedAt
        };
    }

    async #workerLoop(worker, summary) {

        while (!this.#stopRequested) {

            const operation = worker.processNext();

            const workerStatus = worker.getStatus();

            const hasJob = workerStatus.busy;

            if (hasJob) {

                this.#metrics.activeJobs++;

                this.#metrics.peakActiveJobs = Math.max(

                    this.#metrics.peakActiveJobs,

                    this.#metrics.activeJobs
                );
            }

            let result;

            try {

                result = await operation;

            } finally {

                if (hasJob) {

                    this.#metrics.activeJobs--;
                }
            }

            if (result === null) {

                break;
            }

            summary.processed++;

            this.#metrics.processedJobs++;

            if (result.state === "COMPLETED") {

                summary.completed++;

                this.#metrics.successfulJobs++;

            } else if (result.state === "FAILED") {

                summary.failed++;

                this.#metrics.failedJobs++;

            } else {

                throw new Error(
                    "Unexpected job result state."
                );
            }
        }
    }

    stop() {

        if (this.#stopPromise) {

            return this.#stopPromise;
        }

        this.#stopRequested = true;

        this.#state = STATES.STOPPING;

        const operation = Promise.resolve()

            .then(() => this.#stopInternal())

            .finally(() => {

                this.#stopPromise = null;
            });

        this.#stopPromise = operation;

        return operation;
    }

    async #stopInternal() {

        const errors = [];

        if (this.#runPromise) {

            try {

                await this.#runPromise;

            } catch (error) {

                errors.push(error);
            }
        }

        const results = await Promise.allSettled(

            this.#workers.map(
                worker => worker.stop()
            )
        );

        for (const result of results) {

            if (result.status === "rejected") {

                errors.push(result.reason);
            }
        }

        this.#state = STATES.STOPPED;

        if (errors.length > 0) {

            throw new AggregateError(

                errors,

                "Scheduler shutdown failed."
            );
        }

        return this.getStatus();
    }

    start() {

        if (this.#runPromise || this.#stopPromise) {

            throw new Error(
                "Scheduler is busy or stopping."
            );
        }

        for (const worker of this.#workers) {

            worker.start();
        }

        this.#stopRequested = false;

        this.#state = STATES.IDLE;

        return this.getStatus();
    }

    getStatus() {

        const workers = this.#workers.map(

            worker => worker.getStatus()
        );

        const processed = this.#metrics.processedJobs;

        return {

            state: this.#state,

            concurrency: this.concurrency,

            totalWorkers: workers.length,

            busyWorkers: workers.filter(
                worker => worker.busy
            ).length,

            idleWorkers: workers.filter(
                worker => worker.state === "IDLE"
            ).length,

            stoppedWorkers: workers.filter(
                worker => worker.state === "STOPPED"
            ).length,

            createdAt: this.createdAt,

            lastRunStartedAt: this.lastRunStartedAt,

            lastRunCompletedAt: this.lastRunCompletedAt,

            metrics: {

                ...this.#metrics,

                successRate: processed === 0

                    ? null

                    : Number(

                        (
                            this.#metrics.successfulJobs /
                            processed *
                            100
                        ).toFixed(2)
                    )
            },

            queue: this.#queue.getStatus(),

            workers
        };
    }
}

QueueScheduler.STATES = STATES;

module.exports = QueueScheduler;
"use strict";

const { randomUUID } = require("node:crypto");
const { performance } = require("node:perf_hooks");

const QueueManager = require("./queue.manager");

const STATES = Object.freeze({
    IDLE: "IDLE",
    RUNNING: "RUNNING",
    STOPPING: "STOPPING",
    STOPPED: "STOPPED"
});

class QueueWorker {

    #queue;

    #handler;

    #activePromise = null;

    #stopRequested = false;

    #state = STATES.IDLE;

    #currentJobId = null;

    #metrics = {

        totalTasks: 0,

        successfulTasks: 0,

        failedTasks: 0,

        totalDurationMs: 0,

        lastDurationMs: null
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

        this.id = `queue_worker_${randomUUID()}`;

        this.#queue = options.queue;

        this.#handler = options.handler;

        this.createdAt = new Date().toISOString();

        this.lastStartedAt = null;

        this.lastCompletedAt = null;

        this.stoppedAt = null;
    }

    async processNext() {

        if (this.#stopRequested) {

            throw new Error(
                "Worker is stopped or stopping."
            );
        }

        if (this.#activePromise) {

            throw new Error(
                "Worker is already processing a job."
            );
        }

        const job = this.#queue.dequeue();

        if (!job) {
            return null;
        }

        this.#state = STATES.RUNNING;

        this.#currentJobId = job.id;

        this.lastStartedAt =
            new Date().toISOString();

        this.#metrics.totalTasks++;

        const operation = Promise.resolve().then(
            () => this.#executeJob(job)
        );

        this.#activePromise = operation;

        try {

            return await operation;

        } finally {

            this.#activePromise = null;

            this.#currentJobId = null;

            this.#state = this.#stopRequested

                ? STATES.STOPPED

                : STATES.IDLE;

            if (this.#stopRequested) {

                this.stoppedAt =
                    new Date().toISOString();
            }
        }
    }

    async #executeJob(job) {

        const startedAt = performance.now();

        try {

            const result = await this.#handler(

                job.payload,

                Object.freeze({

                    jobId: job.id,

                    workerId: this.id,

                    attempt: job.attempts
                })
            );

            const completedJob =
                this.#queue.complete(
                    job.id,
                    result
                );

            this.#metrics.successfulTasks++;

            return completedJob;

        } catch (error) {

            const message = error instanceof Error
                ? error.message
                : String(error ?? "Unknown error");

            console.error("\n========== QUEUE JOB FAILED ==========");
            console.error("JOB ID:", job.id);
            console.error("ATTEMPT:", job.attempts);
            console.error("ERROR:", message);
            console.error("ERROR CODE:", error?.code || "UNKNOWN");
            console.error("STACK:", error?.stack || "NO STACK");

            if (error?.cause) {
                console.error("CAUSE:", error.cause);
                console.error("CAUSE STACK:", error.cause.stack);
            }

            const failedJob =
                this.#queue.fail(
                    job.id,
                    message
                );

            this.#metrics.failedTasks++;

            return failedJob;

        } finally {

            const durationMs = Math.max(

                0,

                Math.round(
                    performance.now() - startedAt
                )
            );

            this.#metrics.totalDurationMs +=
                durationMs;

            this.#metrics.lastDurationMs =
                durationMs;

            this.lastCompletedAt =
                new Date().toISOString();
        }
    }

    async stop() {

        this.#stopRequested = true;

        if (this.#activePromise) {

            this.#state = STATES.STOPPING;

            try {

                await this.#activePromise;

            } finally {

                this.#state = STATES.STOPPED;

                this.stoppedAt =
                    new Date().toISOString();
            }

        } else {

            this.#state = STATES.STOPPED;

            this.stoppedAt ??=
                new Date().toISOString();
        }

        return this.getStatus();
    }

    start() {

        if (
            this.#activePromise ||
            this.#state === STATES.STOPPING
        ) {

            throw new Error(
                "Worker is busy or stopping."
            );
        }

        this.#stopRequested = false;

        this.#state = STATES.IDLE;

        this.stoppedAt = null;

        return this.getStatus();
    }

    getStatus() {

        const completedTasks =

            this.#metrics.successfulTasks +

            this.#metrics.failedTasks;

        return {

            id: this.id,

            state: this.#state,

            busy: this.#activePromise !== null,

            currentJobId: this.#currentJobId,

            createdAt: this.createdAt,

            lastStartedAt: this.lastStartedAt,

            lastCompletedAt: this.lastCompletedAt,

            stoppedAt: this.stoppedAt,

            metrics: {

                ...this.#metrics,

                completedTasks,

                averageDurationMs:

                    completedTasks === 0

                        ? 0

                        : Math.round(

                            this.#metrics.totalDurationMs /
                            completedTasks
                        ),

                successRate:

                    completedTasks === 0

                        ? null

                        : Number(

                            (
                                this.#metrics.successfulTasks /
                                completedTasks *
                                100
                            ).toFixed(2)
                        )
            }
        };
    }
}

QueueWorker.STATES = STATES;

module.exports = QueueWorker;
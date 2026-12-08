"use strict";

const { randomUUID } = require("node:crypto");

const STATES = Object.freeze({

    PENDING: "PENDING",

    RUNNING: "RUNNING",

    COMPLETED: "COMPLETED",

    FAILED: "FAILED",

    CANCELLED: "CANCELLED"
});

class QueueManager {

    #jobs = new Map();

    #pending = new Map();

    constructor(options = {}) {

        this.maxJobs = options.maxJobs ?? 10000;

        if (
            !Number.isSafeInteger(this.maxJobs) ||
            this.maxJobs < 1
        ) {

            throw new Error(
                "Invalid queue capacity."
            );
        }

        this.createdAt = new Date().toISOString();
    }

    #getJob(jobId) {

        const job = this.#jobs.get(jobId);

        if (!job) {

            throw new Error(
                "Job not found."
            );
        }

        return job;
    }

    enqueue(payload) {

        if (
            !payload ||
            typeof payload !== "object" ||
            Array.isArray(payload)
        ) {

            throw new Error(
                "Invalid job payload."
            );
        }

        if (this.#jobs.size >= this.maxJobs) {

            throw new Error(
                "Queue capacity reached."
            );
        }

        const job = {

            id: `job_${randomUUID()}`,

            state: STATES.PENDING,

            payload: structuredClone(payload),

            result: null,

            error: null,

            attempts: 0,

            createdAt: new Date().toISOString(),

            startedAt: null,

            completedAt: null,

            durationMs: null
        };

        this.#jobs.set(job.id, job);

        this.#pending.set(job.id, true);

        return structuredClone(job);
    }

    dequeue() {

        const next =
            this.#pending.keys().next();

        if (next.done) {
            return null;
        }

        const jobId = next.value;

        const job = this.#getJob(jobId);

        if (job.state !== STATES.PENDING) {

            throw new Error(
                "Invalid pending job state."
            );
        }

        this.#pending.delete(jobId);

        job.state = STATES.RUNNING;

        job.startedAt = new Date().toISOString();

        job.attempts++;

        return structuredClone(job);
    }

    complete(jobId, result = null) {

        const job = this.#getJob(jobId);

        if (job.state !== STATES.RUNNING) {

            throw new Error(
                "Only running jobs can be completed."
            );
        }

        const safeResult = structuredClone(result);

        job.state = STATES.COMPLETED;

        job.result = safeResult;

        job.completedAt =
            new Date().toISOString();

        job.durationMs = Math.max(

            0,

            Date.parse(job.completedAt) -
            Date.parse(job.startedAt)
        );

        return structuredClone(job);
    }

    fail(jobId, error) {

        const job = this.#getJob(jobId);

        if (job.state !== STATES.RUNNING) {

            throw new Error(
                "Only running jobs can be failed."
            );
        }

        const message =

            error instanceof Error

                ? error.message

                : String(error ?? "Unknown error");

        job.state = STATES.FAILED;

        job.error = message;

        job.completedAt =
            new Date().toISOString();

        job.durationMs = Math.max(

            0,

            Date.parse(job.completedAt) -
            Date.parse(job.startedAt)
        );

        return structuredClone(job);
    }

    cancel(jobId) {

        const job = this.#getJob(jobId);

        if (job.state !== STATES.PENDING) {

            throw new Error(
                "Only pending jobs can be cancelled."
            );
        }

        this.#pending.delete(jobId);

        job.state = STATES.CANCELLED;

        job.completedAt =
            new Date().toISOString();

        return structuredClone(job);
    }

    getJob(jobId) {

        return structuredClone(
            this.#getJob(jobId)
        );
    }

    listJobs(options = {}) {

        const state = options.state ?? null;

        const offset = options.offset ?? 0;

        const limit = options.limit ?? 100;

        if (
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            !Number.isSafeInteger(limit) ||
            limit < 1
        ) {

            throw new Error(
                "Invalid pagination."
            );
        }

        if (
            state !== null &&
            !Object.values(STATES).includes(state)
        ) {

            throw new Error(
                "Invalid job state."
            );
        }

        const results = [];

        let skipped = 0;

        for (const job of this.#jobs.values()) {

            if (
                state !== null &&
                job.state !== state
            ) {
                continue;
            }

            if (skipped < offset) {

                skipped++;

                continue;
            }

            results.push(
                structuredClone(job)
            );

            if (results.length >= limit) {
                break;
            }
        }

        return results;
    }

    removeJob(jobId) {

        const job = this.#getJob(jobId);

        if (
            job.state === STATES.RUNNING ||
            job.state === STATES.PENDING
        ) {

            throw new Error(
                "Active jobs cannot be removed."
            );
        }

        this.#jobs.delete(jobId);

        return true;
    }

    getStatus() {

        const counts = {

            pending: 0,

            running: 0,

            completed: 0,

            failed: 0,

            cancelled: 0
        };

        let totalDurationMs = 0;

        for (const job of this.#jobs.values()) {

            counts[job.state.toLowerCase()]++;

            if (job.durationMs !== null) {

                totalDurationMs += job.durationMs;
            }
        }

        const processed =

            counts.completed +

            counts.failed;

        return {

            maxJobs: this.maxJobs,

            totalJobs: this.#jobs.size,

            ...counts,

            processed,

            remainingCapacity: Math.max(

                0,

                this.maxJobs - this.#jobs.size
            ),

            averageDurationMs:

                processed === 0

                    ? 0

                    : Math.round(
                        totalDurationMs / processed
                    ),

            successRate:

                processed === 0

                    ? null

                    : Number(

                        (
                            counts.completed /
                            processed *
                            100
                        ).toFixed(2)
                    ),

            createdAt: this.createdAt
        };
    }
}

QueueManager.STATES = STATES;

module.exports = QueueManager;
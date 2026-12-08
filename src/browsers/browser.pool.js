"use strict";

const { randomUUID } = require("node:crypto");
const BrowserWorker = require("./browser.worker");
const config = require("../config/browser.config");

class BrowserPool {

    constructor(options = {}) {

        if (typeof options.launcher !== "function") {
            throw new TypeError("Browser launcher is required.");
        }

        this.maxBrowsers =
            options.maxBrowsers ?? config.maxActiveBrowsers;

        if (
            !Number.isSafeInteger(this.maxBrowsers) ||
            this.maxBrowsers < 1
        ) {
            throw new RangeError("Invalid browser capacity.");
        }

        this.launcher = options.launcher;

        this.browserTimeout =
            options.browserTimeout ?? config.browserTimeout;

        this.healthTimeout =
            options.healthTimeout ?? 5000;

        this.workers = new Map();
        this.leases = new Map();

        this.closing = false;
        this.shutdownPromise = null;

        this.createdAt = new Date().toISOString();
    }

    async startBrowser(options = {}) {

        if (this.closing) {
            throw new Error("Browser pool is closing.");
        }

        if (this.workers.size >= this.maxBrowsers) {
            throw new Error("Browser pool capacity reached.");
        }

        const worker = new BrowserWorker({

            launcher: () => this.launcher({
                ...options,
                workerId: worker.id
            }),

            browserTimeout: this.browserTimeout,
            healthTimeout: this.healthTimeout
        });

        // Reserve capacity before asynchronous launch.
        this.workers.set(worker.id, worker);

        try {

            await worker.start();

            return worker.getStatus();

        } catch (error) {

            // Retain workers whose cleanup failed.
            if (!worker.browser) {
                this.workers.delete(worker.id);
            }

            throw error;
        }
    }

    getWorker(workerId) {

        const worker = this.workers.get(workerId);

        if (!worker) {
            throw new Error("Browser worker not found.");
        }

        return worker;
    }

    acquire() {

        if (this.closing) {
            throw new Error("Browser pool is closing.");
        }

        for (const worker of this.workers.values()) {

            if (
                worker.state === BrowserWorker.STATES.READY &&
                !this.leases.has(worker.id)
            ) {

                const leaseId = randomUUID();

                this.leases.set(worker.id, {
                    leaseId,
                    acquiredAt: new Date().toISOString()
                });

                return {
                    workerId: worker.id,
                    leaseId,
                    worker
                };
            }
        }

        throw new Error("No available browser.");
    }

    release(workerId, leaseId) {

        const lease = this.leases.get(workerId);

        if (!lease || lease.leaseId !== leaseId) {
            throw new Error("Invalid browser lease.");
        }

        this.leases.delete(workerId);

        return true;
    }

    async stopBrowser(workerId) {

        const worker = this.getWorker(workerId);

        if (this.leases.has(workerId)) {
            throw new Error("Browser is currently busy.");
        }

        const status = await worker.stop();

        this.workers.delete(workerId);

        return status;
    }

    async checkHealth() {

        return Promise.all(
            Array.from(this.workers.values()).map(
                async worker => ({
                    workerId: worker.id,
                    ...await worker.checkHealth()
                })
            )
        );
    }

    async stopAll() {

        if (this.shutdownPromise) {
            return this.shutdownPromise;
        }

        this.closing = true;

        this.shutdownPromise = this.stopAllInternal();

        try {
            return await this.shutdownPromise;
        } finally {
            this.shutdownPromise = null;
        }
    }

    async stopAllInternal() {

        const ids = Array.from(this.workers.keys());

        const results = await Promise.allSettled(
            ids.map(id => this.stopBrowser(id))
        );

        const failures = [];

        results.forEach((result, index) => {

            if (result.status === "rejected") {

                failures.push({
                    workerId: ids[index],
                    error: result.reason?.message ||
                        String(result.reason)
                });
            }
        });

        return {
            success: failures.length === 0,
            stopped: results.length - failures.length,
            failed: failures.length,
            failures,
            remaining: this.workers.size
        };
    }

    listBrowsers() {

        return Array.from(this.workers.values()).map(
            worker => ({
                ...worker.getStatus(),
                busy: this.leases.has(worker.id)
            })
        );
    }

    getStatus() {

        const browsers = this.listBrowsers();

        const count = state =>
            browsers.filter(browser =>
                browser.state === state
            ).length;

        const ready = count("READY");

        const available = browsers.filter(
            browser =>
                browser.state === "READY" &&
                !browser.busy
        ).length;

        return {
            maxBrowsers: this.maxBrowsers,
            totalBrowsers: browsers.length,

            starting: count("STARTING"),
            ready,
            stopping: count("STOPPING"),
            stopped: count("STOPPED"),
            errors: count("ERROR"),

            busy: this.leases.size,
            available,

            remainingCapacity: Math.max(
                0,
                this.maxBrowsers - browsers.length
            ),

            closing: this.closing,
            createdAt: this.createdAt
        };
    }
}

module.exports = BrowserPool;
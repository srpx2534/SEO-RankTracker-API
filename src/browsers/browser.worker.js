"use strict";

const { randomUUID } = require("node:crypto");
const BrowserHealth = require("./browser.health");

const STATES = Object.freeze({
    IDLE: "IDLE",
    STARTING: "STARTING",
    READY: "READY",
    STOPPING: "STOPPING",
    STOPPED: "STOPPED",
    ERROR: "ERROR"
});

class BrowserWorker {

    constructor(options = {}) {

        if (typeof options.launcher !== "function") {
            throw new TypeError("Browser launcher is required.");
        }

        this.id = options.id || `worker_${randomUUID()}`;

        this.launcher = options.launcher;
        this.browser = null;

        this.state = STATES.IDLE;

        this.createdAt = new Date().toISOString();
        this.startedAt = null;
        this.stoppedAt = null;

        this.launchMs = null;
        this.lastError = null;

        this.healthTimeout = options.healthTimeout ?? 5000;
        this.browserTimeout = options.browserTimeout ?? 60000;

        this.startPromise = null;
        this.stopPromise = null;
    }

    async start() {

        if (this.startPromise) {
            return this.startPromise;
        }

        if (this.state === STATES.READY) {
            return this.getStatus();
        }

        if (this.stopPromise) {
            throw new Error("Worker is stopping.");
        }

        if (this.browser) {
            throw new Error("Existing browser must be closed first.");
        }

        this.state = STATES.STARTING;
        this.lastError = null;
        this.startedAt = null;
        this.stoppedAt = null;
        this.launchMs = null;

        this.startPromise = this.startInternal();

        try {
            return await this.startPromise;
        } finally {
            this.startPromise = null;
        }
    }

    async startInternal() {

        const startTime = Date.now();

        try {

            this.browser = await this.launcher();

            if (!this.browser) {
                throw new Error("Launcher returned no browser.");
            }

            const health = await BrowserHealth.check(
                this.browser,
                this.healthTimeout
            );

            if (!health.healthy) {
                throw new Error(
                    health.error || "Browser health check failed."
                );
            }

            if (typeof this.browser.once === "function") {

                const activeBrowser = this.browser;

                activeBrowser.once("disconnected", () => {

                    if (
                        this.browser === activeBrowser &&
                        this.state === STATES.READY
                    ) {
                        this.state = STATES.ERROR;
                        this.lastError = "Browser disconnected.";
                    }
                });
            }

            this.startedAt = new Date().toISOString();
            this.launchMs = Date.now() - startTime;

            this.state = STATES.READY;

            return this.getStatus();

        } catch (error) {

            this.lastError = error.message;
            this.state = STATES.ERROR;

            if (this.browser) {

                try {
                    await this.browser.close();
                    this.browser = null;
                } catch (cleanupError) {
                    this.lastError +=
                        ` | Cleanup: ${cleanupError.message}`;
                }
            }

            throw error;
        }
    }

    async newPage() {

        if (this.state !== STATES.READY || !this.browser) {
            throw new Error("Browser is not ready.");
        }

        const page = await this.browser.newPage();

        try {

            if (typeof page.setDefaultTimeout === "function") {
                page.setDefaultTimeout(this.browserTimeout);
            }

            return page;

        } catch (error) {

            try {
                await page.close();
            } catch {
                this.state = STATES.ERROR;
                this.lastError = "Page initialization cleanup failed.";

                throw Object.assign(
                    new Error("Page initialization cleanup failed."),
                    {
                        code: "BROWSER_CLEANUP_FAILED"
                    }
                );
            }

            throw error;
        }
    }

    async checkHealth() {

        return BrowserHealth.check(
            this.browser,
            this.healthTimeout
        );
    }

    async stop() {

        if (this.stopPromise) {
            return this.stopPromise;
        }

        this.stopPromise = this.stopInternal();

        try {
            return await this.stopPromise;
        } finally {
            this.stopPromise = null;
        }
    }

    async stopInternal() {

        if (this.startPromise) {

            try {
                await this.startPromise;
            } catch {}
        }

        this.state = STATES.STOPPING;

        try {

            if (this.browser) {
                await this.browser.close();
                this.browser = null;
            }

            this.stoppedAt = new Date().toISOString();
            this.state = STATES.STOPPED;

            return this.getStatus();

        } catch (error) {

            this.lastError = error.message;
            this.state = STATES.ERROR;

            throw error;
        }
    }

    getStatus() {

        const startTime = this.startedAt
            ? Date.parse(this.startedAt)
            : null;

        const endTime = this.stoppedAt
            ? Date.parse(this.stoppedAt)
            : Date.now();

        return {
            id: this.id,
            state: this.state,
            createdAt: this.createdAt,
            startedAt: this.startedAt,
            stoppedAt: this.stoppedAt,
            launchMs: this.launchMs,
            uptimeMs: startTime === null
                ? 0
                : Math.max(0, endTime - startTime),
            lastError: this.lastError
        };
    }
}

BrowserWorker.STATES = STATES;

module.exports = BrowserWorker;
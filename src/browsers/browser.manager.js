"use strict";

const BrowserPool = require("./browser.pool");
const config = require("../config/browser.config");

class BrowserManager {

    constructor(options = {}) {
        if (typeof options.launcher !== "function") {
            throw new TypeError("Browser launcher is required.");
        }

        this.pool = new BrowserPool({
            launcher: options.launcher,
            maxBrowsers: options.maxBrowsers ?? config.maxActiveBrowsers,
            browserTimeout: options.browserTimeout ?? config.browserTimeout,
            healthTimeout: options.healthTimeout ?? 5000
        });

        this.createdAt = new Date().toISOString();

        this.metrics = {
            totalTasks: 0,
            successfulTasks: 0,
            failedTasks: 0,
            activeTasks: 0,
            totalTaskDurationMs: 0,
            profileRotations: 0,
            profileRotationFailures: 0
        };
    }

    async startBrowser(options = {}) {
        return this.pool.startBrowser(options);
    }

    async stopBrowser(workerId) {
        return this.pool.stopBrowser(workerId);
    }

    async executeTask(task) {
        if (typeof task !== "function") {
            throw new TypeError("Task must be a function.");
        }

        const lease = this.pool.acquire();
        const worker = lease.worker;
        const startedAt = Date.now();

        let page = null;
        let result;
        let failure = null;

        this.metrics.totalTasks++;
        this.metrics.activeTasks++;

        try {
            page = await worker.newPage();

            result = await task(page, {
                workerId: lease.workerId
            });

        } catch (error) {
            failure = error;

        } finally {

            if (page) {
                try {
                    await page.close();
                } catch (error) {
                    failure = Object.assign(
                        new Error("Task page cleanup failed."),
                        {
                            code: "BROWSER_CLEANUP_FAILED",
                            cause: error
                        }
                    );

                    worker.state = "ERROR";
                    worker.lastError = error.message;
                }
            }

            if (worker.state !== "ERROR") {
                try {
                    await worker.stop();
                    await worker.start();

                    this.metrics.profileRotations++;

                } catch (error) {
                    this.metrics.profileRotationFailures++;

                    failure = Object.assign(
                        new Error("Browser profile rotation failed."),
                        {
                            code: "PROFILE_ROTATION_FAILED",
                            cause: error
                        }
                    );

                    worker.state = "ERROR";
                    worker.lastError = error.message;
                }
            }

            try {
                this.pool.release(
                    lease.workerId,
                    lease.leaseId
                );
            } catch (error) {
                failure = Object.assign(
                    new Error("Browser lease cleanup failed."),
                    {
                        code: "BROWSER_CLEANUP_FAILED",
                        cause: error
                    }
                );

                worker.state = "ERROR";
                worker.lastError = error.message;
            }

            this.metrics.activeTasks--;

            this.metrics.totalTaskDurationMs +=
                Date.now() - startedAt;
        }

        if (failure) {
            this.metrics.failedTasks++;
            throw failure;
        }

        this.metrics.successfulTasks++;

        return result;
    }

    async checkHealth() {
        const browsers = await this.pool.checkHealth();

        return {
            total: browsers.length,
            healthy: browsers.filter(browser => browser.healthy).length,
            unhealthy: browsers.filter(browser => !browser.healthy).length,
            browsers
        };
    }

    listBrowsers() {
        return this.pool.listBrowsers();
    }

    getStatus() {
        const completedTasks =
            this.metrics.successfulTasks + this.metrics.failedTasks;

        return {
            createdAt: this.createdAt,
            pool: this.pool.getStatus(),

            metrics: {
                ...this.metrics,

                completedTasks,

                averageTaskDurationMs:
                    completedTasks === 0
                        ? 0
                        : Math.round(
                            this.metrics.totalTaskDurationMs /
                            completedTasks
                        ),

                successRate:
                    completedTasks === 0
                        ? null
                        : Number((
                            this.metrics.successfulTasks /
                            completedTasks * 100
                        ).toFixed(2))
            }
        };
    }

    async shutdown() {
        return this.pool.stopAll();
    }
}

module.exports = BrowserManager;
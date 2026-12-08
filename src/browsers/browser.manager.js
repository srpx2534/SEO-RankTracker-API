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

            maxBrowsers:
                options.maxBrowsers ?? config.maxActiveBrowsers,

            browserTimeout:
                options.browserTimeout ?? config.browserTimeout,

            healthTimeout:
                options.healthTimeout ?? 5000
        });

        this.createdAt = new Date().toISOString();

        this.metrics = {
            totalTasks: 0,
            successfulTasks: 0,
            failedTasks: 0,
            activeTasks: 0,
            totalTaskDurationMs: 0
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

        const startedAt = Date.now();

        let page = null;
        let result;
        let failure = null;
        let cleanupFailed = false;

        this.metrics.totalTasks++;
        this.metrics.activeTasks++;

        try {

            page = await lease.worker.newPage();

            result = await task(page, {
                workerId: lease.workerId
            });

        } catch (error) {

            failure = error;

        } finally {

            if (page) {

                try {

                    await page.close();
                // Her task sonrasi tarayiciyi tamamen kapat
                try {
                    if (lease.worker?.browser) {
                        await lease.worker.browser.close();
                        console.log("[Browser] Tarayici kapatildi (yeni profil icin).");
                    }
                } catch (e) {
                    console.error("[Browser] Kapatma:", e.message);
                }

                } catch (error) {

                    cleanupFailed = true;

                    failure = Object.assign(
                        new Error("Task page cleanup failed."),
                        {
                            code: "BROWSER_CLEANUP_FAILED"
                        }
                    );
                }
            }

            if (cleanupFailed) {

                lease.worker.state = "ERROR";
                lease.worker.lastError =
                    "Task page cleanup failed.";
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
                        code: "BROWSER_CLEANUP_FAILED"
                    }
                );

                lease.worker.state = "ERROR";
                lease.worker.lastError =
                    "Browser lease cleanup failed.";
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

            healthy: browsers.filter(
                browser => browser.healthy
            ).length,

            unhealthy: browsers.filter(
                browser => !browser.healthy
            ).length,

            browsers
        };
    }

    listBrowsers() {

        return this.pool.listBrowsers();
    }

    getStatus() {

        const completedTasks =
            this.metrics.successfulTasks +
            this.metrics.failedTasks;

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

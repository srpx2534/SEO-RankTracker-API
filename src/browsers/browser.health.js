"use strict";

function withTimeout(operation, timeoutMs) {
    let timer;

    return Promise.race([
        Promise.resolve().then(operation),
        new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(new Error("Browser health check timeout."));
            }, timeoutMs);
        })
    ]).finally(() => clearTimeout(timer));
}

class BrowserHealth {

    static async check(browser, timeoutMs = 5000) {

        const startedAt = Date.now();

        const result = {
            healthy: false,
            connected: false,
            responsive: false,
            browserVersion: null,
            pageCount: 0,
            responseMs: null,
            checkedAt: new Date().toISOString(),
            error: null
        };

        try {

            if (!browser) {
                throw new Error("Browser instance not found.");
            }

            result.connected =
                typeof browser.isConnected === "function"
                    ? browser.isConnected()
                    : browser.connected === true;

            if (!result.connected) {
                throw new Error("Browser disconnected.");
            }

            const details = await withTimeout(async () => {

                const [version, pages] = await Promise.all([
                    browser.version(),
                    browser.pages()
                ]);

                return {
                    version,
                    pageCount: pages.length
                };

            }, timeoutMs);

            result.browserVersion = details.version;
            result.pageCount = details.pageCount;
            result.responsive = true;
            result.healthy = true;

        } catch (error) {

            result.error = error.message;

        } finally {

            result.responseMs = Date.now() - startedAt;

        }

        return result;
    }

}

module.exports = BrowserHealth;
"use strict";

const { createBrowserLauncher } = require("./src/browsers/browser.launcher");

(async () => {
    console.log("=== Coklu Tarayici Testi Basladi ===");

    const launcher = createBrowserLauncher({
        headless: false
    });

    const count = 2;
    const browsers = [];

    try {
        console.log(`[Test] ${count} tarayici eszamanli baslatiliyor...`);

        const promises = [];
        for (let i = 1; i <= count; i++) {
            promises.push(
                (async (index) => {
                    const browser = await launcher();
                    const page = await browser.newPage();
                    page.setDefaultTimeout(60000);

                    await page.goto("https://www.google.com", {
                        waitUntil: "domcontentloaded",
                        timeout: 60000
                    });

                    const title = await page.title();
                    const url = page.url();

                    console.log(`[Tarayici ${index}] OK - Title: ${title} | URL: ${url}`);

                    return browser;
                })(i)
            );
        }

        const results = await Promise.all(promises);
        browsers.push(...results);

        console.log(`[OK] ${browsers.length} tarayici basariyla acildi ve Google yuklendi.`);

        await new Promise(r => setTimeout(r, 5000));

    } catch (err) {
        console.error("[FAIL]", err.message);
        if (err.cause) console.error("Cause:", err.cause.message || err.cause);
        process.exitCode = 1;
    } finally {
        for (const browser of browsers) {
            try {
                await browser.close();
            } catch {}
        }
        console.log("[OK] Tum tarayicilar kapatildi.");
    }
})();

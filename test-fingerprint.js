"use strict";

const { createBrowserLauncher } = require("./src/browsers/browser.launcher");

(async () => {
    console.log("=== Fingerprint Tarayici Testi Basladi ===");

    const launcher = createBrowserLauncher({
        headless: false   // gorebilmek icin false. Istersen true yap.
    });

    let browser = null;

    try {
        browser = await launcher();

        const page = await browser.newPage();
        page.setDefaultTimeout(60000);

        console.log("[Test] Google ana sayfasina gidiliyor...");
        await page.goto("https://www.google.com", {
            waitUntil: "domcontentloaded",
            timeout: 60000
        });

        const title = await page.title();
        const url = page.url();

        console.log("[OK] Sayfa yuklendi.");
        console.log("Title:", title);
        console.log("URL:", url);

        await new Promise(r => setTimeout(r, 3000));

        console.log("[OK] Test tamamlandi.");

    } catch (err) {
        console.error("[FAIL]", err.message);
        if (err.cause) console.error("Cause:", err.cause.message || err.cause);
        process.exitCode = 1;
    } finally {
        if (browser) {
            await browser.close().catch(() => {});
            console.log("[OK] Tarayici kapatildi.");
        }
    }
})();

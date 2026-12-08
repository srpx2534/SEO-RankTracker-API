"use strict";

const { createBrowserLauncher } = require("./src/browsers/browser.launcher");

(async () => {
    console.log("=== Keyword Arama Testi Basladi ===");

    const keyword = "web tasarim";
    const launcher = createBrowserLauncher({
        headless: false
    });

    let browser = null;

    try {
        browser = await launcher();

        const page = await browser.newPage();
        page.setDefaultTimeout(90000);

        const searchUrl = "https://www.google.com/search?q=" + encodeURIComponent(keyword) + "&hl=tr&gl=tr";

        console.log("[Test] Arama yapiliyor:", keyword);
        console.log("[Test] URL:", searchUrl);

        await page.goto(searchUrl, {
            waitUntil: "domcontentloaded",
            timeout: 90000
        });

        const title = await page.title();
        const url = page.url();

        console.log("[OK] Arama sayfasi yuklendi.");
        console.log("Title:", title);
        console.log("Final URL:", url);

        const resultCount = await page.evaluate(() => {
            const results = document.querySelectorAll("div.g, div[data-hveid]");
            return results.length;
        });

        console.log("[OK] Bulunan sonuc blogu sayisi:", resultCount);

        if (url.includes("/sorry/") || title.toLowerCase().includes("sorry")) {
            console.warn("[UYARI] Google sorry / CAPTCHA sayfasi geldi.");
        } else if (resultCount > 0) {
            console.log("[OK] Sonuclar gorunuyor.");
        } else {
            console.warn("[UYARI] Sonuc blogu bulunamadi (muhtemel blok veya farkli layout).");
        }

        await new Promise(r => setTimeout(r, 4000));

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

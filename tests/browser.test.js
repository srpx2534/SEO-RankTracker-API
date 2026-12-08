const os = require("node:os");
const fs = require("node:fs/promises");
const path = require("node:path");
const assert = require("node:assert/strict");

const { plugin } = require("puppeteer-with-fingerprints");

const config = require("../src/config/browser.config");

function freeMemoryMB() {
    return Math.round(os.freemem() / 1024 ** 2);
}

async function run() {
    let browser = null;
    let profileDirectory = null;

    const initialMemory = freeMemoryMB();
    const startedAt = Date.now();

    try {
        console.log("\n=== BASLANGIC ===");
        console.log("Free RAM MB:", initialMemory);

        if (initialMemory < 512) {
            throw new Error("Test icin yeterli bos RAM yok.");
        }

        profileDirectory = await fs.mkdtemp(
            path.join(os.tmpdir(), "seo-browser-test-")
        );

        plugin.setEngineTimeout(config.engineTimeout);

        plugin.useProfile(profileDirectory, {
            loadFingerprint: false,
            loadProxy: false
        });

        console.log("\n[1/4] Tarayici baslatiliyor...");

        const launchStartedAt = Date.now();

        browser = await plugin.launch({
            headless: config.headless
        });

        const launchMs = Date.now() - launchStartedAt;

        console.log("[OK] Tarayici baslatildi.");
        console.log("Browser:", await browser.version());
        console.log("Launch MS:", launchMs);

        console.log("\n[2/4] Test sayfasi olusturuluyor...");

        const page = await browser.newPage();

        page.setDefaultTimeout(config.browserTimeout);

        await page.setContent(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>SEO API Browser Test</title>
                </head>
                <body>
                    <h1 id="status">READY</h1>
                </body>
            </html>
        `);

        const title = await page.title();

        assert.equal(title, "SEO API Browser Test");

        console.log("[OK] Sayfa yuklendi.");

        console.log("\n[3/4] JavaScript testi...");

        const result = await page.evaluate(() => ({
            title: document.title,
            status: document.querySelector("#status").textContent,
            calculation: 10 + 20
        }));

        assert.equal(result.status, "READY");
        assert.equal(result.calculation, 30);

        console.log("[OK] JavaScript testi basarili.");

        const activeMemory = freeMemoryMB();

        console.log("\n=== TEST RAPORU ===");

        console.log(JSON.stringify({
            status: "SUCCESS",
            browser: await browser.version(),
            launchMs,
            totalMs: Date.now() - startedAt,
            pageTitle: title,
            freeMemoryBeforeMB: initialMemory,
            freeMemoryDuringMB: activeMemory,
            systemMemoryDifferenceMB:
                initialMemory - activeMemory
        }, null, 4));

    } finally {
        console.log("\n[4/4] Test kaynaklari kapatiliyor...");

        if (browser) {
            await browser.close();
            console.log("[OK] Tarayici kapatildi.");
        }

        if (profileDirectory) {
            await fs.rm(profileDirectory, {
                recursive: true,
                force: true,
                maxRetries: 5,
                retryDelay: 500
            });

            console.log("[OK] Gecici test profili temizlendi.");
        }

        console.log("Free RAM MB:", freeMemoryMB());
    }
}

run().catch(error => {
    console.error("\n=== TEST HATASI ===");
    console.error(error.stack || error.message);
    process.exitCode = 1;
});
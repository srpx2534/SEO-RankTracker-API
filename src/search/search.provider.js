"use strict";

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isBlocked(url, html) {
    return url.includes("/sorry/") ||
        /captcha-form|g-recaptcha|unusual traffic|recaptcha/i.test(html || "");
}

async function searchProvider(request, page, context = {}) {

    const {
        keyword,
        targetDomain
    } = request;

    const pages = [];

    try {
        console.log("[Search] https://www.google.com adresine gidiliyor...");

        const homeResponse = await page.goto("https://www.google.com", {
            waitUntil: "domcontentloaded",
            timeout: 60000
        });

        await sleep(2000);

        let html = await page.content();
        const currentUrl = page.url();

        console.log("[Search] Yuklenen URL:", currentUrl);

        if (isBlocked(currentUrl, html) || (homeResponse && homeResponse.status() >= 400)) {
            throw new Error("Google access restricted.");
        }

        const searchBox = await page.waitForSelector(
            'textarea[name="q"], input[name="q"]',
            { visible: true, timeout: 30000 }
        );

        if (!searchBox) throw new Error("Arama kutusu bulunamadi.");

        await searchBox.click();
        await sleep(300);
        await searchBox.type(keyword, { delay: 100 });

        const navigation = page.waitForNavigation({
            waitUntil: "domcontentloaded",
            timeout: 60000
        }).catch(() => null);

        await page.keyboard.press("Enter");
        await navigation;
        await sleep(2500);

        const finalUrl = page.url();
        html = await page.content();

        console.log("[Search] Arama sonrasi URL:", finalUrl);

        if (isBlocked(finalUrl, html)) {
            try {
                const fs = require("fs");
                const path = require("path");
                if (fs.existsSync("./current-profile.txt")) {
                    const badId = fs.readFileSync("./current-profile.txt", "utf8").trim();
                    const badPath = path.join("./profiles", badId);
                    if (badId && fs.existsSync(badPath)) {
                        fs.rmSync(badPath, { recursive: true, force: true });
                        console.log("[Profil] Takilan profil silindi:", badId);
                    }
                    fs.unlinkSync("./current-profile.txt");
                }
            } catch (e) {}
            throw new Error("Google access restricted (sorry page).");
        }

        const results = await page.evaluate(() => {
            const items = [];
            const seen = new Set();

            const candidates = [
                ...document.querySelectorAll("div.g"),
                ...document.querySelectorAll("div[data-hveid]"),
                ...document.querySelectorAll("#search div[data-sokoban-container]")
            ];

            for (const node of candidates) {
                const link = node.querySelector("a[href^='http']");
                const titleEl = node.querySelector("h3");
                if (!link || !titleEl) continue;

                const href = link.href;
                const title = titleEl.innerText?.trim() || "";
                if (!title || !href || href.includes("google.com/search") || href.includes("/url?")) continue;

                const key = title + "|" + href;
                if (seen.has(key)) continue;
                seen.add(key);

                items.push({
                    rank: items.length + 1,
                    title,
                    url: href,
                    displayedUrl: node.querySelector("cite")?.innerText?.trim() || ""
                });

                if (items.length >= 10) break;
            }
            return items;
        });

        console.log(`[Search] ${results.length} sonuc bulundu.`);

        let match = null;
        if (targetDomain && results.length) {
            const clean = targetDomain.replace(/^www\./i, "").toLowerCase();
            match = results.find(r => {
                try {
                    const host = new URL(r.url).hostname.replace(/^www\./i, "").toLowerCase();
                    return host === clean || host.endsWith("." + clean);
                } catch { return false; }
            }) || null;
        }

        pages.push({
            page: 1,
            keyword,
            results,
            match,
            rankingVerified: Boolean(match),
            url: finalUrl,
            resultCount: results.length
        });

    } catch (err) {
        console.error("[Search Provider Error]", err.message);
        throw err;
    }

    return pages;
}

module.exports = {
    searchProvider
};



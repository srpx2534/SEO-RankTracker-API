"use strict";

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function isBlocked(url) { return url.includes("/sorry/"); }

async function searchProvider(request, page) {
    const { keyword, targetDomain } = request;

    try {
        console.log("[Search] Google");
        await page.goto("https://www.google.com", { waitUntil: "domcontentloaded", timeout: 50000 });
        await sleep(1200);
        if (isBlocked(page.url())) throw new Error("sorry");

        const box = await page.waitForSelector('textarea[name="q"], input[name="q"]', { timeout: 12000 });
        await box.type(keyword, { delay: 70 });
        await page.keyboard.press("Enter");
        await sleep(2500);

        const url = page.url();
        console.log("[Search] URL:", url);
        if (isBlocked(url)) throw new Error("sorry");

        const results = await page.evaluate(() => {
            const res = [];
            const seen = new Set();
            document.querySelectorAll("h3").forEach(h3 => {
                let a = h3.closest("a");
                if (!a) {
                    let p = h3.parentElement;
                    for (let i = 0; i < 6 && p; i++) {
                        a = p.querySelector("a[href^='http']");
                        if (a) break;
                        p = p.parentElement;
                    }
                }
                if (!a || !a.href) return;
                const href = a.href;
                if (href.includes("google.com/search") || href.includes("/sorry")) return;

                const title = h3.innerText.trim();
                if (title.length < 6) return;

                const key = title + href;
                if (seen.has(key)) return;
                seen.add(key);
                res.push({ rank: res.length + 1, title, url: href });
            });
            return res.slice(0, 10);
        });

        console.log(`[Search] ${results.length} sonuc bulundu`);
        if (results[0]) console.log("Ilk:", results[0].title);

        let match = null;
        if (targetDomain && results.length) {
            const t = targetDomain.toLowerCase().replace("www.", "");
            match = results.find(r => r.url.toLowerCase().includes(t)) || null;
        }

        return [{
            page: 1, keyword, results, match,
            rankingVerified: !!match, url, resultCount: results.length
        }];

    } catch (err) {
        console.error("[Search Error]", err.message);
        try {
            const fs = require("fs");
            const path = require("path");
            if (fs.existsSync("./current-profile.txt")) {
                const id = fs.readFileSync("./current-profile.txt", "utf8").trim();
                const p = path.resolve("./profiles", id);
                if (id.startsWith("profile_") && fs.existsSync(p)) {
                    fs.rmSync(p, { recursive: true, force: true });
                    console.log("[Profil] SILINDI:", id);
                }
                try { fs.unlinkSync("./current-profile.txt"); } catch {}
            }
        } catch (e) {}
        try { await page.browser()?.close(); } catch {}
        throw err;
    }
}

module.exports = { searchProvider };


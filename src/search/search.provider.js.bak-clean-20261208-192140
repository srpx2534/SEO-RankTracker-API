"use strict";
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function isBlocked(url) { return url.includes("/sorry/"); }

async function collectFingerprint(page) {
    return await page.evaluate(() => {
        const fp = {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            language: navigator.language,
            languages: navigator.languages ? [...navigator.languages] : [],
            hardwareConcurrency: navigator.hardwareConcurrency || null,
            deviceMemory: navigator.deviceMemory || null,
            maxTouchPoints: navigator.maxTouchPoints || 0,
            webdriver: !!navigator.webdriver,
            screen: {
                width: screen.width, height: screen.height,
                availWidth: screen.availWidth, availHeight: screen.availHeight,
                colorDepth: screen.colorDepth, devicePixelRatio: window.devicePixelRatio || 1
            }
        };
        try {
            fp.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            fp.timezoneOffset = new Date().getTimezoneOffset();
        } catch {}
        try {
            const canvas = document.createElement("canvas");
            const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
            if (gl) {
                const di = gl.getExtension("WEBGL_debug_renderer_info");
                fp.webgl = {
                    vendor: gl.getParameter(gl.VENDOR),
                    renderer: gl.getParameter(gl.RENDERER),
                    unmaskedVendor: di ? gl.getParameter(di.UNMASKED_VENDOR_WEBGL) : null,
                    unmaskedRenderer: di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : null
                };
            }
        } catch {}
        return fp;
    });
}

async function searchProvider(request, page) {
    const { keyword, targetDomain } = request;
    const fingerprint = await collectFingerprint(page);
    try {
        await page.goto("https://www.google.com", { waitUntil: "domcontentloaded", timeout: 50000 });
        await sleep(1200);
        if (isBlocked(page.url())) throw new Error("sorry");
        const box = await page.waitForSelector('textarea[name="q"], input[name="q"]', { timeout: 12000 });
        await box.type(keyword, { delay: 70 });
        await page.keyboard.press("Enter");
        await sleep(2500);
        const url = page.url();
        if (isBlocked(url)) throw new Error("sorry");

        const results = await page.evaluate(() => {
            const res = [], seen = new Set();
            document.querySelectorAll("h3").forEach(h3 => {
                let a = h3.closest("a");
                if (!a) { let p = h3.parentElement; for (let i = 0; i < 6 && p; i++) { a = p.querySelector("a[href^='http']"); if (a) break; p = p.parentElement; } }
                if (!a || !a.href || a.href.includes("google.com/search") || a.href.includes("/sorry")) return;
                const title = h3.innerText.trim();
                if (title.length < 6) return;
                const key = title + a.href;
                if (seen.has(key)) return;
                seen.add(key);
                res.push({ rank: res.length + 1, title, url: a.href });
            });
            return res.slice(0, 10);
        });

        let match = null;
        if (targetDomain && results.length) {
            const t = targetDomain.toLowerCase().replace("www.", "");
            match = results.find(r => r.url.toLowerCase().includes(t)) || null;
        }

        console.log("[Search]", url, "|", results.length, "sonuc");
        return [{ page: 1, keyword, results, match, rankingVerified: !!match, googleUrl: url, fingerprint, resultCount: results.length }];
    } catch (err) {
        console.error("[Search Error]", err.message);
        throw err;
    }
}
module.exports = { searchProvider };

"use strict";

const fs = require("node:fs");
const path = require("node:path");

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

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

function deleteCurrentProfile() {
    try {
        if (!fs.existsSync("./current-profile.txt")) return;
        const id = fs.readFileSync("./current-profile.txt", "utf8").trim();
        const p = path.resolve("./profiles", id);
        if (id.startsWith("profile_") && fs.existsSync(p)) {
            fs.rmSync(p, { recursive: true, force: true });
            console.log("[Profil] SILINDI:", id);
        }
        try { fs.unlinkSync("./current-profile.txt"); } catch {}
    } catch {}
}

async function searchProvider(request, page, context = {}) {
    const { keyword, targetDomain, language = "tr", country = "TR" } = request;
    const fingerprint = await collectFingerprint(page);
    const isMobile = (fingerprint.maxTouchPoints || 0) > 0 || fingerprint.userAgent.toLowerCase().includes("mobile");

    try {
        console.log("[Search] Google aciliyor... Mobil:", isMobile);
        await page.goto("https://www.google.com/?hl=" + language + "&gl=" + country, {
            waitUntil: "domcontentloaded", timeout: 35000
        });
        await sleep(2000);

        const searchBoxSelectors = [
            'textarea[name="q"]',
            'input[name="q"]',
            'input[aria-label*="Search"]',
            'input[aria-label*="Ara"]'
        ];

        let box = null;
        for (const sel of searchBoxSelectors) {
            box = await page.$(sel);
            if (box) break;
        }

        if (!box && isMobile) {
            console.log("[Search] Mobil arama kutusu/ikonu araniyor...");
            const searchBtn = await page.$('button[aria-label*="Search"], button[aria-label*="Ara"], div[role="button"]');
            if (searchBtn) {
                await searchBtn.click();
                await sleep(1500);
            }
            for (const sel of searchBoxSelectors) {
                box = await page.$(sel);
                if (box) break;
            }
        }

        if (!box) throw new Error("Arama kutusu bulunamadi.");

        await box.click();
        await sleep(500);

        console.log("[Search] Yaziliyor:", keyword);
        for (const char of keyword) {
            await page.keyboard.type(char, { delay: 40 + Math.random() * 80 });
        }
        await sleep(400);
        await page.keyboard.press("Enter");

        await sleep(3000);
        const googleUrl = page.url();
        console.log("[Search] URL:", googleUrl);

        if (googleUrl.includes("/sorry/") || googleUrl.includes("consent.google.com")) {
            console.log("[Search] CAPTCHA.");
            deleteCurrentProfile();
            try { await page.browser()?.close(); } catch {}
            throw new Error("Google access restricted.");
        }

        await page.waitForSelector("h3, a[href]", { timeout: 12000 }).catch(() => {});
        await sleep(1000);

        const data = await page.evaluate((target) => {
            const results = [], seen = new Set();
            document.querySelectorAll("h3, a[href]").forEach(el => {
                let a = el.tagName === "A" ? el : el.closest("a");
                if (!a || !a.href) return;
                const href = a.href;
                if (href.includes("/search") || href.includes("/sorry")) return;
                const title = (el.innerText || a.innerText || "").trim();
                if (title.length < 5) return;
                const key = title + href;
                if (seen.has(key)) return;
                seen.add(key);
                let domain = "";
                try { domain = new URL(href).hostname.replace(/^www\./, ""); } catch {}
                results.push({ position: results.length + 1, title, url: href, domain });
            });
            const match = results.find(r => r.domain && r.domain.includes((target || "").replace(/^www\./, ""))) || null;
            return { results: results.slice(0, 10), match, resultCount: results.length };
        }, targetDomain || "");

        console.log("[Search]", data.resultCount, "sonuc");
        return [{ googleUrl, fingerprint, resultCount: data.resultCount, match: data.match, results: data.results, keyword, targetDomain }];

    } catch (err) {
        console.error("[Search Error]", err.message);
        if (!err.message.includes("restricted")) deleteCurrentProfile();
        
        setTimeout(() => {
            try {
                if (global.browserManager && global.queueService) {
                    const st = global.queueService.getStatus();
                    if (st.queue.pending > 0 && st.browsers.pool.remainingCapacity > 0) {
                        console.log("[Queue] Bekleyen is var, yeni tarayici baslatiliyor...");
                        global.browserManager.startBrowser().catch(() => {});
                    }
                }
            } catch {}
        }, 2000);
        
        throw err;
    }
}

module.exports = { searchProvider };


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
    console.log("[Search] Provider basladi.");
    const fingerprint = await collectFingerprint(page);
    console.log("[Search] Fingerprint alindi.");

    try {
        console.log("[Search] Google aciliyor... Mevcut URL:", page.url());
        await page.goto("https://www.google.com", {
            waitUntil: "networkidle2", timeout: 45000
        });
        await sleep(2500);

        const selector = 'textarea[name="q"], input[name="q"]';
        // "Chrome'u kullan" butonu varsa tikla
        try {
            const buttons = await page.$$('button, a, div[role="button"]');
            for (const btn of buttons) {
                const text = (await page.evaluate(el => (el.innerText || el.textContent || "").trim(), btn)).toLowerCase();
                if (text.includes("chrome'u kullan") || text.includes("chrome kullan") || text.includes("use chrome") || text.includes("try chrome")) {
                    console.log("[Search] Chrome'u kullan butonu bulundu, tiklaniyor...");
                    await btn.click();
                    await sleep(2500);
                    break;
                }
            }
        } catch (e) {
            console.log("[Search] Buton kontrolu:", e.message);
        }

        await page.waitForSelector(selector, { visible: true, timeout: 15000 });

        // Harici sayfa / popup varsa kapat
        try {
            const pages = await page.browser().pages();
            for (const p of pages) {
                if (p !== page && !p.isClosed()) {
                    const u = p.url();
                    if (u.includes("chrome") || u.includes("download") || u === "about:blank") {
                        console.log("[Search] Harici pencere kapatiliyor:", u);
                        await p.close();
                    }
                }
            }
        } catch (e) {
            console.log("[Search] Popup kapatma:", e.message);
        }
        await sleep(800);

        console.log("[Search] Yaziliyor:", keyword);
        for (const char of keyword) {
            await page.keyboard.type(char, { delay: 50 + Math.random() * 90 });
        }
        await sleep(600);
        await page.keyboard.press("Enter");

        console.log("[Search] Sonuc sayfasi bekleniyor...");
        await page.waitForNavigation({ waitUntil: "networkidle2", timeout: 30000 }).catch(() => {});
        await sleep(3000);

        const googleUrl = page.url();
        console.log("[Search] URL:", googleUrl);

        if (googleUrl.includes("/sorry/") || googleUrl.includes("consent.google.com")) {
            console.log("[Search] CAPTCHA tespit edildi.");
            deleteCurrentProfile();
            try { await page.browser()?.close(); } catch {}
            throw new Error("Google access restricted.");
        }

        await page.waitForSelector("h3", { timeout: 15000 }).catch(() => {});
        await sleep(1500);

        const data = await page.evaluate((target) => {
            const results = [], seen = new Set();
            document.querySelectorAll("h3").forEach(h3 => {
                let a = h3.closest("a");
                if (!a) { let p = h3.parentElement; for (let i = 0; i < 5 && p; i++) { a = p.querySelector("a[href^='http']"); if (a) break; p = p.parentElement; } }
                if (!a || !a.href || a.href.includes("/search") || a.href.includes("/sorry")) return;
                const title = h3.innerText.trim();
                if (title.length < 5) return;
                const key = title + a.href;
                if (seen.has(key)) return;
                seen.add(key);
                let domain = "";
                try { domain = new URL(a.href).hostname.replace(/^www\./, ""); } catch {}
                results.push({ position: results.length + 1, title, url: a.href, domain });
            });
            const match = results.find(r => r.domain && r.domain.includes((target || "").replace(/^www\./, ""))) || null;
            return { results: results.slice(0, 10), match, resultCount: results.length };
        }, targetDomain || "");

        console.log("[Search]", data.resultCount, "sonuc bulundu");
        if (data.results[0]) console.log("Ilk:", data.results[0].title);

        return [{ googleUrl, fingerprint, resultCount: data.resultCount, match: data.match, results: data.results, keyword, targetDomain }];

    } catch (err) {
        console.error("[Search Error]", err.message);
        if (!err.message.includes("restricted")) deleteCurrentProfile();
        throw err;
    }
}

module.exports = { searchProvider };




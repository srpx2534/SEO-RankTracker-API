"use strict";

const fs = require("node:fs");
const path = require("node:path");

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
    } catch (e) {
        console.error("[Profil] Silme hatasi:", e.message);
    }
}

async function searchProvider(request, page, context = {}) {
    const { keyword, targetDomain, language = "tr", country = "TR" } = request;
    const fingerprint = await collectFingerprint(page);

    try {
        await page.goto("https://www.google.com/?hl=" + language + "&gl=" + country, {
            waitUntil: "domcontentloaded", timeout: 30000
        });

        const selector = 'textarea[name="q"], input[name="q"]';
        await page.waitForSelector(selector, { visible: true, timeout: 10000 });

        for (const char of keyword) {
            await page.keyboard.type(char, { delay: 35 + Math.random() * 70 });
        }
        await page.keyboard.press("Enter");

        await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});

        const googleUrl = page.url();

        if (googleUrl.includes("/sorry/") || googleUrl.includes("consent.google.com")) {
            console.log("[Search] CAPTCHA tespit edildi.");
            deleteCurrentProfile();
            try { await page.browser()?.close(); } catch {}
            throw new Error("Google access restricted.");
        }

        const data = await page.evaluate((target) => {
            const results = [];
            document.querySelectorAll("div.g, div.MjjYud").forEach((block) => {
                const a = block.querySelector("a[href]");
                const titleEl = block.querySelector("h3");
                if (!a || !titleEl) return;
                const href = a.href;
                let domain = "";
                try { domain = new URL(href).hostname.replace(/^www\./, ""); } catch {}
                results.push({ position: results.length + 1, title: titleEl.innerText.trim(), url: href, domain });
            });
            const match = results.find(r => r.domain && r.domain.includes((target || "").replace(/^www\./, ""))) || null;
            return { results, match, resultCount: results.length };
        }, targetDomain || "");

        console.log("[Search]", googleUrl);
        console.log("[Search]", data.resultCount, "sonuc");

        return [{
            googleUrl, fingerprint,
            resultCount: data.resultCount,
            match: data.match,
            results: data.results.slice(0, 10),
            keyword, targetDomain
        }];

    } catch (err) {
        if (!err.message.includes("restricted")) deleteCurrentProfile();
        throw err;
    }
}

module.exports = { searchProvider };

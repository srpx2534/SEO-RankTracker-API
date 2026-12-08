"use strict";

async function collectFingerprint(page) {
    return await page.evaluate(() => {
        const fp = {};
        fp.userAgent = navigator.userAgent;
        fp.platform = navigator.platform;
        fp.language = navigator.language;
        fp.languages = navigator.languages ? [...navigator.languages] : [];
        fp.hardwareConcurrency = navigator.hardwareConcurrency || null;
        fp.deviceMemory = navigator.deviceMemory || null;
        fp.maxTouchPoints = navigator.maxTouchPoints || 0;
        fp.webdriver = navigator.webdriver || false;

        fp.screen = {
            width: screen.width,
            height: screen.height,
            availWidth: screen.availWidth,
            availHeight: screen.availHeight,
            colorDepth: screen.colorDepth,
            pixelDepth: screen.pixelDepth,
            devicePixelRatio: window.devicePixelRatio || 1
        };

        try {
            fp.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            fp.timezoneOffset = new Date().getTimezoneOffset();
        } catch (e) { fp.timezone = null; }

        try {
            const canvas = document.createElement("canvas");
            const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
            if (gl) {
                const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
                fp.webgl = {
                    vendor: gl.getParameter(gl.VENDOR),
                    renderer: gl.getParameter(gl.RENDERER),
                    unmaskedVendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : null,
                    unmaskedRenderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : null
                };
            }
        } catch (e) { fp.webgl = null; }

        if (navigator.userAgentData) {
            fp.userAgentData = {
                brands: navigator.userAgentData.brands,
                mobile: navigator.userAgentData.mobile,
                platform: navigator.userAgentData.platform
            };
        }
        return fp;
    });
}

async function searchProvider(request, page, context = {}) {
    const { keyword, targetDomain, language = "tr", country = "TR" } = request;
    const fingerprint = await collectFingerprint(page);

    await page.goto("https://www.google.com/?hl=" + language + "&gl=" + country, {
        waitUntil: "domcontentloaded",
        timeout: 30000
    });

    const selector = 'textarea[name="q"], input[name="q"]';
    await page.waitForSelector(selector, { visible: true, timeout: 10000 });

    for (const char of keyword) {
        await page.keyboard.type(char, { delay: 35 + Math.random() * 70 });
    }
    await page.keyboard.press("Enter");

    await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});

    const googleUrl = page.url();

    const data = await page.evaluate((target) => {
        const results = [];
        document.querySelectorAll("div.g, div.MjjYud").forEach((block, i) => {
            const a = block.querySelector("a[href]");
            const titleEl = block.querySelector("h3");
            if (!a || !titleEl) return;
            const href = a.href;
            let domain = "";
            try { domain = new URL(href).hostname.replace(/^www\./, ""); } catch {}
            results.push({ position: i + 1, title: titleEl.innerText.trim(), url: href, domain });
        });
        const match = results.find(r => r.domain && r.domain.includes((target || "").replace(/^www\./, ""))) || null;
        return { results, match, resultCount: results.length };
    }, targetDomain || "");

    console.log("[Search]", googleUrl);
    console.log("[Search]", data.resultCount, "sonuc");

    return [{
        googleUrl,
        fingerprint,
        resultCount: data.resultCount,
        match: data.match,
        results: data.results.slice(0, 10),
        keyword,
        targetDomain
    }];
}

module.exports = { searchProvider };

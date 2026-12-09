"use strict";

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function collectFingerprint(page) {
    return page.evaluate(() => {
        const fp = {
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            language: navigator.language,
            languages: navigator.languages
                ? [...navigator.languages]
                : [],
            hardwareConcurrency: navigator.hardwareConcurrency || null,
            deviceMemory: navigator.deviceMemory || null,
            maxTouchPoints: navigator.maxTouchPoints || 0,
            webdriver: !!navigator.webdriver,
            screen: {
                width: screen.width,
                height: screen.height,
                availWidth: screen.availWidth,
                availHeight: screen.availHeight,
                colorDepth: screen.colorDepth,
                devicePixelRatio: window.devicePixelRatio || 1
            }
        };

        try {
            fp.timezone =
                Intl.DateTimeFormat().resolvedOptions().timeZone;

            fp.timezoneOffset =
                new Date().getTimezoneOffset();
        } catch {}

        try {
            const canvas = document.createElement("canvas");
            const gl =
                canvas.getContext("webgl") ||
                canvas.getContext("experimental-webgl");

            if (gl) {
                const di =
                    gl.getExtension("WEBGL_debug_renderer_info");

                fp.webgl = {
                    vendor: gl.getParameter(gl.VENDOR),
                    renderer: gl.getParameter(gl.RENDERER),
                    unmaskedVendor: di
                        ? gl.getParameter(di.UNMASKED_VENDOR_WEBGL)
                        : null,
                    unmaskedRenderer: di
                        ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL)
                        : null
                };
            }
        } catch {}

        return fp;
    });
}

async function searchProvider(request, page, context = {}) {
    const {
        keyword,
        targetDomain,
        language = "tr",
        country = "TR"
    } = request;

    try {
        const fingerprint = await collectFingerprint(page);

        const isMobile =
            (fingerprint.maxTouchPoints || 0) > 0 ||
            fingerprint.userAgent.toLowerCase().includes("mobile");

        console.log(
            "[Search] Google aciliyor... Mobil:",
            isMobile
        );

        await page.goto(
            "https://www.google.com/?hl=" +
            encodeURIComponent(language) +
            "&gl=" +
            encodeURIComponent(country),
            {
                waitUntil: "domcontentloaded",
                timeout: 35000
            }
        );

        await sleep(2000);

        const searchBoxSelectors = [
            'textarea[name="q"]',
            'input[name="q"]',
            'input[aria-label*="Search"]',
            'input[aria-label*="Ara"]'
        ];

        let box = null;

        for (const selector of searchBoxSelectors) {
            box = await page.$(selector);
            if (box) break;
        }

        if (!box && isMobile) {
            console.log("[Search] Mobil arama kutusu araniyor...");

            const searchButton = await page.$(
                'button[aria-label*="Search"], ' +
                'button[aria-label*="Ara"], ' +
                'div[role="button"]'
            );

            if (searchButton) {
                await searchButton.click();
                await sleep(1500);
            }

            for (const selector of searchBoxSelectors) {
                box = await page.$(selector);
                if (box) break;
            }
        }

        if (!box) {
            throw new Error("Arama kutusu bulunamadi.");
        }

        await box.click();
        await sleep(500);

        console.log("[Search] Yaziliyor:", keyword);

        for (const char of keyword) {
            await page.keyboard.type(char, {
                delay: 40 + Math.random() * 80
            });
        }

        await sleep(400);
        await page.keyboard.press("Enter");

        await sleep(3000);

        const googleUrl = page.url();

        console.log("[Search] URL:", googleUrl);

        if (
            googleUrl.includes("/sorry/") ||
            googleUrl.includes("consent.google.com")
        ) {
            const error = new Error(
                "Google access restricted or consent required."
            );

            error.code = "ACCESS_DENIED";

            throw error;
        }

        await page.waitForSelector("h3, a[href]", {
            timeout: 12000
        }).catch(() => {});

        await sleep(1000);

        const data = await page.evaluate((target) => {
            const results = [];
            const seen = new Set();

            document.querySelectorAll("h3, a[href]").forEach(el => {
                const anchor =
                    el.tagName === "A"
                        ? el
                        : el.closest("a");

                if (!anchor || !anchor.href) return;

                const href = anchor.href;

                if (
                    href.includes("/search") ||
                    href.includes("/sorry")
                ) {
                    return;
                }

                const title = (
                    el.innerText ||
                    anchor.innerText ||
                    ""
                ).trim();

                if (title.length < 5) return;

                const key = title + href;

                if (seen.has(key)) return;

                seen.add(key);

                let domain = "";

                try {
                    domain = new URL(href)
                        .hostname
                        .replace(/^www\./, "");
                } catch {}

                results.push({
                    position: results.length + 1,
                    title,
                    url: href,
                    domain
                });
            });

            const normalizedTarget = (target || "")
                .toLowerCase()
                .replace(/^www\./, "");

            const match = results.find(result =>
                result.domain &&
                (
                    result.domain === normalizedTarget ||
                    result.domain.endsWith("." + normalizedTarget)
                )
            ) || null;

            return {
                results: results.slice(0, 10),
                match,
                resultCount: results.length
            };
        }, targetDomain || "");

        console.log("[Search]", data.resultCount, "sonuc");

        return [{
            googleUrl,
            fingerprint,
            resultCount: data.resultCount,
            match: data.match,
            results: data.results,
            keyword,
            targetDomain,
            workerId: context.browserWorkerId || null
        }];

    } catch (error) {
        console.error("[Search Error]", error.message);

        // Profil silinmez.
        // Tarayici burada kapatilmaz.
        // BrowserPool worker yasam dongusunu yonetir.

        throw error;
    }
}

module.exports = {
    searchProvider
};

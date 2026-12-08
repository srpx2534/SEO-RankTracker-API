"use strict";

async function searchProvider(request, page, context = {}) {

    const {
        keyword,
        targetDomain,
        maxPages,
        language,
        country,
        includeSubdomains
    } = request;

    const pages = [];

    const response = await page.goto(
        "https://www.google.com/",
        {
            waitUntil: "domcontentloaded",
            timeout: 30000
        }
    );

    const restricted = await page.evaluate(() => {
        return location.pathname.startsWith("/sorry") ||
            location.hostname === "consent.google.com" ||
            Boolean(document.querySelector(
                '#captcha-form, iframe[src*="recaptcha"]'
            ));
    });

    if (
        restricted ||
        [401, 403, 407, 429, 451].includes(response?.status())
    ) {
        throw new Error("Google access restricted.");
    }

    const selector = 'textarea[name="q"], input[name="q"]';

    await page.waitForSelector(selector, {
        visible: true,
        timeout: 10000
    });

    await page.type(selector, keyword);
    await page.keyboard.press('Enter');
    // Diger arama islemleri buraya eklenecek.

    // VISUAL_DEBUG_START

    console.log("[DEBUG] Browser URL:", page.url());
    console.log("[DEBUG] Waiting 15 seconds for visual inspection.");

    await new Promise(resolve => setTimeout(resolve, 15000));

    // VISUAL_DEBUG_END

    return pages;
}

module.exports = {
    searchProvider
};
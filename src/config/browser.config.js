const path = require("path");

require("dotenv").config({
    path: path.resolve(__dirname, "../../.env"),
    quiet: true
});

function positiveInteger(value, fallback, name) {
    const result = Number(value || fallback);

    if (!Number.isInteger(result) || result < 1) {
        throw new Error("Gecersiz ayar: " + name);
    }

    return result;
}

module.exports = Object.freeze({
    serviceKey: process.env.BABLOSOFT_SERVICE_KEY || "",

    maxActiveBrowsers: positiveInteger(
        process.env.MAX_ACTIVE_BROWSERS,
        10,
        "MAX_ACTIVE_BROWSERS"
    ),

    headless: process.env.BROWSER_HEADLESS === "true",

    browserTimeout: positiveInteger(
        process.env.BROWSER_TIMEOUT,
        60000,
        "BROWSER_TIMEOUT"
    ),

    engineTimeout: positiveInteger(
        process.env.ENGINE_TIMEOUT,
        600000,
        "ENGINE_TIMEOUT"
    )
});
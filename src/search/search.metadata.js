"use strict";

const { isIP } = require("node:net");

const {
    DEVICE_TYPES,
    CONNECTION_MODES,
    SEARCH_STATUS
} = require("./search.constants");

function object(value) {

    if (value == null) {
        return {};
    }

    if (
        typeof value !== "object" ||
        Array.isArray(value)
    ) {
        throw new TypeError("Invalid metadata object.");
    }

    return value;
}

function text(value, maxLength = 4096) {

    if (value == null) {
        return null;
    }

    if (
        typeof value !== "string" ||
        value.trim().length === 0 ||
        value.length > maxLength ||
        /[\u0000-\u001f\u007f]/u.test(value)
    ) {
        throw new TypeError("Invalid metadata text.");
    }

    return value.trim();
}

function number(value, min = 0, max = Number.MAX_SAFE_INTEGER) {

    if (value == null) {
        return null;
    }

    if (
        !Number.isFinite(value) ||
        value < min ||
        value > max
    ) {
        throw new RangeError("Invalid metadata number.");
    }

    return value;
}

function integer(value, min = 0, max = Number.MAX_SAFE_INTEGER) {

    const result = number(value, min, max);

    if (
        result !== null &&
        !Number.isSafeInteger(result)
    ) {
        throw new RangeError("Invalid metadata integer.");
    }

    return result;
}

function boolean(value) {

    if (value == null) {
        return null;
    }

    if (typeof value !== "boolean") {
        throw new TypeError("Invalid metadata boolean.");
    }

    return value;
}

function enumeration(value, allowed) {

    if (value == null) {
        return null;
    }

    if (!allowed.includes(value)) {
        throw new Error("Invalid metadata enumeration.");
    }

    return value;
}

function identifier(value, prefix) {

    if (value == null) {
        return null;
    }

    const pattern = new RegExp(
        "^" + prefix +
        "_[a-f0-9]{8}-[a-f0-9]{4}-" +
        "[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$"
    );

    if (
        typeof value !== "string" ||
        !pattern.test(value)
    ) {
        throw new Error("Invalid metadata identifier.");
    }

    return value;
}

function timestamp(value) {

    if (value == null) {
        return null;
    }

    if (
        typeof value !== "string" ||
        !Number.isFinite(Date.parse(value))
    ) {
        throw new Error("Invalid metadata timestamp.");
    }

    return new Date(value).toISOString();
}

function safeUrl(value) {

    if (value == null) {
        return null;
    }

    if (
        typeof value !== "string" ||
        value.length > 8192
    ) {
        throw new Error("Invalid URL.");
    }

    const url = new URL(value);

    if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
    ) {
        throw new Error("Unsafe URL.");
    }

    for (const key of url.searchParams.keys()) {

        const normalized = key
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");

        if ([
            "password",
            "passwd",
            "apikey",
            "token",
            "accesstoken",
            "refreshtoken",
            "sessiontoken",
            "authorization",
            "secret",
            "clientsecret"
        ].includes(normalized)) {
            throw new Error("Sensitive URL parameter.");
        }
    }

    return url.href;
}

function googleUrl(value) {

    const normalized = safeUrl(value);

    if (normalized === null) {
        return null;
    }

    const host = new URL(normalized).hostname;

    const allowedHosts = [
        "google.com",
        "www.google.com",
        "google.com.tr",
        "www.google.com.tr"
    ];

    if (!allowedHosts.includes(host)) {
        throw new Error("Invalid Google URL host.");
    }

    return normalized;
}

function dimensions(input, screen = false) {

    if (input == null) {
        return null;
    }

    const value = object(input);

    const result = {
        width: integer(value.width, 1, 100000),
        height: integer(value.height, 1, 100000)
    };

    if (screen) {
        result.colorDepth = integer(
            value.colorDepth,
            1,
            128
        );
    }

    return Object.freeze(result);
}

function languageList(input) {

    if (input == null) {
        return null;
    }

    if (
        !Array.isArray(input) ||
        input.length > 50
    ) {
        throw new Error("Invalid browser languages.");
    }

    return Object.freeze(
        input.map(value => {

            const language = text(value, 64);

            if (language === null) {
                throw new Error("Invalid browser language.");
            }

            return language;
        })
    );
}

function createBrowserMetadata(input) {

    const value = object(input);

    return Object.freeze({
        workerId: identifier(value.workerId, "worker"),
        name: text(value.name, 128),
        version: text(value.version, 128),
        userAgent: text(value.userAgent, 4096),
        headless: boolean(value.headless),
        platform: text(value.platform, 128),
        language: text(value.language, 64),
        languages: languageList(value.languages),
        timezone: text(value.timezone, 128),
        viewport: dimensions(value.viewport),
        screen: dimensions(value.screen, true),
        devicePixelRatio: number(
            value.devicePixelRatio, 0.01, 100
        ),
        hardwareConcurrency: integer(
            value.hardwareConcurrency, 1, 65536
        ),
        deviceMemoryGB: number(
            value.deviceMemoryGB, 0.01, 65536
        ),
        maxTouchPoints: integer(
            value.maxTouchPoints, 0, 1000
        ),
        cookieEnabled: boolean(value.cookieEnabled)
    });
}

function createProfileMetadata(input) {

    const value = object(input);

    return Object.freeze({
        id: identifier(value.id, "profile"),
        createdAt: timestamp(value.createdAt),
        browserInitialized: boolean(
            value.browserInitialized
        ),
        persistent: boolean(value.persistent)
    });
}

function createConnectionMetadata(input) {

    const value = object(input);

    const mode = enumeration(
        value.mode,
        CONNECTION_MODES
    );

    const proxyId = identifier(
        value.proxyId,
        "proxy"
    );

    const ip = text(value.ip, 64);

    if (ip !== null && isIP(ip) === 0) {
        throw new Error("Invalid connection IP.");
    }

    if (mode === "DIRECT" && proxyId !== null) {
        throw new Error("Unexpected proxy identifier.");
    }

    const country = text(value.country, 2);

    if (
        country !== null &&
        !/^[A-Z]{2}$/.test(country)
    ) {
        throw new Error("Invalid connection country.");
    }

    return Object.freeze({
        mode,
        proxyId,
        ip,
        ipVersion: ip === null ? null : isIP(ip),
        country,
        region: text(value.region, 256),
        city: text(value.city, 256),
        verifiedAt: timestamp(value.verifiedAt)
    });
}

function createDeviceMetadata(input) {

    const value = object(input);

    return Object.freeze({
        type: enumeration(value.type, DEVICE_TYPES)
    });
}

function createSearchMetadata(input) {

    const value = object(input);

    return Object.freeze({
        engine: "GOOGLE",
        initialSearchUrl: googleUrl(
            value.initialSearchUrl
        ),
        finalSearchUrl: googleUrl(
            value.finalSearchUrl
        ),
        httpStatus: integer(
            value.httpStatus, 100, 599
        )
    });
}

function createPageHistory(input, maxPages) {

    if (input == null) {
        return null;
    }

    if (
        !Array.isArray(input) ||
        input.length > maxPages
    ) {
        throw new Error("Invalid page history.");
    }

    return Object.freeze(
        input.map((entry, index) => {

            const value = object(entry);

            const page = integer(
                value.page, 1, maxPages
            );

            if (page !== index + 1) {
                throw new Error("Invalid page sequence.");
            }

            const status = enumeration(
                value.status,
                [
                    "VERIFIED",
                    "CAPTCHA",
                    "ACCESS_DENIED",
                    "RATE_LIMITED",
                    "CONSENT_REQUIRED",
                    "TIMEOUT",
                    "NETWORK_ERROR",
                    "PARSE_ERROR",
                    "INCOMPLETE",
                    "INTERNAL_ERROR"
                ]
            );

            if (status === null) {
                throw new Error("Page status required.");
            }

            const organicResults = integer(
                value.organicResults
            );

            if (
                status === "VERIFIED" &&
                organicResults === null
            ) {
                throw new Error(
                    "Verified result count required."
                );
            }

            if (
                status !== "VERIFIED" &&
                organicResults !== null
            ) {
                throw new Error(
                    "Unverified organic result count."
                );
            }

            return Object.freeze({
                page,
                url: googleUrl(value.url),
                status,
                httpStatus: integer(
                    value.httpStatus, 100, 599
                ),
                organicResults,
                loadMs: integer(value.loadMs),
                parseMs: integer(value.parseMs),
                durationMs: integer(value.durationMs)
            });
        })
    );
}

function createTimingMetadata(input, durationMs) {

    const value = object(input);

    const result = {
        queueWaitMs: integer(value.queueWaitMs),
        browserLaunchMs: integer(value.browserLaunchMs),
        navigationMs: integer(value.navigationMs),
        pageLoadMs: integer(value.pageLoadMs),
        parsingMs: integer(value.parsingMs),
        validationMs: integer(value.validationMs),
        retryWaitMs: integer(value.retryWaitMs),
        totalMs: durationMs
    };

    return Object.freeze(result);
}

function createRetryMetadata(input) {

    const value = object(input);

    const attempts = integer(value.attempts, 0, 100);
    const retries = integer(value.retries, 0, 99);

    if (
        attempts !== null &&
        retries !== null &&
        retries !== Math.max(0, attempts - 1)
    ) {
        throw new Error("Retry count mismatch.");
    }

    let history = null;

    if (value.history != null) {

        if (
            !Array.isArray(value.history) ||
            value.history.length > 100
        ) {
            throw new Error("Invalid retry history.");
        }

        history = Object.freeze(
            value.history.map((entry, index) => {

                const item = object(entry);

                const attempt = integer(
                    item.attempt, 1, 100
                );

                if (attempt !== index + 1) {
                    throw new Error(
                        "Invalid retry sequence."
                    );
                }

                return Object.freeze({
                    attempt,
                    status: enumeration(
                        item.status,
                        Object.values(SEARCH_STATUS)
                    ),
                    durationMs: integer(item.durationMs),
                    waitMs: integer(item.waitMs)
                });
            })
        );

        if (
            attempts !== null &&
            history.length !== attempts
        ) {
            throw new Error(
                "Retry history count mismatch."
            );
        }
    }

    return Object.freeze({
        attempts,
        retries,
        history
    });
}

module.exports = {
    safeUrl,
    googleUrl,
    createBrowserMetadata,
    createProfileMetadata,
    createConnectionMetadata,
    createDeviceMetadata,
    createSearchMetadata,
    createPageHistory,
    createTimingMetadata,
    createRetryMetadata
};
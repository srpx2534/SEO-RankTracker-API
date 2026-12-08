"use strict";

const { normalizeDomain } = require("../utils/helpers");

const {
    SEARCH_DEFAULTS,
    SEARCH_LIMITS
} = require("./search.constants");

const ALLOWED_FIELDS = new Set([
    "keyword",
    "targetDomain",
    "maxPages",
    "language",
    "country",
    "includeSubdomains"
]);

function createSearchRequest(input) {

    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        throw new TypeError("Invalid search request.");
    }

    for (const key of Object.keys(input)) {
        if (!ALLOWED_FIELDS.has(key)) {
            throw new Error("Unknown search request field.");
        }
    }

    if (
        typeof input.keyword !== "string" ||
        input.keyword.trim().length === 0 ||
        input.keyword.length > SEARCH_LIMITS.maxKeywordLength ||
        /[\u0000-\u001f\u007f]/u.test(input.keyword)
    ) {
        throw new Error("Invalid search keyword.");
    }

    const targetDomain = normalizeDomain(input.targetDomain);

    const maxPages =
        input.maxPages === undefined
            ? SEARCH_DEFAULTS.maxPages
            : input.maxPages;

    if (
        !Number.isSafeInteger(maxPages) ||
        maxPages < SEARCH_LIMITS.minPages ||
        maxPages > SEARCH_LIMITS.maxPages
    ) {
        throw new RangeError("Invalid maximum page count.");
    }

    const language =
        input.language === undefined
            ? SEARCH_DEFAULTS.language
            : input.language;

    if (
        typeof language !== "string" ||
        !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(language)
    ) {
        throw new Error("Invalid search language.");
    }

    const country =
        input.country === undefined
            ? SEARCH_DEFAULTS.country
            : input.country;

    if (
        typeof country !== "string" ||
        !/^[A-Z]{2}$/.test(country)
    ) {
        throw new Error("Invalid search country.");
    }

    const includeSubdomains =
        input.includeSubdomains === undefined
            ? SEARCH_DEFAULTS.includeSubdomains
            : input.includeSubdomains;

    if (typeof includeSubdomains !== "boolean") {
        throw new TypeError("Invalid subdomain option.");
    }

    return Object.freeze({
        keyword: input.keyword.trim(),
        targetDomain,
        maxPages,
        language,
        country,
        includeSubdomains
    });
}

module.exports = {
    createSearchRequest
};
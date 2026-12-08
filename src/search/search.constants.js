"use strict";

const SEARCH_STATUS = Object.freeze({
    FOUND: "FOUND",
    NOT_FOUND: "NOT_FOUND",
    CAPTCHA: "CAPTCHA",
    ACCESS_DENIED: "ACCESS_DENIED",
    RATE_LIMITED: "RATE_LIMITED",
    CONSENT_REQUIRED: "CONSENT_REQUIRED",
    TIMEOUT: "TIMEOUT",
    NETWORK_ERROR: "NETWORK_ERROR",
    PARSE_ERROR: "PARSE_ERROR",
    INCOMPLETE: "INCOMPLETE",
    INTERNAL_ERROR: "INTERNAL_ERROR"
});

const SEARCH_DEFAULTS = Object.freeze({
    maxPages: 10,
    language: "tr",
    country: "TR",
    includeSubdomains: false
});

const SEARCH_LIMITS = Object.freeze({
    maxKeywordLength: 500,
    minPages: 1,
    maxPages: 100
});

const DEVICE_TYPES = Object.freeze([
    "DESKTOP",
    "MOBILE",
    "TABLET"
]);

const CONNECTION_MODES = Object.freeze([
    "DIRECT",
    "PROXY"
]);

module.exports = {
    SEARCH_STATUS,
    SEARCH_DEFAULTS,
    SEARCH_LIMITS,
    DEVICE_TYPES,
    CONNECTION_MODES
};
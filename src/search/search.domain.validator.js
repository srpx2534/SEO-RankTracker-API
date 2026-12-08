"use strict";

const { performance } = require("node:perf_hooks");

const {
    normalizeDomain
} = require("../utils/helpers");

const {
    safeUrl
} = require("./search.metadata");

const DOMAIN_STATUS = Object.freeze({

    CONSISTENT: "CONSISTENT",

    UNRESOLVED: "UNRESOLVED",

    CONFLICT: "CONFLICT",

    INVALID: "INVALID"
});

function canonicalDomain(value) {

    const normalized = normalizeDomain(value);

    if (
        typeof normalized !== "string" ||
        !normalized
    ) {
        throw new TypeError("Invalid domain.");
    }

    return normalized;
}

function equivalentDomains(
    first,
    second,
    wwwEquivalent = true
) {

    if (typeof wwwEquivalent !== "boolean") {
        throw new TypeError("Invalid WWW option.");
    }

    const left = canonicalDomain(first);

    const right = canonicalDomain(second);

    if (left === right) {
        return true;
    }

    if (!wwwEquivalent) {
        return false;
    }

    return (

        left === `www.${right}` ||

        right === `www.${left}`
    );
}

function inspectHttpAddress(value) {

    if (
        typeof value !== "string" ||
        !value.trim() ||
        value.length > 8192
    ) {
        throw new TypeError("Invalid URL.");
    }

    const raw = value.trim();

    if (
        !/^https?:\/\//i.test(raw) ||
        /[\s\\\u0000-\u001f\u007f]/u.test(raw)
    ) {
        throw new TypeError("Invalid URL format.");
    }

    const normalized = safeUrl(raw);

    if (!normalized) {
        throw new TypeError("Unsafe URL.");
    }

    const parsed = new URL(normalized);

    if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password ||
        parsed.port
    ) {
        throw new TypeError("Unsupported URL.");
    }

    return Object.freeze({

        url: parsed.href,

        domain: canonicalDomain(parsed.hostname),

        protocol: parsed.protocol
    });
}

function validateOptions(options) {

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid options.");
    }

    for (const key of Object.keys(options)) {

        if (key !== "wwwEquivalent") {
            throw new TypeError("Unknown option.");
        }
    }

    const wwwEquivalent =
        options.wwwEquivalent === undefined
            ? true
            : options.wwwEquivalent;

    if (typeof wwwEquivalent !== "boolean") {
        throw new TypeError("Invalid WWW option.");
    }

    return wwwEquivalent;
}

function validateCandidateDomain(
    candidate,
    options = {}
) {

    const started = performance.now();

    const wwwEquivalent = validateOptions(options);

    let declaredDomain = null;

    let displayedDomain = null;

    let destinationDomain = null;

    let displayedUrl = null;

    let destinationUrl = null;

    function result(status, reason) {

        return Object.freeze({

            status,

            reason,

            declaredDomain,

            displayedDomain,

            destinationDomain,

            displayedUrl,

            destinationUrl,

            wwwEquivalent,

            domainConsistencyChecked:
                status !== DOMAIN_STATUS.INVALID,

            destinationConsistencyChecked:
                destinationDomain !== null &&
                status !== DOMAIN_STATUS.INVALID,

            domainVerified: false,

            destinationUrlVerified: false,

            rankingVerified: false,

            durationMs: Number(
                (performance.now() - started).toFixed(3)
            )
        });
    }

    if (
        !candidate ||
        typeof candidate !== "object" ||
        Array.isArray(candidate)
    ) {

        return result(
            DOMAIN_STATUS.INVALID,
            "INVALID_CANDIDATE"
        );
    }

    try {

        declaredDomain = canonicalDomain(
            candidate.domain
        );

    } catch {

        return result(
            DOMAIN_STATUS.INVALID,
            "INVALID_DECLARED_DOMAIN"
        );
    }

    try {

        const displayed = inspectHttpAddress(
            candidate.displayedUrl
        );

        displayedDomain = displayed.domain;

        displayedUrl = displayed.url;

    } catch {

        return result(
            DOMAIN_STATUS.INVALID,
            "INVALID_DISPLAYED_URL"
        );
    }

    if (
        !equivalentDomains(
            declaredDomain,
            displayedDomain,
            wwwEquivalent
        )
    ) {

        return result(
            DOMAIN_STATUS.CONFLICT,
            "DISPLAYED_DOMAIN_CONFLICT"
        );
    }

    if (
        candidate.siteUrl === null ||
        candidate.siteUrl === undefined
    ) {

        return result(
            DOMAIN_STATUS.UNRESOLVED,
            "DESTINATION_UNRESOLVED"
        );
    }

    try {

        const destination = inspectHttpAddress(
            candidate.siteUrl
        );

        destinationDomain = destination.domain;

        destinationUrl = destination.url;

    } catch {

        return result(
            DOMAIN_STATUS.INVALID,
            "INVALID_DESTINATION_URL"
        );
    }

    if (
        !equivalentDomains(
            displayedDomain,
            destinationDomain,
            wwwEquivalent
        ) ||

        !equivalentDomains(
            declaredDomain,
            destinationDomain,
            wwwEquivalent
        )
    ) {

        return result(
            DOMAIN_STATUS.CONFLICT,
            "DESTINATION_DOMAIN_CONFLICT"
        );
    }

    return result(
        DOMAIN_STATUS.CONSISTENT,
        null
    );
}

function validateCandidateDomains(
    candidates,
    options = {}
) {

    const started = performance.now();

    validateOptions(options);

    if (!Array.isArray(candidates)) {
        throw new TypeError("Invalid candidate collection.");
    }

    const results = candidates.map(

        (candidate, index) => Object.freeze({

            candidateOrder: index + 1,

            ...validateCandidateDomain(
                candidate,
                options
            )
        })
    );

    const counts = {

        consistent: 0,

        unresolved: 0,

        conflicts: 0,

        invalid: 0
    };

    for (const result of results) {

        switch (result.status) {

            case DOMAIN_STATUS.CONSISTENT:
                counts.consistent++;
                break;

            case DOMAIN_STATUS.UNRESOLVED:
                counts.unresolved++;
                break;

            case DOMAIN_STATUS.CONFLICT:
                counts.conflicts++;
                break;

            case DOMAIN_STATUS.INVALID:
                counts.invalid++;
                break;
        }
    }

    const hasErrors =
        counts.conflicts > 0 ||
        counts.invalid > 0;

    const status =
        results.length === 0
            ? "EMPTY_COLLECTION"
            : hasErrors
                ? "DOMAIN_CHECK_ERROR"
                : counts.unresolved > 0
                    ? "DOMAIN_CHECK_INCOMPLETE"
                    : "DOMAIN_CHECKS_PASSED";

    return Object.freeze({

        status,

        totalCandidates: results.length,

        ...counts,

        results: Object.freeze(results),

        allConsistent:
            results.length > 0 &&
            counts.consistent === results.length,

        domainVerified: false,

        destinationUrlsVerified: false,

        rankingVerified: false,

        scanComplete: false,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        )
    });
}

module.exports = {

    DOMAIN_STATUS,

    canonicalDomain,

    equivalentDomains,

    inspectHttpAddress,

    validateCandidateDomain,

    validateCandidateDomains
};
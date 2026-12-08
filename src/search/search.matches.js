"use strict";

const { performance } = require("node:perf_hooks");

const {
    normalizeDomain
} = require("../utils/helpers");

const {
    validatePageSequence
} = require("./search.page.validator");

function requireDomain(value) {

    if (typeof value !== "string") {
        throw new TypeError("Invalid domain.");
    }

    const normalized = normalizeDomain(value);

    if (
        typeof normalized !== "string" ||
        !normalized
    ) {
        throw new TypeError("Invalid domain.");
    }

    return normalized;
}

function normalizeOptions(options = {}) {

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid match options.");
    }

    const allowed = [
        "expectedPages",
        "includeSubdomains",
        "wwwEquivalent"
    ];

    for (const key of Object.keys(options)) {

        if (!allowed.includes(key)) {
            throw new TypeError("Unknown match option.");
        }
    }

    const includeSubdomains =
        options.includeSubdomains === undefined
            ? false
            : options.includeSubdomains;

    const wwwEquivalent =
        options.wwwEquivalent === undefined
            ? true
            : options.wwwEquivalent;

    if (
        typeof includeSubdomains !== "boolean" ||
        typeof wwwEquivalent !== "boolean"
    ) {
        throw new TypeError("Invalid domain match options.");
    }

    return Object.freeze({

        expectedPages: options.expectedPages,

        includeSubdomains,

        wwwEquivalent
    });
}

function compareCandidateDomain(
    candidateDomain,
    targetDomain,
    options = {}
) {

    const settings = normalizeOptions(options);

    const candidate = requireDomain(candidateDomain);

    const target = requireDomain(targetDomain);

    if (candidate === target) {
        return "EXACT";
    }

    const removeWww = value =>
        value.startsWith("www.")
            ? value.slice(4)
            : value;

    const comparableCandidate =
        settings.wwwEquivalent
            ? removeWww(candidate)
            : candidate;

    const comparableTarget =
        settings.wwwEquivalent
            ? removeWww(target)
            : target;

    if (
        settings.wwwEquivalent &&
        comparableCandidate === comparableTarget
    ) {
        return "WWW_EQUIVALENT";
    }

    if (
        settings.includeSubdomains &&
        comparableCandidate.endsWith(
            "." + comparableTarget
        )
    ) {
        return "SUBDOMAIN";
    }

    return null;
}

function collectCandidateMatches(
    entries,
    targetDomain,
    options = {}
) {

    const started = performance.now();

    const target = requireDomain(targetDomain);

    const settings = normalizeOptions(options);

    function duration() {

        return Number(
            (performance.now() - started).toFixed(3)
        );
    }

    function failure(reason, failedPage = null) {

        return Object.freeze({

            status: "MATCH_COLLECTION_ERROR",

            reason,

            failedPage,

            targetDomain: target,

            pagesScanned: null,

            totalCandidates: null,

            totalMatches: null,

            organicMatchCount: null,

            advertisementMatchCount: null,

            bestOrganicMatch: null,

            bestAdvertisementMatch: null,

            bestCombinedMatch: null,

            matchedPages: Object.freeze([]),

            matches: Object.freeze([]),

            organicMatches: Object.freeze([]),

            advertisementMatches: Object.freeze([]),

            rankingVerified: false,

            domainVerified: false,

            destinationUrlsVerified: false,

            scanComplete: false,

            durationMs: duration()
        });
    }

    const validation = validatePageSequence(
        entries,
        {
            expectedPages: settings.expectedPages
        }
    );

    if (
        validation.status !==
        "PAGE_CONTENT_CHECKS_PASSED"
    ) {

        return failure(
            validation.reason,
            validation.failedPage
        );
    }

    const ranking = validation.ranking;

    const matches = [];

    const organicMatches = [];

    const advertisementMatches = [];

    const matchedPages = new Set();

    for (const item of ranking.results) {

        let matchType;

        try {

            matchType = compareCandidateDomain(
                item.domain,
                target,
                settings
            );

        } catch {

            return failure(
                "INVALID_CANDIDATE_DOMAIN",
                item.page
            );
        }

        if (matchType === null) {
            continue;
        }

        const match = Object.freeze({

            ...item,

            matchType,

            targetDomain: target,

            rankingVerified: false,

            domainVerified: false,

            destinationUrlVerified: false
        });

        matches.push(match);

        matchedPages.add(match.page);

        if (match.type === "ORGANIC") {

            organicMatches.push(match);

        } else if (
            match.type === "ADVERTISEMENT"
        ) {

            advertisementMatches.push(match);

        } else {

            return failure(
                "UNKNOWN_RESULT_TYPE",
                match.page
            );
        }
    }

    return Object.freeze({

        status: matches.length > 0
            ? "CANDIDATE_MATCHES_FOUND"
            : "NO_CANDIDATE_MATCH",

        reason: null,

        failedPage: null,

        targetDomain: target,

        includeSubdomains:
            settings.includeSubdomains,

        wwwEquivalent:
            settings.wwwEquivalent,

        pagesScanned:
            ranking.pagesScanned,

        totalCandidates:
            ranking.totalCandidates,

        totalMatches:
            matches.length,

        organicMatchCount:
            organicMatches.length,

        advertisementMatchCount:
            advertisementMatches.length,

        bestOrganicMatch:
            organicMatches[0] ?? null,

        bestAdvertisementMatch:
            advertisementMatches[0] ?? null,

        bestCombinedMatch:
            matches[0] ?? null,

        matchedPages: Object.freeze(
            Array.from(matchedPages)
        ),

        matches: Object.freeze(matches),

        organicMatches:
            Object.freeze(organicMatches),

        advertisementMatches:
            Object.freeze(advertisementMatches),

        contentChecksPassed: true,

        rankingVerified: false,

        domainVerified: false,

        destinationUrlsVerified: false,

        scanComplete: false,

        durationMs: duration()
    });
}

module.exports = {

    compareCandidateDomain,

    collectCandidateMatches
};
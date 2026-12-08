"use strict";

const { performance } = require("node:perf_hooks");

const {
    createSearchRequest
} = require("./search.request");

const {
    createSearchResult
} = require("./search.result");

const {
    validateTargetMatchCollection
} = require("./search.match.validator");

function createIntegratedSearchResult(
    requestInput,
    candidates,
    metadata = {}
) {

    const started = performance.now();

    const request = createSearchRequest(requestInput);

    if (!Array.isArray(candidates)) {
        throw new TypeError("Invalid candidates.");
    }

    if (
        !metadata ||
        typeof metadata !== "object" ||
        Array.isArray(metadata)
    ) {
        throw new TypeError("Invalid metadata.");
    }

    const allowedMetadata = new Set([
        "browser",
        "profile",
        "connection",
        "device",
        "search",
        "timing",
        "retry",
        "durationMs"
    ]);

    for (const key of Object.keys(metadata)) {
        if (!allowedMetadata.has(key)) {
            throw new TypeError("Unknown metadata field.");
        }
    }

    const validation = validateTargetMatchCollection(
        candidates,
        request.targetDomain,
        {
            includeSubdomains:
                request.includeSubdomains,

            wwwEquivalent: true
        }
    );

    let reason = validation.reason;

    let failed =
        validation.status === "MATCH_VALIDATION_ERROR";

    if (!failed) {

        let page = 0;

        let combined = 0;

        let organic = 0;

        let advertisement = 0;

        let localCombined = 0;

        let localOrganic = 0;

        let localAdvertisement = 0;

        for (const item of candidates) {

            if (
                item.page > request.maxPages ||
                item.page < page ||
                item.page > page + 1
            ) {
                failed = true;
                reason = "INVALID_PAGE_SEQUENCE";
                break;
            }

            if (item.page !== page) {

                page = item.page;

                localCombined = 0;

                localOrganic = 0;

                localAdvertisement = 0;
            }

            combined++;

            localCombined++;

            if (
                item.candidateGlobalRank !== combined ||
                item.candidatePageRank !== localCombined
            ) {
                failed = true;
                reason = "COMBINED_RANK_SEQUENCE_CONFLICT";
                break;
            }

            if (item.type === "ORGANIC") {

                organic++;

                localOrganic++;

                if (
                    item.candidateOrganicRank !== organic ||
                    item.candidateOrganicPageRank !== localOrganic
                ) {
                    failed = true;
                    reason = "ORGANIC_RANK_SEQUENCE_CONFLICT";
                    break;
                }

            } else {

                advertisement++;

                localAdvertisement++;

                if (
                    item.candidateAdvertisementRank !== advertisement ||
                    item.candidateAdvertisementPageRank !== localAdvertisement
                ) {
                    failed = true;
                    reason = "ADVERTISEMENT_RANK_SEQUENCE_CONFLICT";
                    break;
                }
            }
        }
    }

    const matches = Object.freeze(
        failed ? [] : [...validation.matches]
    );

    const organicMatches = Object.freeze(
        matches.filter(item => item.type === "ORGANIC")
    );

    const advertisementMatches = Object.freeze(
        matches.filter(item => item.type === "ADVERTISEMENT")
    );

    const base = createSearchResult(
        request,
        {
            ...metadata,

            status: failed
                ? "PARSE_ERROR"
                : "INCOMPLETE",

            pagesScanned: 0,

            organicResultsScanned: 0,

            scanComplete: false,

            endOfResultsVerified: false,

            match: null,

            history: []
        }
    );

    const candidateStatus = failed

        ? "CANDIDATE_VALIDATION_ERROR"

        : matches.length === 0

            ? "NO_CANDIDATE_MATCH"

            : validation.status;

    return Object.freeze({

        ...base,

        candidateStatus,

        candidateReason: reason,

        candidatePagesObserved: failed

            ? null

            : new Set(
                candidates.map(item => item.page)
            ).size,

        candidateResultsObserved: failed
            ? null
            : candidates.length,

        candidateOrganicResultsObserved: failed

            ? null

            : candidates.filter(
                item => item.type === "ORGANIC"
            ).length,

        candidateAdvertisementResultsObserved: failed

            ? null

            : candidates.filter(
                item => item.type === "ADVERTISEMENT"
            ).length,

        candidateMatchCount: failed
            ? null
            : matches.length,

        candidateOrganicMatchCount: failed
            ? null
            : organicMatches.length,

        candidateAdvertisementMatchCount: failed
            ? null
            : advertisementMatches.length,

        candidateMatches: matches,

        candidateOrganicMatches: organicMatches,

        candidateAdvertisementMatches:
            advertisementMatches,

        bestOrganicCandidate:
            organicMatches[0] ?? null,

        bestAdvertisementCandidate:
            advertisementMatches[0] ?? null,

        bestCombinedCandidate:
            matches[0] ?? null,

        domainVerified: false,

        destinationUrlsVerified: false,

        rankingVerified: false,

        pageSequenceVerified: false,

        liveNavigationPerformed: false,

        integrationDurationMs: Number(
            (performance.now() - started).toFixed(3)
        )
    });
}

module.exports = {
    createIntegratedSearchResult
};
"use strict";

const { performance } = require("node:perf_hooks");

function calculatePageRanks(page, parsed) {

    const started = performance.now();

    if (
        !Number.isSafeInteger(page) ||
        page < 1 ||
        page > 100
    ) {
        throw new RangeError("Invalid page number.");
    }

    if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
    ) {
        throw new TypeError("Invalid parsed result.");
    }

    function failure(reason) {

        return Object.freeze({
            status: "PARSE_ERROR",
            page,
            reason,
            totalCandidates: null,
            organicCandidates: null,
            advertisementCandidates: null,
            results: Object.freeze([]),
            rankingVerified: false,
            destinationUrlsVerified: false,
            durationMs: Math.round(
                performance.now() - started
            )
        });
    }

    if (
        parsed.status !== "CANDIDATES_EXTRACTED" ||
        parsed.stage !== "COMPLETE" ||
        !Array.isArray(parsed.results)
    ) {
        return failure("UNVERIFIED_INPUT");
    }

    if (
        parsed.results.length === 0 ||
        parsed.totalCandidates !== parsed.results.length
    ) {
        return failure("INVALID_RESULT_COUNT");
    }

    let organic = 0;
    let advertisement = 0;

    const results = [];

    for (let index = 0; index < parsed.results.length; index++) {

        const item = parsed.results[index];

        if (
            !item ||
            typeof item !== "object" ||
            Array.isArray(item) ||
            typeof item.title !== "string" ||
            !item.title.trim() ||
            typeof item.domain !== "string" ||
            !item.domain.trim()
        ) {
            return failure("INVALID_CANDIDATE");
        }

        if (
            item.type !== "ORGANIC" &&
            item.type !== "ADVERTISEMENT"
        ) {
            return failure("UNKNOWN_RESULT_TYPE");
        }

        const isAdvertisement =
            item.type === "ADVERTISEMENT";

        if (item.isAdvertisement !== isAdvertisement) {
            return failure("TYPE_CONFLICT");
        }

        if (isAdvertisement) {
            advertisement++;
        } else {
            organic++;
        }

        const combinedRank = index + 1;

        const organicRank = isAdvertisement
            ? null
            : organic;

        const advertisementRank = isAdvertisement
            ? advertisement
            : null;

        if (
            item.candidatePageRank !== combinedRank ||
            item.candidateOrganicPageRank !== organicRank ||
            item.candidateAdvertisementPageRank !==
                advertisementRank
        ) {
            return failure("RANK_CONFLICT");
        }

        results.push(Object.freeze({

            ...item,

            page,

            candidatePageRank: combinedRank,

            candidateOrganicPageRank: organicRank,

            candidateAdvertisementPageRank:
                advertisementRank,

            rankingVerified: false
        }));
    }

    if (
        parsed.organicCandidates !== organic ||
        parsed.advertisementCandidates !== advertisement
    ) {
        return failure("COUNT_CONFLICT");
    }

    return Object.freeze({

        status: "CANDIDATE_RANKS_CALCULATED",

        page,

        reason: null,

        totalCandidates: results.length,

        organicCandidates: organic,

        advertisementCandidates: advertisement,

        results: Object.freeze(results),

        rankingVerified: false,

        destinationUrlsVerified: false,

        durationMs: Math.round(
            performance.now() - started
        )
    });
}

module.exports = {
    calculatePageRanks
};
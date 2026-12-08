"use strict";

const { performance } = require("node:perf_hooks");

const {
    calculatePageRanks
} = require("./search.rank");

function calculateGlobalRanks(pages) {

    const started = performance.now();

    if (!Array.isArray(pages)) {
        throw new TypeError("Invalid page collection.");
    }

    if (pages.length > 100) {
        throw new RangeError("Page limit exceeded.");
    }

    function duration() {
        return Math.round(
            performance.now() - started
        );
    }

    function failure(reason, failedPage = null) {

        return Object.freeze({

            status: "PARSE_ERROR",

            reason,

            failedPage,

            pagesScanned: null,

            totalCandidates: null,

            organicCandidates: null,

            advertisementCandidates: null,

            pages: Object.freeze([]),

            results: Object.freeze([]),

            rankingVerified: false,

            destinationUrlsVerified: false,

            pageSequenceVerified: false,

            durationMs: duration()
        });
    }

    if (pages.length === 0) {
        return failure("EMPTY_PAGE_COLLECTION");
    }

    let combinedOffset = 0;
    let organicOffset = 0;
    let advertisementOffset = 0;

    const results = [];
    const pageSummaries = [];

    for (
        let index = 0;
        index < pages.length;
        index++
    ) {

        const expectedPage = index + 1;

        const input = pages[index];

        if (
            !input ||
            typeof input !== "object" ||
            Array.isArray(input)
        ) {
            return failure(
                "INVALID_PAGE",
                expectedPage
            );
        }

        if (input.page !== expectedPage) {

            return failure(
                "PAGE_SEQUENCE_CONFLICT",
                expectedPage
            );
        }

        if (
            input.status !==
                "CANDIDATE_RANKS_CALCULATED" ||
            !Array.isArray(input.results)
        ) {

            return failure(
                "INVALID_PAGE_STATUS",
                expectedPage
            );
        }

        if (
            input.results.some(item =>
                !item ||
                item.page !== expectedPage
            )
        ) {

            return failure(
                "RESULT_PAGE_CONFLICT",
                expectedPage
            );
        }

        const checked = calculatePageRanks(
            expectedPage,
            {
                status: "CANDIDATES_EXTRACTED",
                stage: "COMPLETE",

                totalCandidates:
                    input.totalCandidates,

                organicCandidates:
                    input.organicCandidates,

                advertisementCandidates:
                    input.advertisementCandidates,

                results: input.results
            }
        );

        if (
            checked.status !==
            "CANDIDATE_RANKS_CALCULATED"
        ) {

            return failure(
                checked.reason || "INVALID_PAGE_RANKS",
                expectedPage
            );
        }

        const pageResults = [];

        for (const item of checked.results) {

            const candidateGlobalRank =
                combinedOffset +
                item.candidatePageRank;

            const candidateOrganicRank =
                item.candidateOrganicPageRank === null
                    ? null
                    : organicOffset +
                        item.candidateOrganicPageRank;

            const candidateAdvertisementRank =
                item.candidateAdvertisementPageRank === null
                    ? null
                    : advertisementOffset +
                        item.candidateAdvertisementPageRank;

            const ranked = Object.freeze({

                ...item,

                candidateGlobalRank,

                candidateOrganicRank,

                candidateAdvertisementRank,

                rankingVerified: false
            });

            pageResults.push(ranked);
            results.push(ranked);
        }

        pageSummaries.push(Object.freeze({

            page: expectedPage,

            totalCandidates:
                checked.totalCandidates,

            organicCandidates:
                checked.organicCandidates,

            advertisementCandidates:
                checked.advertisementCandidates,

            combinedOffset,

            organicOffset,

            advertisementOffset,

            firstCandidateGlobalRank:
                combinedOffset + 1,

            lastCandidateGlobalRank:
                combinedOffset +
                checked.totalCandidates,

            firstCandidateOrganicRank:
                checked.organicCandidates > 0
                    ? organicOffset + 1
                    : null,

            lastCandidateOrganicRank:
                checked.organicCandidates > 0
                    ? organicOffset +
                        checked.organicCandidates
                    : null,

            firstCandidateAdvertisementRank:
                checked.advertisementCandidates > 0
                    ? advertisementOffset + 1
                    : null,

            lastCandidateAdvertisementRank:
                checked.advertisementCandidates > 0
                    ? advertisementOffset +
                        checked.advertisementCandidates
                    : null,

            results: Object.freeze(pageResults),

            rankingVerified: false
        }));

        combinedOffset += checked.totalCandidates;

        organicOffset += checked.organicCandidates;

        advertisementOffset +=
            checked.advertisementCandidates;
    }

    return Object.freeze({

        status: "GLOBAL_CANDIDATE_RANKS_CALCULATED",

        reason: null,

        failedPage: null,

        pagesScanned: pages.length,

        totalCandidates: combinedOffset,

        organicCandidates: organicOffset,

        advertisementCandidates:
            advertisementOffset,

        pages: Object.freeze(pageSummaries),

        results: Object.freeze(results),

        rankingVerified: false,

        destinationUrlsVerified: false,

        pageSequenceVerified: false,

        durationMs: duration()
    });
}

module.exports = {
    calculateGlobalRanks
};
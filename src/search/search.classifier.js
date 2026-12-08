"use strict";

const { performance } = require("node:perf_hooks");

const RANKED_TYPES = new Set([
    "ORGANIC",
    "ADVERTISEMENT"
]);

const EXCLUDED_TYPES = new Set([
    "SHOPPING",
    "MAP",
    "VIDEO_MODULE",
    "IMAGE_MODULE",
    "RELATED_SEARCH",
    "SPECIAL_MODULE"
]);

function classifyCandidates(candidates, options = {}) {

    const started = performance.now();

    if (!Array.isArray(candidates)) {
        throw new TypeError("Invalid candidate collection.");
    }

    const ranked = [];

    let excludedResults = 0;
    let invalidResults = 0;
    let unknownResults = 0;

    for (let index = 0; index < candidates.length; index++) {

        const candidate = candidates[index];

        if (
            !candidate ||
            typeof candidate !== "object" ||
            Array.isArray(candidate)
        ) {
            invalidResults++;
            continue;
        }

        if (EXCLUDED_TYPES.has(candidate.type)) {
            excludedResults++;
            continue;
        }

        if (!RANKED_TYPES.has(candidate.type)) {
            unknownResults++;
            continue;
        }

        const isAdvertisement =
            candidate.type === "ADVERTISEMENT";

        const conflictingMarkers =
            (
                candidate.organicMarker === true &&
                candidate.advertisementMarker === true
            ) ||
            (
                isAdvertisement &&
                candidate.organicMarker === true
            ) ||
            (
                !isAdvertisement &&
                candidate.advertisementMarker === true
            );

        if (
            conflictingMarkers ||
            candidate.nestedResult === true ||
            typeof candidate.title !== "string" ||
            !candidate.title.trim()
        ) {
            invalidResults++;
            continue;
        }

        ranked.push({
            ...candidate,
            candidateOrder: index + 1,
            isAdvertisement
        });
    }

    const firstOrganic = ranked.findIndex(
        item => item.type === "ORGANIC"
    );

    let lastOrganic = -1;

    for (let index = ranked.length - 1; index >= 0; index--) {
        if (ranked[index].type === "ORGANIC") {
            lastOrganic = index;
            break;
        }
    }

    let organicCount = 0;
    let advertisementCount = 0;

    const positions = {
        TOP: 0,
        MIDDLE: 0,
        BOTTOM: 0,
        UNKNOWN: 0
    };

    const results = ranked.map((item, index) => {

        let advertisementPosition = null;

        if (item.isAdvertisement) {

            advertisementCount++;

            if (firstOrganic !== -1) {

                if (index < firstOrganic) {
                    advertisementPosition = "TOP";
                } else if (index > lastOrganic) {
                    advertisementPosition = "BOTTOM";
                } else {
                    advertisementPosition = "MIDDLE";
                }
            }

            positions[
                advertisementPosition ?? "UNKNOWN"
            ]++;

        } else {
            organicCount++;
        }

        return Object.freeze({

            ...item,

            advertisementPosition,

            candidatePageRank: index + 1,

            candidateOrganicPageRank:
                item.isAdvertisement
                    ? null
                    : organicCount,

            candidateAdvertisementPageRank:
                item.isAdvertisement
                    ? advertisementCount
                    : null
        });
    });

    const recognized =
        options.structureRecognized === true &&
        invalidResults === 0 &&
        unknownResults === 0 &&
        (
            results.length > 0 ||
            options.emptyVerified === true
        );

    return Object.freeze({

        status: recognized
            ? "CLASSIFIED"
            : "PARSE_ERROR",

        totalCandidates: recognized
            ? results.length
            : null,

        organicCandidates: recognized
            ? organicCount
            : null,

        advertisementCandidates: recognized
            ? advertisementCount
            : null,

        advertisementPositions: recognized
            ? Object.freeze(positions)
            : null,

        results: Object.freeze(
            recognized ? results : []
        ),

        diagnostics: Object.freeze({
            inputCandidates: candidates.length,
            excludedResults,
            invalidResults,
            unknownResults
        }),

        rankingVerified: false,
        destinationUrlsVerified: false,

        durationMs: Math.round(
            performance.now() - started
        )
    });
}

function classifyGoogleInspection(inspection) {

    if (
        !inspection ||
        !Array.isArray(inspection.candidates)
    ) {
        throw new TypeError("Invalid Google inspection.");
    }

    const recognized =
        inspection.status === "STRUCTURE_RECOGNIZED" &&
        inspection.invalidCandidates === 0 &&
        inspection.candidateCount ===
            inspection.candidates.length;

    return classifyCandidates(
        inspection.candidates,
        {
            structureRecognized: recognized
        }
    );
}

module.exports = {
    classifyCandidates,
    classifyGoogleInspection
};
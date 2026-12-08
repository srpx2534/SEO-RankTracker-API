"use strict";

const { performance } = require("node:perf_hooks");

const {
    normalizeDomain
} = require("../utils/helpers");

const {
    safeUrl,
    googleUrl
} = require("./search.metadata");

const RESULT_TYPES = new Set([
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

function normalizeCandidate(candidate) {

    if (
        !candidate ||
        typeof candidate !== "object" ||
        Array.isArray(candidate)
    ) {
        throw new TypeError("Invalid result candidate.");
    }

    if (!RESULT_TYPES.has(candidate.type)) {
        throw new Error("Invalid result type.");
    }

    if (
        typeof candidate.title !== "string" ||
        !candidate.title.trim() ||
        candidate.title.length > 4096
    ) {
        throw new Error("Invalid result title.");
    }

    const siteUrl = safeUrl(candidate.siteUrl);

    if (!siteUrl) {
        throw new Error("Missing destination URL.");
    }

    const domain = normalizeDomain(
        new URL(siteUrl).hostname
    );

    if (
        candidate.domain != null &&
        normalizeDomain(candidate.domain) !== domain
    ) {
        throw new Error("Result domain mismatch.");
    }

    const isAdvertisement =
        candidate.type === "ADVERTISEMENT";

    const advertisementPosition =
        candidate.advertisementPosition ?? null;

    if (
        advertisementPosition !== null &&
        !["TOP", "MIDDLE", "BOTTOM"].includes(
            advertisementPosition
        )
    ) {
        throw new Error("Invalid advertisement position.");
    }

    if (
        !isAdvertisement &&
        advertisementPosition !== null
    ) {
        throw new Error("Organic result has advertisement position.");
    }

    return {
        title: candidate.title.trim(),
        domain,
        siteUrl,
        googleUrl: googleUrl(candidate.googleUrl),
        type: candidate.type,
        isAdvertisement,
        advertisementPosition
    };
}

function parseCandidates(candidates, options = {}) {

    const started = performance.now();

    if (!Array.isArray(candidates)) {
        throw new TypeError("Invalid candidate collection.");
    }

    const results = [];

    let organicCount = 0;
    let advertisementCount = 0;
    let excludedResults = 0;
    let invalidResults = 0;
    let unknownResults = 0;

    for (const candidate of candidates) {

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

        if (!RESULT_TYPES.has(candidate.type)) {
            unknownResults++;
            continue;
        }

        try {

            const normalized = normalizeCandidate(candidate);

            const isAdvertisement =
                normalized.isAdvertisement;

            if (isAdvertisement) {
                advertisementCount++;
            } else {
                organicCount++;
            }

            results.push(Object.freeze({
                ...normalized,

                pageRank: results.length + 1,

                organicPageRank: isAdvertisement
                    ? null
                    : organicCount,

                advertisementPageRank: isAdvertisement
                    ? advertisementCount
                    : null
            }));

        } catch {
            invalidResults++;
        }
    }

    const complete =
        options.structureVerified === true &&
        invalidResults === 0 &&
        unknownResults === 0 &&
        (
            results.length > 0 ||
            options.emptyVerified === true
        );

    return Object.freeze({

        status: complete
            ? "VERIFIED"
            : "PARSE_ERROR",

        totalResults: complete
            ? results.length
            : null,

        organicResults: complete
            ? organicCount
            : null,

        advertisementResults: complete
            ? advertisementCount
            : null,

        results: Object.freeze(
            complete ? results : []
        ),

        diagnostics: Object.freeze({
            candidateCount: candidates.length,
            validCandidates: results.length,
            validOrganicCandidates: organicCount,
            validAdvertisementCandidates: advertisementCount,
            excludedResults,
            invalidResults,
            unknownResults
        }),

        durationMs: Math.round(
            performance.now() - started
        )
    });
}

async function parseFixturePage(page) {

    if (
        !page ||
        typeof page.evaluate !== "function"
    ) {
        throw new TypeError("Valid browser page required.");
    }

    const snapshot = await page.evaluate(() => {

        const roots = document.querySelectorAll(
            "[data-serp-fixture]"
        );

        if (roots.length !== 1) {
            return {
                structureVerified: false,
                emptyVerified: false,
                candidates: []
            };
        }

        const root = roots[0];

        const candidates = Array.from(
            root.children
        ).map(element => {

            const link = element.querySelector(
                "[data-result-link]"
            );

            const title = element.querySelector(
                "[data-result-title]"
            );

            return {
                type: element.getAttribute(
                    "data-result-type"
                ),

                title: title?.textContent ?? null,

                siteUrl: link?.getAttribute(
                    "href"
                ) ?? null,

                googleUrl: element.getAttribute(
                    "data-google-url"
                ),

                domain: element.getAttribute(
                    "data-result-domain"
                ),

                advertisementPosition:
                    element.getAttribute(
                        "data-advertisement-position"
                    )
            };
        });

        return {
            structureVerified:
                root.getAttribute(
                    "data-structure-complete"
                ) === "true",

            emptyVerified:
                root.getAttribute(
                    "data-empty-verified"
                ) === "true",

            candidates
        };
    });

    return parseCandidates(
        snapshot.candidates,
        {
            structureVerified:
                snapshot.structureVerified,

            emptyVerified:
                snapshot.emptyVerified
        }
    );
}

module.exports = {
    normalizeCandidate,
    parseCandidates,
    parseFixturePage
};
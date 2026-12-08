"use strict";

const { performance } = require("node:perf_hooks");

const {
    inspectGoogleHtml
} = require("./search.google.parser");

const {
    classifyGoogleInspection
} = require("./search.classifier");

const {
    extractDisplayedAddresses,
    attachCandidateUrls,
    normalizeGoogleOrigin
} = require("./search.url");

async function parseGoogleHtml(page, html, options = {}) {

    if (!page || typeof page.evaluate !== "function") {
        throw new TypeError("Invalid browser page.");
    }

    if (typeof html !== "string" || !html.trim()) {
        throw new TypeError("Invalid HTML.");
    }

    const googleOrigin = normalizeGoogleOrigin(
        options.googleOrigin
    );

    const started = performance.now();

    const timing = {
        inspectionMs: null,
        classificationMs: null,
        addressExtractionMs: null,
        urlProcessingMs: null
    };

    function finish(status, stage, data = {}) {

        const success = status === "CANDIDATES_EXTRACTED";

        return Object.freeze({

            status,

            stage,

            totalCandidates: success
                ? data.totalCandidates
                : null,

            organicCandidates: success
                ? data.organicCandidates
                : null,

            advertisementCandidates: success
                ? data.advertisementCandidates
                : null,

            advertisementPositions: success
                ? data.advertisementPositions
                : null,

            displayedDomainsExtracted: success
                ? data.displayedDomainsExtracted
                : null,

            destinationUrlsExtracted: success
                ? data.destinationUrlsExtracted
                : null,

            unresolvedDestinationUrls: success
                ? data.unresolvedDestinationUrls
                : null,

            results: Object.freeze(
                success ? data.results : []
            ),

            rankingVerified: false,

            destinationUrlsVerified: false,

            timing: Object.freeze({
                ...timing,
                totalMs: Math.round(
                    performance.now() - started
                )
            })
        });
    }

    let stage = "INSPECTION";

    try {

        let stepStarted = performance.now();

        const inspection = await inspectGoogleHtml(
            page,
            html
        );

        timing.inspectionMs = Math.round(
            performance.now() - stepStarted
        );

        if (
            inspection.status !== "STRUCTURE_RECOGNIZED"
        ) {
            return finish("PARSE_ERROR", stage);
        }

        stage = "CLASSIFICATION";

        stepStarted = performance.now();

        const classification =
            classifyGoogleInspection(inspection);

        timing.classificationMs = Math.round(
            performance.now() - stepStarted
        );

        if (classification.status !== "CLASSIFIED") {
            return finish("PARSE_ERROR", stage);
        }

        stage = "ADDRESS_EXTRACTION";

        stepStarted = performance.now();

        const addresses = await extractDisplayedAddresses(
            page,
            html
        );

        timing.addressExtractionMs = Math.round(
            performance.now() - stepStarted
        );

        stage = "URL_PROCESSING";

        stepStarted = performance.now();

        const urls = attachCandidateUrls(
            classification,
            addresses,
            { googleOrigin }
        );

        timing.urlProcessingMs = Math.round(
            performance.now() - stepStarted
        );

        if (urls.status !== "URLS_EXTRACTED") {
            return finish("PARSE_ERROR", stage);
        }

        return finish(
            "CANDIDATES_EXTRACTED",
            "COMPLETE",
            {
                ...urls,

                organicCandidates:
                    classification.organicCandidates,

                advertisementCandidates:
                    classification.advertisementCandidates,

                advertisementPositions:
                    classification.advertisementPositions
            }
        );

    } catch {

        return finish(
            "PARSE_ERROR",
            stage
        );
    }
}

module.exports = {
    parseGoogleHtml
};
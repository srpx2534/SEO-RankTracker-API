"use strict";

const { performance } = require("node:perf_hooks");

const {
    createSearchRequest
} = require("./search.request");

const {
    parseGoogleHtml
} = require("./search.pipeline");

const {
    calculatePageRanks
} = require("./search.rank");

const {
    createPageEvidence,
    validatePageSequence
} = require("./search.page.validator");

const {
    createIntegratedSearchResult
} = require("./search.result.integration");

const {
    buildFailureResult,
    integratePageFailure
} = require("./search.failure.integration");

const SERVICE_LIMITS = Object.freeze({
    maxPages: 100,
    maxHtmlBytesPerPage: 8 * 1024 * 1024,
    maxTotalHtmlBytes: 64 * 1024 * 1024
});

function validatePageInputs(pages, maxPages) {

    if (!Array.isArray(pages)) {
        throw new TypeError("Invalid page collection.");
    }

    if (pages.length === 0) {
        return "EMPTY_PAGE_COLLECTION";
    }

    if (
        pages.length > maxPages ||
        pages.length > SERVICE_LIMITS.maxPages
    ) {
        return "PAGE_LIMIT_EXCEEDED";
    }

    let totalBytes = 0;

    for (let index = 0; index < pages.length; index++) {

        const input = pages[index];

        if (
            !input ||
            typeof input !== "object" ||
            Array.isArray(input)
        ) {
            return "INVALID_PAGE_INPUT";
        }

        if (input.page !== index + 1) {
            return "INVALID_PAGE_SEQUENCE";
        }

        if (typeof input.html !== "string") {
            return "INVALID_HTML";
        }

        const bytes = Buffer.byteLength(
            input.html,
            "utf8"
        );

        if (
            bytes >
            SERVICE_LIMITS.maxHtmlBytesPerPage
        ) {
            return "PAGE_HTML_LIMIT_EXCEEDED";
        }

        totalBytes += bytes;

        if (
            totalBytes >
            SERVICE_LIMITS.maxTotalHtmlBytes
        ) {
            return "TOTAL_HTML_LIMIT_EXCEEDED";
        }
    }

    return null;
}

function createSearchService(options = {}) {

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid service options.");
    }

    for (const key of Object.keys(options)) {
        if (key !== "parser") {
            throw new TypeError("Unknown service option.");
        }
    }

    const parser = options.parser ?? parseGoogleHtml;

    if (typeof parser !== "function") {
        throw new TypeError("Invalid parser.");
    }

    const parserInjected = options.parser !== undefined;

    async function processPages(
        requestInput,
        browserPage,
        pages
    ) {

        const started = performance.now();

        const request = createSearchRequest(
            requestInput
        );

        let processedPages = 0;

        const evidence = [];

        function duration() {
            return Number(
                (performance.now() - started)
                    .toFixed(3)
            );
        }

        function failure(
            code,
            reason,
            failedPage = null,
            existingFailure = null
        ) {

            const integrated = existingFailure ??
                buildFailureResult(
                    request,
                    { code },
                    {},
                    duration()
                );

            return Object.freeze({
                status: integrated.status,
                serviceStatus: "PROCESSING_FAILED",
                reason,
                failedPage,
                processedPages,
                result: integrated.result,
                failure: integrated,
                candidateResultsAvailable: false,
                rankingVerified: false,
                domainVerified: false,
                destinationUrlsVerified: false,
                scanComplete: false,
                liveNavigationPerformed: false,
                parserInjected,
                durationMs: duration()
            });
        }

        const inputError = validatePageInputs(
            pages,
            request.maxPages
        );

        if (inputError) {

            return failure(
                inputError === "EMPTY_PAGE_COLLECTION"
                    ? "INCOMPLETE"
                    : "PARSE_ERROR",
                inputError
            );
        }

        if (
            !browserPage ||
            typeof browserPage.evaluate !== "function"
        ) {
            return failure(
                "INTERNAL_ERROR",
                "INVALID_BROWSER_PAGE"
            );
        }

        // Snapshot the supported input fields.
        // No navigation is performed by this service.

        const inputs = pages.map(input => ({
            page: input.page,
            html: input.html,
            httpStatus: input.httpStatus,
            finalUrl: input.finalUrl,
            captchaDetected: input.captchaDetected,
            consentDetected: input.consentDetected,
            accessDeniedDetected: input.accessDeniedDetected,
            rateLimitDetected: input.rateLimitDetected,
            resultsStructureRecognized:
                input.resultsStructureRecognized,
            emptyResultsRecognized:
                input.emptyResultsRecognized
        }));

        for (const input of inputs) {

            try {

                const pageStatus = integratePageFailure(
                    request,
                    input,
                    {},
                    duration()
                );

                if (
                    pageStatus.status !==
                    "READY_FOR_PARSING"
                ) {

                    return failure(
                        pageStatus.status,
                        "PAGE_STATUS_REJECTED",
                        input.page,
                        pageStatus.failure
                    );
                }

                const origin = new URL(
                    input.finalUrl
                ).origin;

                const parsed = await parser(
                    browserPage,
                    input.html,
                    { googleOrigin: origin }
                );

                if (
                    !parsed ||
                    parsed.status !==
                        "CANDIDATES_EXTRACTED" ||
                    parsed.stage !== "COMPLETE"
                ) {

                    return failure(
                        "PARSE_ERROR",
                        "PARSING_FAILED",
                        input.page
                    );
                }

                const ranked = calculatePageRanks(
                    input.page,
                    parsed
                );

                if (
                    ranked.status !==
                    "CANDIDATE_RANKS_CALCULATED"
                ) {

                    return failure(
                        "PARSE_ERROR",
                        "PAGE_RANKING_FAILED",
                        input.page
                    );
                }

                evidence.push(
                    createPageEvidence(
                        ranked,
                        input.html
                    )
                );

                processedPages++;

            } catch (error) {

                const integrated = buildFailureResult(
                    request,
                    error,
                    {},
                    duration()
                );

                return failure(
                    integrated.status,
                    "PAGE_PROCESSING_EXCEPTION",
                    input.page,
                    integrated
                );
            }
        }

        try {

            const validation = validatePageSequence(
                evidence,
                {
                    expectedPages: inputs.length
                }
            );

            if (
                validation.status !==
                "PAGE_CONTENT_CHECKS_PASSED" ||
                !validation.ranking ||
                !Array.isArray(
                    validation.ranking.results
                )
            ) {

                return failure(
                    "PARSE_ERROR",
                    "PAGE_VALIDATION_FAILED",
                    validation.failedPage ?? null
                );
            }

            const result = createIntegratedSearchResult(
                request,
                validation.ranking.results,
                {
                    durationMs: Math.ceil(duration())
                }
            );

            if (result.status === "PARSE_ERROR") {

                return failure(
                    "PARSE_ERROR",
                    "RESULT_VALIDATION_FAILED"
                );
            }

            if (result.status !== "INCOMPLETE") {

                return failure(
                    "INTERNAL_ERROR",
                    "UNEXPECTED_RESULT_STATUS"
                );
            }

            return Object.freeze({
                status: "INCOMPLETE",
                serviceStatus: "CANDIDATES_PROCESSED",
                reason: "LIVE_RANKING_UNVERIFIED",
                failedPage: null,
                processedPages,
                result,
                failure: null,
                candidateResultsAvailable: true,
                rankingVerified: false,
                domainVerified: false,
                destinationUrlsVerified: false,
                scanComplete: false,
                liveNavigationPerformed: false,
                parserInjected,
                durationMs: duration()
            });

        } catch (error) {

            const integrated = buildFailureResult(
                request,
                error,
                {},
                duration()
            );

            return failure(
                integrated.status,
                "RESULT_PROCESSING_EXCEPTION",
                null,
                integrated
            );
        }
    }

    return Object.freeze({
        processPages
    });
}

module.exports = {
    SERVICE_LIMITS,
    validatePageInputs,
    createSearchService
};
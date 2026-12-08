"use strict";

const {
    normalizeDomain,
    matchesDomain
} = require("../utils/helpers");

const {
    SEARCH_STATUS
} = require("./search.constants");

const {
    createSearchRequest
} = require("./search.request");

const {
    safeUrl,
    googleUrl,
    createBrowserMetadata,
    createProfileMetadata,
    createConnectionMetadata,
    createDeviceMetadata,
    createSearchMetadata,
    createPageHistory,
    createTimingMetadata,
    createRetryMetadata
} = require("./search.metadata");

function validateInteger(value, minimum, maximum, name) {

    if (
        !Number.isSafeInteger(value) ||
        value < minimum ||
        value > maximum
    ) {
        throw new RangeError(`Invalid ${name}.`);
    }

    return value;
}

function validateMatch(
    match,
    request,
    pagesScanned,
    organicResultsScanned
) {

    if (
        !match ||
        typeof match !== "object" ||
        Array.isArray(match)
    ) {
        throw new Error("Search match is required.");
    }

    if (
        typeof match.title !== "string" ||
        match.title.trim().length === 0 ||
        match.title.length > 4096
    ) {
        throw new Error("Invalid result title.");
    }

    const siteUrl = safeUrl(match.siteUrl);

    if (siteUrl === null) {
        throw new Error("Result URL is required.");
    }

    const domain = normalizeDomain(match.domain);

    const urlDomain = normalizeDomain(
        new URL(siteUrl).hostname
    );

    if (domain !== urlDomain) {
        throw new Error("Result URL domain mismatch.");
    }

    if (!matchesDomain(domain, request.targetDomain, {
        includeSubdomains: request.includeSubdomains
    })) {
        throw new Error("Target domain mismatch.");
    }

    const page = validateInteger(
        match.page,
        1,
        pagesScanned,
        "result page"
    );

    const pageRank = validateInteger(
        match.pageRank,
        1,
        organicResultsScanned,
        "page rank"
    );

    const organicRank = validateInteger(
        match.organicRank,
        pageRank,
        organicResultsScanned,
        "organic rank"
    );

    if (page === 1 && organicRank !== pageRank) {
        throw new Error("First page rank mismatch.");
    }

    return Object.freeze({
        title: match.title.trim(),
        domain,
        siteUrl,
        googleUrl: googleUrl(match.googleUrl),
        page,
        pageRank,
        organicRank
    });
}

function validateHistory(
    history,
    pagesScanned,
    organicResultsScanned,
    match
) {

    if (history === null) {
        return;
    }

    const verified = history.filter(
        page => page.status === "VERIFIED"
    );

    if (verified.length !== pagesScanned) {
        throw new Error("Verified page count mismatch.");
    }

    let failureSeen = false;

    for (const page of history) {

        if (page.status !== "VERIFIED") {
            failureSeen = true;
        } else if (failureSeen) {
            throw new Error("Non-contiguous verified pages.");
        }
    }

    const total = verified.reduce(
        (sum, page) => sum + page.organicResults,
        0
    );

    if (total !== organicResultsScanned) {
        throw new Error("Organic result count mismatch.");
    }

    if (match !== null) {

        const page = verified.find(
            item => item.page === match.page
        );

        if (
            !page ||
            match.pageRank > page.organicResults
        ) {
            throw new Error("Invalid page rank.");
        }

        const previousResults = verified
            .filter(item => item.page < match.page)
            .reduce(
                (sum, item) => sum + item.organicResults,
                0
            );

        if (
            previousResults + match.pageRank !==
            match.organicRank
        ) {
            throw new Error("Organic rank mismatch.");
        }
    }
}

function createSearchResult(requestInput, input) {

    const request = createSearchRequest(requestInput);

    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        throw new TypeError("Invalid search result.");
    }

    const status = input.status;

    if (!Object.values(SEARCH_STATUS).includes(status)) {
        throw new Error("Invalid search status.");
    }

    const pagesScanned = validateInteger(
        input.pagesScanned ?? 0,
        0,
        request.maxPages,
        "scanned page count"
    );

    const organicResultsScanned = validateInteger(
        input.organicResultsScanned ?? 0,
        0,
        Number.MAX_SAFE_INTEGER,
        "scanned organic result count"
    );

    const durationMs = validateInteger(
        input.durationMs ?? 0,
        0,
        Number.MAX_SAFE_INTEGER,
        "search duration"
    );

    if (pagesScanned === 0 && organicResultsScanned !== 0) {
        throw new Error("Invalid scanned result count.");
    }

    let match = null;

    if (status === SEARCH_STATUS.FOUND) {

        if (
            pagesScanned === 0 ||
            organicResultsScanned === 0
        ) {
            throw new Error("Unverified search match.");
        }

        match = validateMatch(
            input.match,
            request,
            pagesScanned,
            organicResultsScanned
        );

    } else if (input.match != null) {

        throw new Error("Unexpected search match.");
    }

    if (
        status === SEARCH_STATUS.NOT_FOUND &&
        (
            input.scanComplete !== true ||
            pagesScanned === 0 ||
            (
                pagesScanned < request.maxPages &&
                input.endOfResultsVerified !== true
            )
        )
    ) {
        throw new Error(
            "Incomplete search cannot be NOT_FOUND."
        );
    }

    const successful = [
        SEARCH_STATUS.FOUND,
        SEARCH_STATUS.NOT_FOUND
    ].includes(status);

    if (
        !successful &&
        (
            input.scanComplete === true ||
            input.endOfResultsVerified === true
        )
    ) {
        throw new Error("Invalid failure completion state.");
    }

    const history = createPageHistory(
        input.history,
        request.maxPages
    );

    validateHistory(
        history,
        pagesScanned,
        organicResultsScanned,
        match
    );

    if (
        successful &&
        (
            history === null ||
            history.some(page => page.status !== "VERIFIED")
        )
    ) {
        throw new Error(
            "Successful result requires verified page history."
        );
    }

    return Object.freeze({
        status,
        ...request,
        pagesScanned,
        organicResultsScanned,
        scanComplete: input.scanComplete === true,
        endOfResultsVerified:
            input.endOfResultsVerified === true,
        match,

        browser: createBrowserMetadata(input.browser),

        profile: createProfileMetadata(input.profile),

        connection: createConnectionMetadata(
            input.connection
        ),

        device: createDeviceMetadata(input.device),

        search: createSearchMetadata(input.search),

        history,

        timing: createTimingMetadata(
            input.timing,
            durationMs
        ),

        retry: createRetryMetadata(input.retry),

        durationMs,

        checkedAt: new Date().toISOString()
    });
}

module.exports = {
    createSearchResult
};
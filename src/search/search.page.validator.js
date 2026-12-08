"use strict";

const { createHash } = require("node:crypto");

const { performance } = require("node:perf_hooks");

const {
    calculateGlobalRanks
} = require("./search.global.rank");

function sha256(value) {

    return createHash("sha256")
        .update(value)
        .digest("hex");
}

function normalizeText(value) {

    return value
        .normalize("NFC")
        .trim()
        .replace(/\s+/gu, " ")
        .toLowerCase();
}

function createPageFingerprint(page) {

    if (
        !page ||
        typeof page !== "object" ||
        !Array.isArray(page.results) ||
        page.results.length === 0
    ) {
        throw new TypeError("Invalid page results.");
    }

    const identities = page.results.map(item => {

        if (
            !item ||
            typeof item.title !== "string" ||
            !item.title.trim() ||
            typeof item.domain !== "string" ||
            !item.domain.trim() ||
            !["ORGANIC", "ADVERTISEMENT"].includes(item.type)
        ) {
            throw new TypeError("Invalid result identity.");
        }

        return {

            type: item.type,

            title: normalizeText(item.title),

            domain: normalizeText(item.domain),

            destination:
                typeof item.siteUrl === "string"
                    ? item.siteUrl.trim()
                    : null
        };
    });

    const organic = identities.filter(
        item => item.type === "ORGANIC"
    );

    const advertisements = identities.filter(
        item => item.type === "ADVERTISEMENT"
    );

    function identityWithoutDestination(item) {

        return {
            type: item.type,
            title: item.title,
            domain: item.domain
        };
    }

    return Object.freeze({

        contentHash: sha256(
            JSON.stringify(identities)
        ),

        semanticHash: sha256(
            JSON.stringify(
                identities.map(identityWithoutDestination)
            )
        ),

        organicHash: organic.length > 0
            ? sha256(
                JSON.stringify(
                    organic.map(identityWithoutDestination)
                )
            )
            : null,

        advertisementHash: advertisements.length > 0
            ? sha256(
                JSON.stringify(
                    advertisements.map(identityWithoutDestination)
                )
            )
            : null
    });
}

function createPageEvidence(page, html) {

    if (
        typeof html !== "string" ||
        !html.trim()
    ) {
        throw new TypeError("Invalid HTML evidence.");
    }

    return Object.freeze({

        page,

        htmlHash: sha256(html),

        fingerprint: createPageFingerprint(page)
    });
}

function validatePageSequence(entries, options = {}) {

    const started = performance.now();

    if (!Array.isArray(entries)) {
        throw new TypeError("Invalid page evidence collection.");
    }

    if (
        !options ||
        typeof options !== "object" ||
        Array.isArray(options)
    ) {
        throw new TypeError("Invalid validation options.");
    }

    const expectedPages = options.expectedPages;

    if (
        !Number.isSafeInteger(expectedPages) ||
        expectedPages < 1 ||
        expectedPages > 100
    ) {
        throw new RangeError("Invalid expected page count.");
    }

    function duration() {

        return Number(
            (performance.now() - started).toFixed(3)
        );
    }

    function failure(
        reason,
        failedPage = null,
        duplicateOfPage = null
    ) {

        return Object.freeze({

            status: "PAGE_VALIDATION_ERROR",

            reason,

            failedPage,

            duplicateOfPage,

            expectedPages,

            receivedPages: entries.length,

            validatedPages: null,

            contentChecksPassed: false,

            pageSequenceVerified: false,

            rankingVerified: false,

            ranking: null,

            durationMs: duration()
        });
    }

    if (entries.length !== expectedPages) {

        return failure(
            entries.length < expectedPages
                ? "MISSING_PAGES"
                : "UNEXPECTED_PAGE_COUNT"
        );
    }

    const pages = [];

    for (let index = 0; index < entries.length; index++) {

        const entry = entries[index];

        const expectedPage = index + 1;

        if (
            !entry ||
            typeof entry !== "object" ||
            !entry.page ||
            typeof entry.page !== "object"
        ) {
            return failure(
                "INVALID_PAGE_EVIDENCE",
                expectedPage
            );
        }

        if (entry.page.page !== expectedPage) {

            return failure(
                "PAGE_SEQUENCE_CONFLICT",
                expectedPage
            );
        }

        if (
            typeof entry.htmlHash !== "string" ||
            !/^[a-f0-9]{64}$/.test(entry.htmlHash)
        ) {
            return failure(
                "INVALID_HTML_HASH",
                expectedPage
            );
        }

        pages.push(entry.page);
    }

    const ranking = calculateGlobalRanks(pages);

    if (
        ranking.status !==
        "GLOBAL_CANDIDATE_RANKS_CALCULATED"
    ) {

        return failure(
            ranking.reason || "INVALID_PAGE_RANKING",
            ranking.failedPage
        );
    }

    const seenHtml = new Map();

    const seenContent = new Map();

    const seenSemantic = new Map();

    const seenOrganic = new Map();

    for (let index = 0; index < entries.length; index++) {

        const entry = entries[index];

        const pageNumber = index + 1;

        const fingerprint = createPageFingerprint(
            entry.page
        );

        if (
            !entry.fingerprint ||
            Object.keys(fingerprint).some(
                key =>
                    fingerprint[key] !== entry.fingerprint[key]
            )
        ) {

            return failure(
                "FINGERPRINT_CONFLICT",
                pageNumber
            );
        }

        const checks = [

            {
                map: seenHtml,
                hash: entry.htmlHash,
                reason: "DUPLICATE_HTML"
            },

            {
                map: seenContent,
                hash: fingerprint.contentHash,
                reason: "DUPLICATE_RESULT_CONTENT"
            },

            {
                map: seenSemantic,
                hash: fingerprint.semanticHash,
                reason: "DUPLICATE_SEMANTIC_CONTENT"
            },

            {
                map: seenOrganic,
                hash: fingerprint.organicHash,
                reason: "DUPLICATE_ORGANIC_CONTENT"
            }
        ];

        for (const check of checks) {

            if (check.hash === null) {
                continue;
            }

            if (check.map.has(check.hash)) {

                return failure(
                    check.reason,
                    pageNumber,
                    check.map.get(check.hash)
                );
            }

            check.map.set(
                check.hash,
                pageNumber
            );
        }
    }

    return Object.freeze({

        status: "PAGE_CONTENT_CHECKS_PASSED",

        reason: null,

        failedPage: null,

        duplicateOfPage: null,

        expectedPages,

        receivedPages: entries.length,

        validatedPages: pages.length,

        contentChecksPassed: true,

        pageSequenceVerified: false,

        rankingVerified: false,

        ranking,

        durationMs: duration()
    });
}

module.exports = {

    createPageFingerprint,

    createPageEvidence,

    validatePageSequence
};
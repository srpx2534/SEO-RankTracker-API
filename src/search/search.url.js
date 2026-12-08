"use strict";

const { performance } = require("node:perf_hooks");

const {
    normalizeDomain
} = require("../utils/helpers");

const {
    safeUrl,
    googleUrl
} = require("./search.metadata");

const GOOGLE_HOSTS = new Set([
    "google.com",
    "www.google.com",
    "google.com.tr",
    "www.google.com.tr"
]);

const GOOGLE_LINK_PATHS = new Set([
    "/goto",
    "/url",
    "/aclk"
]);

function normalizeDisplayedUrl(value) {

    if (
        typeof value !== "string" ||
        !value.trim()
    ) {
        throw new Error("Missing displayed URL.");
    }

    const displayedUrl = value.trim();

    if (!/^https?:\/\//i.test(displayedUrl)) {
        throw new Error("Invalid displayed URL protocol.");
    }

    const normalized = safeUrl(displayedUrl);

    if (!normalized) {
        throw new Error("Invalid displayed URL.");
    }

    const parsed = new URL(normalized);

    if (parsed.port) {
        throw new Error("Unexpected displayed URL port.");
    }

    const domain = normalizeDomain(parsed.hostname);

    return Object.freeze({
        displayedUrl,
        displayedHost: parsed.hostname,
        domain
    });
}

function normalizeGoogleOrigin(value) {

    const parsed = new URL(value);

    if (
        parsed.protocol !== "https:" ||
        !GOOGLE_HOSTS.has(parsed.hostname) ||
        parsed.username ||
        parsed.password ||
        parsed.port ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash
    ) {
        throw new Error("Invalid Google origin.");
    }

    return parsed.origin;
}

function extractCandidateUrls(candidate, options = {}) {

    if (
        !candidate ||
        typeof candidate !== "object" ||
        Array.isArray(candidate)
    ) {
        throw new TypeError("Invalid URL candidate.");
    }

    if (
        !["ORGANIC", "ADVERTISEMENT"].includes(
            candidate.type
        )
    ) {
        throw new Error("Unsupported result type.");
    }

    const displayed = normalizeDisplayedUrl(
        candidate.displayedUrl
    );

    if (
        typeof candidate.rawGoogleHref !== "string" ||
        !candidate.rawGoogleHref.trim()
    ) {
        throw new Error("Missing result link.");
    }

    const href = candidate.rawGoogleHref.trim();

    let resolved;

    if (href.startsWith("/") && !href.startsWith("//")) {

        const origin = normalizeGoogleOrigin(
            options.googleOrigin
        );

        resolved = new URL(href, origin);

    } else {

        if (!/^https?:\/\//i.test(href)) {
            throw new Error("Unsupported result link.");
        }

        resolved = new URL(href);
    }

    const normalized = safeUrl(resolved.href);

    if (!normalized) {
        throw new Error("Unsafe result link.");
    }

    let siteUrl = null;
    let googleLink = null;
    let destinationUrlSource = null;
    let destinationHostMatchesDisplay = null;

    if (GOOGLE_HOSTS.has(resolved.hostname)) {

        if (!GOOGLE_LINK_PATHS.has(resolved.pathname)) {
            throw new Error("Unknown Google result link.");
        }

        googleLink = googleUrl(normalized);

        // Opaque Google redirects remain unresolved.
        // No requests or advertisement clicks are made.

    } else {

        // Direct link explicitly present in the HTML.
        // This does not verify the final network destination.

        siteUrl = normalized;

        destinationUrlSource = "DIRECT_HTML_LINK";

        destinationHostMatchesDisplay =
            resolved.hostname.toLowerCase() ===
            displayed.displayedHost.toLowerCase();

        if (!destinationHostMatchesDisplay) {
            throw new Error("Destination host mismatch.");
        }
    }

    return Object.freeze({

        ...displayed,

        domainSource: "DISPLAYED_URL",

        domainVerified: false,

        siteUrl,

        googleUrl: googleLink,

        destinationUrlSource,

        destinationUrlExtracted: siteUrl !== null,

        destinationHostMatchesDisplay,

        destinationUrlVerified: false
    });
}

async function extractDisplayedAddresses(page, html) {

    if (
        !page ||
        typeof page.evaluate !== "function"
    ) {
        throw new TypeError("Invalid browser page.");
    }

    if (
        typeof html !== "string" ||
        !html.trim()
    ) {
        throw new TypeError("Invalid HTML.");
    }

    return page.evaluate(source => {

        const doc = new DOMParser().parseFromString(
            source,
            "text/html"
        );

        return Array.from(
            doc.querySelectorAll(".uIV6Ge")
        ).map((element, index) => {

            const links = element.querySelectorAll(
                "a.UBFage"
            );

            const headings = element.querySelectorAll(
                '[role="heading"].F0FGWb'
            );

            const addresses = links.length === 1
                ? links[0].querySelectorAll(".nC62wb")
                : [];

            return {

                candidateOrder: index + 1,

                title: headings.length === 1
                    ? headings[0].textContent.trim()
                    : null,

                rawGoogleHref: links.length === 1
                    ? links[0].getAttribute("href")
                    : null,

                displayedUrl: addresses.length === 1
                    ? addresses[0].textContent.trim()
                    : null,

                addressCount: addresses.length
            };
        });

    }, html);
}

function attachCandidateUrls(
    classification,
    addresses,
    options = {}
) {

    const started = performance.now();

    if (
        !classification ||
        !Array.isArray(classification.results) ||
        !Array.isArray(addresses)
    ) {
        throw new TypeError("Invalid URL extraction input.");
    }

    const results = [];
    let invalidResults = 0;

    const recognized =
        classification.status === "CLASSIFIED" &&
        classification.results.length === addresses.length &&
        classification.totalCandidates === addresses.length;

    if (recognized) {

        for (
            let index = 0;
            index < classification.results.length;
            index++
        ) {

            const candidate = classification.results[index];
            const address = addresses[index];

            try {

                if (
                    !address ||
                    address.addressCount !== 1 ||
                    address.candidateOrder !==
                        candidate.candidateOrder ||
                    address.title !== candidate.title ||
                    address.rawGoogleHref !==
                        candidate.rawGoogleHref
                ) {
                    throw new Error("Candidate identity mismatch.");
                }

                const urls = extractCandidateUrls({
                    ...candidate,
                    displayedUrl: address.displayedUrl
                }, options);

                results.push(Object.freeze({
                    ...candidate,
                    ...urls
                }));

            } catch {
                invalidResults++;
            }
        }
    }

    const complete =
        recognized &&
        invalidResults === 0 &&
        results.length === addresses.length;

    return Object.freeze({

        status: complete
            ? "URLS_EXTRACTED"
            : "PARSE_ERROR",

        totalCandidates: complete
            ? results.length
            : null,

        displayedDomainsExtracted: complete
            ? results.length
            : null,

        destinationUrlsExtracted: complete
            ? results.filter(
                item => item.destinationUrlExtracted
            ).length
            : null,

        unresolvedDestinationUrls: complete
            ? results.filter(
                item => !item.destinationUrlExtracted
            ).length
            : null,

        results: Object.freeze(
            complete ? results : []
        ),

        diagnostics: Object.freeze({
            invalidResults,
            classificationRecognized: recognized
        }),

        rankingVerified: false,

        destinationUrlsVerified: false,

        durationMs: Math.round(
            performance.now() - started
        )
    });
}

module.exports = {
    normalizeDisplayedUrl,
    normalizeGoogleOrigin,
    extractCandidateUrls,
    extractDisplayedAddresses,
    attachCandidateUrls
};
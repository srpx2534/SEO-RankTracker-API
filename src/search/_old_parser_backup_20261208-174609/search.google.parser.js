"use strict";

const { performance } = require("node:perf_hooks");

async function inspectGoogleHtml(page, html) {

    if (!page || typeof page.evaluate !== "function") {
        throw new TypeError("Invalid browser page.");
    }

    if (typeof html !== "string" || !html.trim()) {
        throw new TypeError("Invalid HTML.");
    }

    const started = performance.now();

    const snapshot = await page.evaluate(source => {

        // Detached document: no insertion into the live page.
        const document = new DOMParser().parseFromString(
            source,
            "text/html"
        );

        const elements = Array.from(
            document.querySelectorAll(".uIV6Ge")
        );

        const candidates = elements.map(element => {

            const links = element.querySelectorAll("a.UBFage");

            const headings = element.querySelectorAll(
                '[role="heading"].F0FGWb'
            );

            const text = element.textContent || "";

            const organicMarker =
                element.classList.contains("fqvXQb");

            const advertisementMarker =
                /cretli sponsorlu reklam/i.test(text);

            let type = "UNKNOWN";

            if (organicMarker && !advertisementMarker) {
                type = "ORGANIC";
            }

            if (!organicMarker && advertisementMarker) {
                type = "ADVERTISEMENT";
            }

            return {

                type,

                title: headings.length === 1
                    ? headings[0].textContent.trim()
                    : null,

                rawGoogleHref: links.length === 1
                    ? links[0].getAttribute("href")
                    : null,

                organicMarker,
                advertisementMarker,

                nestedResult:
                    element.querySelector(".uIV6Ge") !== null,

                headingCount: headings.length,
                linkCount: links.length
            };
        });

        return {
            documentTitle: document.title,
            candidates
        };

    }, html);

    const candidates = snapshot.candidates;

    const valid = candidates.filter(item =>
        item.type !== "UNKNOWN" &&
        item.title &&
        item.rawGoogleHref &&
        !item.nestedResult &&
        item.headingCount === 1 &&
        item.linkCount === 1
    );

    const organicCount = valid.filter(
        item => item.type === "ORGANIC"
    ).length;

    const advertisementCount = valid.filter(
        item => item.type === "ADVERTISEMENT"
    ).length;

    const structureRecognized =
        candidates.length > 0 &&
        candidates.length === valid.length;

    return {

        status: structureRecognized
            ? "STRUCTURE_RECOGNIZED"
            : "PARSE_ERROR",

        documentTitle: snapshot.documentTitle,

        candidateCount: candidates.length,

        organicCandidates: organicCount,

        advertisementCandidates: advertisementCount,

        invalidCandidates:
            candidates.length - valid.length,

        candidates,

        durationMs: Math.round(
            performance.now() - started
        ),

        rankingVerified: false,
        destinationUrlsVerified: false
    };
}

module.exports = {
    inspectGoogleHtml
};
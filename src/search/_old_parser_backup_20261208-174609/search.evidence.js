"use strict";

const { performance } = require("node:perf_hooks");

const {

    validateCandidateDomain,

    inspectHttpAddress

} = require("./search.domain.validator");

const EVIDENCE_STATUS = Object.freeze({

    DISPLAYED_DOMAIN_ONLY: "DISPLAYED_DOMAIN_ONLY",

    DIRECT_LINK_CONSISTENT: "DIRECT_LINK_CONSISTENT",

    DESTINATION_SOURCE_UNKNOWN: "DESTINATION_SOURCE_UNKNOWN",

    EVIDENCE_CONFLICT: "EVIDENCE_CONFLICT",

    INVALID_EVIDENCE: "INVALID_EVIDENCE"
});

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

function inspectGoogleEvidence(value) {

    if (value === null || value === undefined) {
        return null;
    }

    const address = inspectHttpAddress(value);

    const parsed = new URL(address.url);

    if (

        parsed.protocol !== "https:" ||

        !GOOGLE_HOSTS.has(parsed.hostname) ||

        !GOOGLE_LINK_PATHS.has(parsed.pathname) ||

        !parsed.search ||

        parsed.hash

    ) {

        throw new TypeError("Invalid Google link evidence.");
    }

    return Object.freeze({

        url: address.url,

        host: parsed.hostname,

        path: parsed.pathname,

        destinationResolved: false
    });
}

function evaluateCandidateEvidence(
    candidate,
    options = {}
) {

    const started = performance.now();

    const validation = validateCandidateDomain(
        candidate,
        options
    );

    let googleEvidence = null;

    let directEvidence = null;

    function result(status, reason) {

        return Object.freeze({

            status,

            reason,

            domain: validation.declaredDomain,

            displayedDomain: validation.displayedDomain,

            destinationDomain: validation.destinationDomain,

            displayedUrl: validation.displayedUrl,

            siteUrl: validation.destinationUrl,

            googleUrl: googleEvidence?.url ?? null,

            domainConsistency: validation.status,

            directLinkConsistent:
                status === EVIDENCE_STATUS.DIRECT_LINK_CONSISTENT,

            displayedDomainAvailable:
                validation.displayedDomain !== null,

            destinationUrlAvailable:
                validation.destinationUrl !== null,

            googleLinkAvailable:
                googleEvidence !== null,

            directLinkEvidenceAvailable:
                directEvidence !== null,

            domainVerified: false,

            destinationUrlVerified: false,

            rankingVerified: false,

            liveNavigationPerformed: false,

            durationMs: Number(
                (performance.now() - started).toFixed(3)
            )
        });
    }

    if (validation.status === "INVALID") {

        return result(

            EVIDENCE_STATUS.INVALID_EVIDENCE,

            validation.reason
        );
    }

    if (validation.status === "CONFLICT") {

        return result(

            EVIDENCE_STATUS.EVIDENCE_CONFLICT,

            validation.reason
        );
    }

    if (!["ORGANIC", "ADVERTISEMENT"].includes(candidate.type)) {

        return result(

            EVIDENCE_STATUS.INVALID_EVIDENCE,

            "INVALID_RESULT_TYPE"
        );
    }

    try {

        googleEvidence = inspectGoogleEvidence(
            candidate.googleUrl
        );

    } catch {

        return result(

            EVIDENCE_STATUS.INVALID_EVIDENCE,

            "INVALID_GOOGLE_LINK"
        );
    }

    const source = candidate.destinationUrlSource ?? null;

    if (

        source !== null &&

        source !== "DIRECT_HTML_LINK"

    ) {

        return result(

            EVIDENCE_STATUS.INVALID_EVIDENCE,

            "UNKNOWN_DESTINATION_SOURCE"
        );
    }

    if (validation.status === "UNRESOLVED") {

        if (source === "DIRECT_HTML_LINK") {

            return result(

                EVIDENCE_STATUS.EVIDENCE_CONFLICT,

                "DIRECT_LINK_WITHOUT_DESTINATION"
            );
        }

        return result(

            EVIDENCE_STATUS.DISPLAYED_DOMAIN_ONLY,

            "DESTINATION_UNRESOLVED"
        );
    }

    if (source !== "DIRECT_HTML_LINK") {

        return result(

            EVIDENCE_STATUS.DESTINATION_SOURCE_UNKNOWN,

            "DESTINATION_SOURCE_UNAVAILABLE"
        );
    }

    if (googleEvidence !== null) {

        return result(

            EVIDENCE_STATUS.EVIDENCE_CONFLICT,

            "CONFLICTING_LINK_SOURCES"
        );
    }

    if (

        candidate.rawGoogleHref === undefined ||

        candidate.rawGoogleHref === null

    ) {

        return result(

            EVIDENCE_STATUS.DESTINATION_SOURCE_UNKNOWN,

            "RAW_LINK_UNAVAILABLE"
        );
    }

    try {

        directEvidence = inspectHttpAddress(
            candidate.rawGoogleHref
        );

    } catch {

        return result(

            EVIDENCE_STATUS.INVALID_EVIDENCE,

            "INVALID_DIRECT_LINK"
        );
    }

    if (GOOGLE_HOSTS.has(directEvidence.domain)) {

        return result(

            EVIDENCE_STATUS.EVIDENCE_CONFLICT,

            "GOOGLE_LINK_IS_NOT_DIRECT_DESTINATION"
        );
    }

    if (directEvidence.url !== validation.destinationUrl) {

        return result(

            EVIDENCE_STATUS.EVIDENCE_CONFLICT,

            "DIRECT_LINK_DESTINATION_MISMATCH"
        );
    }

    return result(

        EVIDENCE_STATUS.DIRECT_LINK_CONSISTENT,

        null
    );
}

function evaluateCandidateEvidenceCollection(
    candidates,
    options = {}
) {

    const started = performance.now();

    if (!Array.isArray(candidates)) {

        throw new TypeError("Invalid evidence collection.");
    }

    // Validate options even when the collection is empty.

    validateCandidateDomain(null, options);

    const counts = {

        displayedDomainOnly: 0,

        directLinkConsistent: 0,

        destinationSourceUnknown: 0,

        conflicts: 0,

        invalid: 0
    };

    const results = candidates.map(

        (candidate, index) => {

            const evidence = evaluateCandidateEvidence(
                candidate,
                options
            );

            switch (evidence.status) {

                case EVIDENCE_STATUS.DISPLAYED_DOMAIN_ONLY:

                    counts.displayedDomainOnly++;
                    break;

                case EVIDENCE_STATUS.DIRECT_LINK_CONSISTENT:

                    counts.directLinkConsistent++;
                    break;

                case EVIDENCE_STATUS.DESTINATION_SOURCE_UNKNOWN:

                    counts.destinationSourceUnknown++;
                    break;

                case EVIDENCE_STATUS.EVIDENCE_CONFLICT:

                    counts.conflicts++;
                    break;

                case EVIDENCE_STATUS.INVALID_EVIDENCE:

                    counts.invalid++;
                    break;
            }

            return Object.freeze({

                candidateOrder: index + 1,

                ...evidence
            });
        }
    );

    const status =

        results.length === 0

            ? "EMPTY_COLLECTION"

            : counts.conflicts || counts.invalid

                ? "EVIDENCE_ERROR"

                : counts.displayedDomainOnly ||
                  counts.destinationSourceUnknown

                    ? "EVIDENCE_INCOMPLETE"

                    : "EVIDENCE_CONSISTENT";

    return Object.freeze({

        status,

        totalCandidates: results.length,

        ...counts,

        results: Object.freeze(results),

        domainVerified: false,

        destinationUrlsVerified: false,

        rankingVerified: false,

        scanComplete: false,

        liveNavigationPerformed: false,

        durationMs: Number(
            (performance.now() - started).toFixed(3)
        )
    });
}

module.exports = {

    EVIDENCE_STATUS,

    inspectGoogleEvidence,

    evaluateCandidateEvidence,

    evaluateCandidateEvidenceCollection
};
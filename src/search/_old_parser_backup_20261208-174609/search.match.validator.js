"use strict";

const { performance } = require("node:perf_hooks");

const { normalizeDomain } = require("../utils/helpers");

const {

    evaluateCandidateEvidence

} = require("./search.evidence");

const MATCH_STATUS = Object.freeze({

    CONSISTENT_MATCH: "CONSISTENT_MATCH",

    UNRESOLVED_MATCH: "UNRESOLVED_MATCH",

    UNCONFIRMED_MATCH: "UNCONFIRMED_MATCH",

    REJECTED_MATCH: "REJECTED_MATCH",

    NO_MATCH: "NO_MATCH"
});

function normalizeOptions(options = {}) {

    if (

        !options ||

        typeof options !== "object" ||

        Array.isArray(options)

    ) {

        throw new TypeError("Invalid match options.");
    }

    const allowed = new Set([

        "includeSubdomains",

        "wwwEquivalent"
    ]);

    for (const key of Object.keys(options)) {

        if (!allowed.has(key)) {

            throw new TypeError("Unknown match option.");
        }

        if (typeof options[key] !== "boolean") {

            throw new TypeError("Invalid match option.");
        }
    }

    return Object.freeze({

        includeSubdomains:
            options.includeSubdomains ?? false,

        wwwEquivalent:
            options.wwwEquivalent ?? true
    });
}

function canonicalDomain(domain, options) {

    const normalized = normalizeDomain(domain);

    if (

        typeof normalized !== "string" ||

        !normalized

    ) {

        throw new TypeError("Invalid domain.");
    }

    return options.wwwEquivalent

        ? normalized.replace(/^www\./, "")

        : normalized;
}

function domainMatches(domain, target, options) {

    const actual = canonicalDomain(domain, options);

    const expected = canonicalDomain(target, options);

    return actual === expected ||

        (

            options.includeSubdomains &&

            actual.endsWith(`.${expected}`)

        );
}

function positiveInteger(value) {

    return Number.isSafeInteger(value) && value > 0;
}

function inspectRanks(candidate) {

    if (

        !candidate ||

        typeof candidate !== "object" ||

        Array.isArray(candidate)

    ) {

        return "INVALID_CANDIDATE";
    }

    if (

        typeof candidate.title !== "string" ||

        !candidate.title.trim()

    ) {

        return "INVALID_TITLE";
    }

    if (

        !positiveInteger(candidate.page) ||

        candidate.page > 100 ||

        !positiveInteger(candidate.candidatePageRank) ||

        !positiveInteger(candidate.candidateGlobalRank)

    ) {

        return "INVALID_COMBINED_RANK";
    }

    if (

        candidate.candidateGlobalRank <
        candidate.candidatePageRank ||

        (

            candidate.page === 1 &&

            candidate.candidateGlobalRank !==
            candidate.candidatePageRank

        )

    ) {

        return "COMBINED_RANK_CONFLICT";
    }

    if (

        candidate.type !== "ORGANIC" &&

        candidate.type !== "ADVERTISEMENT"

    ) {

        return "INVALID_RESULT_TYPE";
    }

    const advertisement =

        candidate.type === "ADVERTISEMENT";

    if (candidate.isAdvertisement !== advertisement) {

        return "RESULT_TYPE_CONFLICT";
    }

    const local = advertisement

        ? candidate.candidateAdvertisementPageRank

        : candidate.candidateOrganicPageRank;

    const global = advertisement

        ? candidate.candidateAdvertisementRank

        : candidate.candidateOrganicRank;

    const otherLocal = advertisement

        ? candidate.candidateOrganicPageRank

        : candidate.candidateAdvertisementPageRank;

    const otherGlobal = advertisement

        ? candidate.candidateOrganicRank

        : candidate.candidateAdvertisementRank;

    if (

        otherLocal !== null ||

        otherGlobal !== null

    ) {

        return "RANK_TYPE_CONFLICT";
    }

    if (

        !positiveInteger(local) ||

        !positiveInteger(global) ||

        local > candidate.candidatePageRank ||

        global > candidate.candidateGlobalRank ||

        global < local ||

        (

            global - local >

            candidate.candidateGlobalRank -
            candidate.candidatePageRank

        ) ||

        (

            candidate.page === 1 && global !== local

        )

    ) {

        return "INVALID_TYPE_RANK";
    }

    const position = candidate.advertisementPosition;

    if (

        advertisement &&

        ![null, "TOP", "MIDDLE", "BOTTOM"].includes(position)

    ) {

        return "INVALID_ADVERTISEMENT_POSITION";
    }

    if (!advertisement && position !== null) {

        return "ORGANIC_ADVERTISEMENT_POSITION_CONFLICT";
    }

    return null;
}

function validateTargetMatch(
    candidate,
    targetDomain,
    options = {}
) {

    const started = performance.now();

    const settings = normalizeOptions(options);

    const target = normalizeDomain(targetDomain);

    canonicalDomain(target, settings);

    let evidence = null;

    let accepted = false;

    function result(status, reason) {

        const match = accepted

            ? Object.freeze({

                title: candidate.title.trim(),

                domain: evidence.domain,

                displayedUrl: evidence.displayedUrl,

                siteUrl: evidence.siteUrl,

                googleUrl: evidence.googleUrl,

                type: candidate.type,

                isAdvertisement: candidate.isAdvertisement,

                advertisementPosition:
                    candidate.advertisementPosition,

                page: candidate.page,

                candidatePageRank:
                    candidate.candidatePageRank,

                candidateGlobalRank:
                    candidate.candidateGlobalRank,

                candidateOrganicPageRank:
                    candidate.candidateOrganicPageRank,

                candidateOrganicRank:
                    candidate.candidateOrganicRank,

                candidateAdvertisementPageRank:
                    candidate.candidateAdvertisementPageRank,

                candidateAdvertisementRank:
                    candidate.candidateAdvertisementRank,

                evidenceStatus: evidence.status,

                domainVerified: false,

                destinationUrlVerified: false,

                rankingVerified: false

            })

            : null;

        return Object.freeze({

            status,

            reason,

            targetDomain: target,

            match,

            evidence,

            domainVerified: false,

            destinationUrlVerified: false,

            rankingVerified: false,

            liveNavigationPerformed: false,

            durationMs: Number(

                (performance.now() - started).toFixed(3)
            )
        });
    }

    const rankError = inspectRanks(candidate);

    if (rankError) {

        return result(

            MATCH_STATUS.REJECTED_MATCH,

            rankError
        );
    }

    evidence = evaluateCandidateEvidence(

        candidate,

        {

            wwwEquivalent: settings.wwwEquivalent
        }
    );

    if (

        evidence.status === "INVALID_EVIDENCE" ||

        evidence.status === "EVIDENCE_CONFLICT"

    ) {

        return result(

            MATCH_STATUS.REJECTED_MATCH,

            evidence.reason
        );
    }

    try {

        const domains = [

            evidence.domain,

            evidence.displayedDomain
        ];

        if (evidence.destinationDomain !== null) {

            domains.push(evidence.destinationDomain);
        }

        if (

            !domains.every(domain =>

                domainMatches(domain, target, settings)

            )

        ) {

            return result(

                MATCH_STATUS.NO_MATCH,

                "TARGET_DOMAIN_MISMATCH"
            );
        }

    } catch {

        return result(

            MATCH_STATUS.REJECTED_MATCH,

            "INVALID_MATCH_DOMAIN"
        );
    }

    switch (evidence.status) {

        case "DIRECT_LINK_CONSISTENT":

            accepted = true;

            return result(

                MATCH_STATUS.CONSISTENT_MATCH,

                null
            );

        case "DISPLAYED_DOMAIN_ONLY":

            accepted = true;

            return result(

                MATCH_STATUS.UNRESOLVED_MATCH,

                evidence.reason
            );

        case "DESTINATION_SOURCE_UNKNOWN":

            accepted = true;

            return result(

                MATCH_STATUS.UNCONFIRMED_MATCH,

                evidence.reason
            );

        default:

            return result(

                MATCH_STATUS.REJECTED_MATCH,

                "UNKNOWN_EVIDENCE_STATUS"
            );
    }
}

function validateTargetMatchCollection(
    candidates,
    targetDomain,
    options = {}
) {

    const started = performance.now();

    if (!Array.isArray(candidates)) {

        throw new TypeError("Invalid match collection.");
    }

    const settings = normalizeOptions(options);

    const target = normalizeDomain(targetDomain);

    canonicalDomain(target, settings);

    const counts = {

        consistentMatches: 0,

        unresolvedMatches: 0,

        unconfirmedMatches: 0,

        rejectedMatches: 0,

        nonMatches: 0
    };

    const matches = [];

    const diagnostics = [];

    const usedGlobalRanks = new Set();

    const usedLocalRanks = new Set();

    const usedTypeGlobalRanks = new Set();

    const usedTypeLocalRanks = new Set();

    let rankConflict = false;

    for (let index = 0; index < candidates.length; index++) {

        const candidate = candidates[index];

        const validation = validateTargetMatch(

            candidate,

            target,

            settings
        );

        switch (validation.status) {

            case MATCH_STATUS.CONSISTENT_MATCH:

                counts.consistentMatches++;
                break;

            case MATCH_STATUS.UNRESOLVED_MATCH:

                counts.unresolvedMatches++;
                break;

            case MATCH_STATUS.UNCONFIRMED_MATCH:

                counts.unconfirmedMatches++;
                break;

            case MATCH_STATUS.REJECTED_MATCH:

                counts.rejectedMatches++;
                break;

            case MATCH_STATUS.NO_MATCH:

                counts.nonMatches++;
                break;
        }

        diagnostics.push(Object.freeze({

            candidateOrder: index + 1,

            status: validation.status,

            reason: validation.reason
        }));

        if (inspectRanks(candidate) === null) {

            const global = candidate.candidateGlobalRank;

            const local =

                `${candidate.page}:${candidate.candidatePageRank}`;

            const isAd = candidate.type === "ADVERTISEMENT";

            const typeGlobal = `${candidate.type}:${
                isAd
                    ? candidate.candidateAdvertisementRank
                    : candidate.candidateOrganicRank
            }`;

            const typeLocal = `${candidate.page}:${candidate.type}:${
                isAd
                    ? candidate.candidateAdvertisementPageRank
                    : candidate.candidateOrganicPageRank
            }`;

            if (

                usedGlobalRanks.has(global) ||

                usedLocalRanks.has(local) ||

                usedTypeGlobalRanks.has(typeGlobal) ||

                usedTypeLocalRanks.has(typeLocal)

            ) {

                rankConflict = true;
            }

            usedGlobalRanks.add(global);

            usedLocalRanks.add(local);

            usedTypeGlobalRanks.add(typeGlobal);

            usedTypeLocalRanks.add(typeLocal);
        }

        if (validation.match !== null) {

            matches.push(validation.match);
        }
    }

    matches.sort(

        (a, b) =>

            a.candidateGlobalRank - b.candidateGlobalRank
    );

    for (let index = 1; index < matches.length; index++) {

        const previous = matches[index - 1];

        const current = matches[index];

        if (

            current.page < previous.page ||

            (

                current.page === previous.page &&

                current.candidatePageRank <=
                previous.candidatePageRank

            )

        ) {

            rankConflict = true;
        }
    }

    const failed =

        rankConflict || counts.rejectedMatches > 0;

    const published = failed ? [] : matches;

    const organic = published.filter(

        item => item.type === "ORGANIC"
    );

    const advertisements = published.filter(

        item => item.type === "ADVERTISEMENT"
    );

    function best(items, field) {

        return items.reduce(

            (selected, item) =>

                selected === null ||

                item[field] < selected[field]

                    ? item

                    : selected,

            null
        );
    }

    const status = failed

        ? "MATCH_VALIDATION_ERROR"

        : published.length === 0

            ? "NO_CANDIDATE_MATCH"

            : counts.unresolvedMatches ||
              counts.unconfirmedMatches

                ? "MATCH_EVIDENCE_INCOMPLETE"

                : "MATCH_EVIDENCE_CONSISTENT";

    return Object.freeze({

        status,

        reason: rankConflict

            ? "DUPLICATE_OR_CONFLICTING_RANK"

            : failed

                ? "REJECTED_CANDIDATE"

                : null,

        targetDomain: target,

        totalCandidates: candidates.length,

        ...counts,

        totalMatches: failed ? null : published.length,

        organicMatches: failed ? null : organic.length,

        advertisementMatches:

            failed ? null : advertisements.length,

        matches: Object.freeze(published),

        bestOrganicMatch: best(

            organic,

            "candidateOrganicRank"
        ),

        bestAdvertisementMatch: best(

            advertisements,

            "candidateAdvertisementRank"
        ),

        bestCombinedMatch: published[0] ?? null,

        diagnostics: Object.freeze(diagnostics),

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

    MATCH_STATUS,

    validateTargetMatch,

    validateTargetMatchCollection
};
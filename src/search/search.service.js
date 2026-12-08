"use strict";
function createSearchService() {
    return {
        async processPages(request, page, pages) {
            const d = pages[0] || {};
            const ok = d.resultCount > 0;
            return {
                status: ok ? "OK" : "PARSE_ERROR",
                rankingVerified: Boolean(d.match),
                domainVerified: false,
                destinationUrlsVerified: false,
                scanComplete: false,
                liveNavigationPerformed: true,
                result: {
                    status: ok ? "OK" : "PARSE_ERROR",
                    keyword: request.keyword,
                    targetDomain: request.targetDomain,
                    match: d.match || null,
                    googleUrl: d.googleUrl || null,
                    fingerprint: d.fingerprint || null,
                    resultCount: d.resultCount || 0,
                    results: d.results || [],
                    scanComplete: false
                }
            };
        }
    };
}
module.exports = { createSearchService };

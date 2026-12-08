"use strict";
function createSearchService() {
    return {
        async processPages(request, page, pages) {
            const pageData = pages[0] || {};
            const hasResults = pageData.resultCount > 0;
            return {
                status: hasResults ? "OK" : "PARSE_ERROR",
                rankingVerified: Boolean(pageData.match),
                domainVerified: false,
                destinationUrlsVerified: false,
                scanComplete: false,
                liveNavigationPerformed: true,
                result: {
                    status: hasResults ? "OK" : "PARSE_ERROR",
                    keyword: request.keyword,
                    targetDomain: request.targetDomain,
                    match: pageData.match || null,
                    googleUrl: pageData.googleUrl || null,
                    fingerprint: pageData.fingerprint || null,
                    resultCount: pageData.resultCount || 0,
                    results: pageData.results || [],
                    scanComplete: false
                }
            };
        }
    };
}
module.exports = { createSearchService };

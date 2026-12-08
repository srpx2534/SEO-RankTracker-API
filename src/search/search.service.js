"use strict";
function createSearchService() {
    return {
        async processPages(request, page, pages) {
            const pageData = pages[0] || {};
            return {
                status: pageData.resultCount > 0 ? "OK" : "PARSE_ERROR",
                rankingVerified: Boolean(pageData.match),
                domainVerified: false,
                destinationUrlsVerified: false,
                scanComplete: false,
                liveNavigationPerformed: true,
                result: {
                    status: pageData.resultCount > 0 ? "OK" : "PARSE_ERROR",
                    match: pageData.match || null,
                    keyword: request.keyword,
                    targetDomain: request.targetDomain,
                    scanComplete: false
                }
            };
        }
    };
}
module.exports = { createSearchService };

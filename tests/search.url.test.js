"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const { createBrowserLauncher } = require(
    "../src/browsers/browser.launcher"
);

const { inspectGoogleHtml } = require(
    "../src/search/search.google.parser"
);

const { classifyGoogleInspection } = require(
    "../src/search/search.classifier"
);

const {
    normalizeDisplayedUrl,
    normalizeGoogleOrigin,
    extractCandidateUrls,
    extractDisplayedAddresses,
    attachCandidateUrls
} = require("../src/search/search.url");

const tests = [];

function test(name, operation) {
    tests.push({ name, operation });
}

const options = {
    googleOrigin: "https://www.google.com"
};

const candidate = {
    type: "ORGANIC",
    title: "Example",
    candidateOrder: 1,
    rawGoogleHref: "/goto?url=opaque_fixture",
    displayedUrl: "https://www.example.com"
};

const extract = (changes = {}, config = options) =>
    extractCandidateUrls({
        ...candidate,
        ...changes
    }, config);

async function run() {

    let manager;
    let browser;
    let baselinePages;
    let html;
    let inspection;
    let classification;
    let addresses;
    let report;
    let blockedRequests = 0;

    const fixture = path.join(
        __dirname,
        "fixtures",
        "google",
        "google_search_response(1).html"
    );

    const expectedHosts = [
        "www.teknobeta.com.tr",
        "www.takabilisim.com",
        "www.marcadm.com",
        "www.istanbulwebtasarim.com.tr",
        "www.istanbulweb.com.tr",
        "www.ovarsa.com",
        "wetasome.com",
        "www.xdizayn.net",
        "www.alitarhan.com.tr",
        "www.webioo.com.tr",
        "yandex.com.tr",
        "www.realwebtasarim.com",
        "www.reklowebtasarim.com",
        "www.mediaclick.com.tr",
        "www.webnex.com.tr"
    ];

    test("Displayed URL preservation", () => {
        assert.equal(
            extract().displayedUrl,
            candidate.displayedUrl
        );
    });

    test("Displayed hostname extraction", () => {
        assert.equal(
            extract().displayedHost,
            "www.example.com"
        );
    });

    test("Displayed domain extraction", () => {
        assert.equal(
            extract({
                displayedUrl: "https://example.com"
            }).domain,
            "example.com"
        );
    });

    test("Subdomain preservation", () => {
        assert.equal(
            extract({
                displayedUrl: "https://shop.example.com"
            }).displayedHost,
            "shop.example.com"
        );
    });

    test("Displayed URL source", () => {
        assert.equal(
            extract().domainSource,
            "DISPLAYED_URL"
        );
    });

    test("Unverified displayed domain protection", () => {
        assert.equal(extract().domainVerified, false);
    });

    test("Relative Google URL extraction", () => {
        assert.equal(
            extract().googleUrl,
            "https://www.google.com/goto?url=opaque_fixture"
        );
    });

    test("Absolute Google URL extraction", () => {

        const url =
            "https://www.google.com/goto?url=fixture";

        assert.equal(
            extract({ rawGoogleHref: url }).googleUrl,
            url
        );
    });

    test("Google country origin support", () => {
        assert.equal(
            normalizeGoogleOrigin(
                "https://www.google.com.tr"
            ),
            "https://www.google.com.tr"
        );
    });

    test("Missing Google origin protection", () => {
        assert.throws(() => extract({}, {}));
    });

    test("Invalid Google origin protection", () => {
        assert.throws(() => extract({}, {
            googleOrigin: "https://fakegoogle.com"
        }));
    });

    test("Google origin path protection", () => {
        assert.throws(() => normalizeGoogleOrigin(
            "https://www.google.com/search"
        ));
    });

    test("Opaque destination protection", () => {
        const result = extract();

        assert.equal(result.siteUrl, null);
        assert.equal(result.destinationUrlExtracted, false);
        assert.equal(result.destinationUrlVerified, false);
    });

    test("Advertisement opaque URL support", () => {
        const result = extract({
            type: "ADVERTISEMENT"
        });

        assert.equal(result.siteUrl, null);
        assert.ok(result.googleUrl);
    });

    test("Direct destination extraction", () => {

        const result = extract({
            rawGoogleHref: "https://www.example.com/service"
        });

        assert.equal(
            result.siteUrl,
            "https://www.example.com/service"
        );

        assert.equal(result.googleUrl, null);
        assert.equal(result.destinationUrlExtracted, true);
        assert.equal(result.destinationUrlVerified, false);
    });

    test("Direct destination source", () => {
        assert.equal(
            extract({
                rawGoogleHref: "https://www.example.com/"
            }).destinationUrlSource,
            "DIRECT_HTML_LINK"
        );
    });

    test("Direct destination mismatch protection", () => {
        assert.throws(() => extract({
            rawGoogleHref: "https://other.example.com/"
        }));
    });

    test("Deceptive hostname protection", () => {
        assert.throws(() => extract({
            rawGoogleHref:
                "https://www.example.com.other.com/"
        }));
    });

    test("Unsafe destination protocol protection", () => {

        for (const rawGoogleHref of [
            "javascript:alert(1)",
            "data:text/html,test",
            "ftp://example.com/"
        ]) {
            assert.throws(() => extract({
                rawGoogleHref
            }));
        }
    });

    test("Protocol relative URL protection", () => {
        assert.throws(() => extract({
            rawGoogleHref: "//example.com/"
        }));
    });

    test("Credential URL protection", () => {
        assert.throws(() => extract({
            rawGoogleHref:
                "https://user:pass@www.example.com/"
        }));
    });

    test("Missing displayed URL protection", () => {
        assert.throws(() => extract({
            displayedUrl: null
        }));
    });

    test("Invalid displayed URL protection", () => {
        assert.throws(() => normalizeDisplayedUrl(
            "javascript:alert(1)"
        ));
    });

    test("Missing result link protection", () => {
        assert.throws(() => extract({
            rawGoogleHref: null
        }));
    });

    test("Unknown Google link protection", () => {
        assert.throws(() => extract({
            rawGoogleHref: "/unknown?url=fixture"
        }));
    });

    test("Unknown candidate type protection", () => {
        assert.throws(() => extract({
            type: "UNKNOWN"
        }));
    });

    test("Immutable URL result", () => {
        assert.ok(Object.isFrozen(extract()));
    });

    test("Invalid candidate protection", () => {
        assert.throws(() => extractCandidateUrls(null));
    });

    test("Original Google HTML integrity", () => {

        const bytes = fs.readFileSync(fixture);

        assert.equal(
            createHash("sha256")
                .update(bytes)
                .digest("hex"),

            "a57d66a1390f0da5f7be5a9c346f6e4ec26c8233d3049a8957d13bdc0efa01ff"
        );

        html = bytes.toString("utf8");
    });

    test("Available system memory", () => {
        assert.ok(os.freemem() >= 512 * 1024 ** 2);
    });

    test("Real browser startup", async () => {

        const launcher = createBrowserLauncher();

        manager = new BrowserManager({
            maxBrowsers: 1,

            launcher: async context => {
                browser = await launcher(context);
                return browser;
            }
        });

        const worker = await manager.startBrowser();

        assert.equal(worker.state, "READY");

        baselinePages = (await browser.pages()).length;
    });

    test("Original HTML URL extraction", async () => {

        await manager.executeTask(async page => {

            await page.setRequestInterception(true);

            page.on("request", request => {
                blockedRequests++;
                request.abort().catch(() => {});
            });

            inspection = await inspectGoogleHtml(
                page,
                html
            );

            addresses = await extractDisplayedAddresses(
                page,
                html
            );
        });

        assert.equal(addresses.length, 15);
        assert.equal(
            inspection.status,
            "STRUCTURE_RECOGNIZED"
        );
    });

    test("Unique displayed address per result", () => {
        assert.ok(addresses.every(item =>
            item.addressCount === 1 &&
            item.displayedUrl
        ));
    });

    test("Original HTML classification", () => {

        classification = classifyGoogleInspection(
            inspection
        );

        assert.equal(
            classification.status,
            "CLASSIFIED"
        );
    });

    test("URL and classification integration", () => {

        report = attachCandidateUrls(
            classification,
            addresses,
            options
        );

        assert.equal(report.status, "URLS_EXTRACTED");
        assert.equal(report.totalCandidates, 15);
    });

    test("All original displayed hostnames", () => {

        assert.deepEqual(
            report.results.map(
                item => item.displayedHost
            ),
            expectedHosts
        );
    });

    test("All original displayed domains", () => {

        assert.equal(
            report.displayedDomainsExtracted,
            15
        );

        assert.ok(
            report.results.every(item => item.domain)
        );
    });

    test("All original Google URLs", () => {

        assert.ok(report.results.every(item =>
            item.googleUrl.startsWith(
                "https://www.google.com/goto?"
            )
        ));
    });

    test("All opaque destinations remain unresolved", () => {

        assert.equal(
            report.destinationUrlsExtracted,
            0
        );

        assert.equal(
            report.unresolvedDestinationUrls,
            15
        );

        assert.ok(report.results.every(item =>
            item.siteUrl === null &&
            item.destinationUrlVerified === false
        ));
    });

    test("Original candidate ordering preservation", () => {

        assert.deepEqual(
            report.results.map(
                item => item.candidatePageRank
            ),
            Array.from({ length: 15 }, (_, i) => i + 1)
        );
    });

    test("Organic and advertisement type preservation", () => {

        assert.equal(
            report.results.filter(
                item => item.type === "ORGANIC"
            ).length,
            10
        );

        assert.equal(
            report.results.filter(
                item => item.type === "ADVERTISEMENT"
            ).length,
            5
        );
    });

    test("Advertisement position preservation", () => {

        assert.deepEqual(
            report.results
                .filter(item => item.isAdvertisement)
                .map(item => item.advertisementPosition),

            ["TOP", "TOP", "TOP", "BOTTOM", "BOTTOM"]
        );
    });

    test("Candidate identity mismatch protection", () => {

        const modified = addresses.map(item => ({
            ...item
        }));

        modified[0].title = "Incorrect title";

        const result = attachCandidateUrls(
            classification,
            modified,
            options
        );

        assert.equal(result.status, "PARSE_ERROR");
        assert.equal(result.results.length, 0);
    });

    test("Candidate link mismatch protection", () => {

        const modified = addresses.map(item => ({
            ...item
        }));

        modified[0].rawGoogleHref = "/goto?url=other";

        const result = attachCandidateUrls(
            classification,
            modified,
            options
        );

        assert.equal(result.status, "PARSE_ERROR");
        assert.equal(result.results.length, 0);
    });

    test("Candidate count mismatch protection", () => {

        const result = attachCandidateUrls(
            classification,
            addresses.slice(1),
            options
        );

        assert.equal(result.status, "PARSE_ERROR");
    });

    test("Missing displayed address protection", () => {

        const modified = addresses.map(item => ({
            ...item
        }));

        modified[0].displayedUrl = null;

        const result = attachCandidateUrls(
            classification,
            modified,
            options
        );

        assert.equal(result.status, "PARSE_ERROR");
        assert.equal(result.results.length, 0);
    });

    test("Multiple displayed address protection", () => {

        const modified = addresses.map(item => ({
            ...item
        }));

        modified[0].addressCount = 2;

        assert.equal(
            attachCandidateUrls(
                classification,
                modified,
                options
            ).status,
            "PARSE_ERROR"
        );
    });

    test("Unverified ranking protection", () => {
        assert.equal(report.rankingVerified, false);
        assert.equal(report.destinationUrlsVerified, false);
    });

    test("Automatic task page cleanup", async () => {
        assert.equal(
            (await browser.pages()).length,
            baselinePages
        );
    });

    test("Graceful browser shutdown", async () => {

        const shutdown = await manager.shutdown();

        assert.equal(shutdown.success, true);

        assert.equal(
            manager.getStatus().pool.totalBrowsers,
            0
        );
    });

    let passed = 0;

    try {

        console.log("\n=== SEARCH URL TESTS ===");

        for (const item of tests) {

            await item.operation();

            passed++;

            console.log(`[OK] ${item.name}`);
        }

        console.log("\n=== EXTRACTED GOOGLE DOMAINS ===");

        console.table(
            report.results.map(item => ({
                combined: item.candidatePageRank,
                organic: item.candidateOrganicPageRank,
                advertisement:
                    item.candidateAdvertisementPageRank,
                type: item.type,
                domain: item.domain,
                displayedHost: item.displayedHost,
                destinationExtracted:
                    item.destinationUrlExtracted
            }))
        );

        console.log("\n=== URL RESULT SAMPLE ===");

        console.log(JSON.stringify({

            title: report.results[0].title,
            domain: report.results[0].domain,
            displayedUrl: report.results[0].displayedUrl,
            siteUrl: report.results[0].siteUrl,
            googleUrlPresent:
                Boolean(report.results[0].googleUrl),
            type: report.results[0].type,
            domainVerified:
                report.results[0].domainVerified,
            destinationUrlVerified:
                report.results[0].destinationUrlVerified

        }, null, 4));

        console.log("\n=== SEARCH URL REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total: tests.length,
                passed,
                failed: tests.length - passed
            },

            totalCandidates: report.totalCandidates,

            displayedDomainsExtracted:
                report.displayedDomainsExtracted,

            destinationUrlsExtracted:
                report.destinationUrlsExtracted,

            unresolvedDestinationUrls:
                report.unresolvedDestinationUrls,

            googleUrlsExtracted:
                report.results.filter(
                    item => item.googleUrl
                ).length,

            organicCandidates:
                classification.organicCandidates,

            advertisementCandidates:
                classification.advertisementCandidates,

            diagnostics: report.diagnostics,

            durationMs: report.durationMs,

            originalGoogleHtml: true,

            rankingVerified: false,

            destinationUrlsVerified: false,

            advertisementClicks: 0,

            blockedPageRequests: blockedRequests,

            liveGoogleNavigation: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers

        }, null, 4));

        console.log(
            `\nSEARCH URL TEST: ${passed}/${tests.length} SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== SEARCH URL ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
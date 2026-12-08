"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");

const BrowserManager = require(
    "../src/browsers/browser.manager"
);

const {
    createBrowserLauncher
} = require("../src/browsers/browser.launcher");

const {
    parseCandidates,
    parseFixturePage
} = require("../src/search/search.parser");

let passed = 0;

async function test(name, operation) {
    await operation();
    passed++;
    console.log(`[OK] ${name}`);
}

const organic = {
    type: "ORGANIC",
    title: "Organic Website",
    siteUrl: "https://example.com/",
    googleUrl: null
};

const advertisement = {
    type: "ADVERTISEMENT",
    title: "Advertisement Website",
    siteUrl: "https://advertiser.example.com/",
    googleUrl: null,
    advertisementPosition: "TOP"
};

const parse = (items, options = {}) =>
    parseCandidates(items, {
        structureVerified: true,
        ...options
    });

function assertParseError(result) {
    assert.equal(result.status, "PARSE_ERROR");
    assert.equal(result.totalResults, null);
    assert.equal(result.organicResults, null);
    assert.equal(result.advertisementResults, null);
    assert.equal(result.results.length, 0);
}

async function run() {

    console.log("\n=== PARSER UNIT TESTS ===");

    await test("Single organic result", () => {
        const result = parse([organic]);
        assert.equal(result.status, "VERIFIED");
        assert.equal(result.organicResults, 1);
        assert.equal(result.advertisementResults, 0);
        assert.equal(result.totalResults, 1);
    });

    await test("Single advertisement result", () => {
        const result = parse([advertisement]);
        assert.equal(result.status, "VERIFIED");
        assert.equal(result.organicResults, 0);
        assert.equal(result.advertisementResults, 1);
        assert.equal(result.totalResults, 1);
    });

    const mixed = parse([
        advertisement,
        advertisement,
        organic,
        organic,
        {
            ...advertisement,
            advertisementPosition: "MIDDLE"
        },
        organic,
        {
            ...advertisement,
            advertisementPosition: "BOTTOM"
        }
    ]);

    await test("Mixed result totals", () => {
        assert.equal(mixed.totalResults, 7);
        assert.equal(mixed.organicResults, 3);
        assert.equal(mixed.advertisementResults, 4);
    });

    await test("Combined result ordering", () => {
        assert.deepEqual(
            mixed.results.map(item => item.pageRank),
            [1, 2, 3, 4, 5, 6, 7]
        );
    });

    await test("Independent organic ordering", () => {
        assert.deepEqual(
            mixed.results.map(item => item.organicPageRank),
            [null, null, 1, 2, null, 3, null]
        );
    });

    await test("Independent advertisement ordering", () => {
        assert.deepEqual(
            mixed.results.map(item => item.advertisementPageRank),
            [1, 2, null, null, 3, null, 4]
        );
    });

    await test("Advertisement classification", () => {
        assert.equal(mixed.results[0].type, "ADVERTISEMENT");
        assert.equal(mixed.results[0].isAdvertisement, true);
    });

    await test("Organic classification", () => {
        assert.equal(mixed.results[2].type, "ORGANIC");
        assert.equal(mixed.results[2].isAdvertisement, false);
    });

    await test("Advertisement position preservation", () => {
        assert.deepEqual(
            mixed.results
                .filter(item => item.isAdvertisement)
                .map(item => item.advertisementPosition),
            ["TOP", "TOP", "MIDDLE", "BOTTOM"]
        );
    });

    await test("Unknown advertisement position support", () => {
        const result = parse([{
            ...advertisement,
            advertisementPosition: null
        }]);

        assert.equal(result.status, "VERIFIED");
        assert.equal(
            result.results[0].advertisementPosition,
            null
        );
    });

    await test("Invalid advertisement position protection", () => {
        assertParseError(parse([{
            ...advertisement,
            advertisementPosition: "INVALID"
        }]));
    });

    await test("Organic advertisement position protection", () => {
        assertParseError(parse([{
            ...organic,
            advertisementPosition: "TOP"
        }]));
    });

    await test("Special module exclusion", () => {

        const types = [
            "SHOPPING",
            "MAP",
            "VIDEO_MODULE",
            "IMAGE_MODULE",
            "RELATED_SEARCH",
            "SPECIAL_MODULE"
        ];

        const result = parse([
            advertisement,
            ...types.map(type => ({ type })),
            organic
        ]);

        assert.equal(result.totalResults, 2);
        assert.equal(result.diagnostics.excludedResults, 6);
        assert.equal(result.results[1].pageRank, 2);
    });

    await test("Domain extraction", () => {
        assert.equal(
            parse([organic]).results[0].domain,
            "example.com"
        );
    });

    await test("Domain mismatch protection", () => {
        assertParseError(parse([{
            ...organic,
            domain: "other.com"
        }]));
    });

    await test("Organic Google URL preservation", () => {

        const url =
            "https://www.google.com/url?q=https%3A%2F%2Fexample.com%2F";

        const result = parse([{
            ...organic,
            googleUrl: url
        }]);

        assert.equal(result.results[0].googleUrl, url);
    });

    await test("Advertisement Google URL preservation", () => {

        const url =
            "https://www.google.com/aclk?test=fixture";

        const result = parse([{
            ...advertisement,
            googleUrl: url
        }]);

        assert.equal(result.status, "VERIFIED");
        assert.equal(result.results[0].googleUrl, url);
    });

    await test("Missing Google URL support", () => {
        assert.equal(
            parse([advertisement]).results[0].googleUrl,
            null
        );
    });

    await test("Invalid Google URL protection", () => {
        assertParseError(parse([{
            ...organic,
            googleUrl: "https://fakegoogle.com/url"
        }]));
    });

    await test("Unsafe destination protection", () => {

        for (const siteUrl of [
            "javascript:alert(1)",
            "ftp://example.com/",
            "https://user:pass@example.com/"
        ]) {
            assertParseError(parse([{
                ...organic,
                siteUrl
            }]));
        }
    });

    await test("Missing title protection", () => {
        assertParseError(parse([{
            ...organic,
            title: ""
        }]));
    });

    await test("Unicode title preservation", () => {

        const title = "\u0130stanbul Web Tasar\u0131m";

        assert.equal(
            parse([{ ...organic, title }]).results[0].title,
            title
        );
    });

    await test("Unknown result classification protection", () => {
        assertParseError(parse([
            organic,
            { type: "UNKNOWN" }
        ]));
    });

    await test("Invalid candidate protection", () => {
        assertParseError(parse([organic, null]));
    });

    await test("Malformed organic ranking suppression", () => {
        assertParseError(parse([
            advertisement,
            { ...organic, siteUrl: null },
            organic
        ]));
    });

    await test("Malformed advertisement ranking suppression", () => {
        assertParseError(parse([
            organic,
            { ...advertisement, siteUrl: null },
            organic
        ]));
    });

    await test("Unverified structure protection", () => {
        assertParseError(parse([organic], {
            structureVerified: false
        }));
    });

    await test("Unverified empty page protection", () => {
        assertParseError(parse([]));
    });

    await test("Verified empty page support", () => {
        const result = parse([], {
            emptyVerified: true
        });

        assert.equal(result.status, "VERIFIED");
        assert.equal(result.totalResults, 0);
        assert.equal(result.organicResults, 0);
        assert.equal(result.advertisementResults, 0);
    });

    await test("Repeated domain preservation", () => {

        const result = parse([
            organic,
            {
                ...organic,
                siteUrl: "https://example.com/second"
            }
        ]);

        assert.equal(result.organicResults, 2);
    });

    await test("Repeated URL preservation", () => {
        assert.equal(
            parse([organic, organic]).totalResults,
            2
        );
    });

    await test("Same domain organic and advertisement", () => {

        const result = parse([
            {
                ...advertisement,
                siteUrl: organic.siteUrl
            },
            organic
        ]);

        assert.equal(result.totalResults, 2);
        assert.equal(result.organicResults, 1);
        assert.equal(result.advertisementResults, 1);

        assert.equal(
            result.results[0].domain,
            result.results[1].domain
        );

        assert.equal(result.results[0].pageRank, 1);
        assert.equal(result.results[1].pageRank, 2);
    });

    await test("Immutable parser result", () => {

        for (const item of [
            mixed,
            mixed.results,
            mixed.results[0],
            mixed.diagnostics
        ]) {
            assert.ok(Object.isFrozen(item));
        }
    });

    await test("Parser duration measurement", () => {
        assert.ok(mixed.durationMs >= 0);
    });

    await test("Invalid candidate collection protection", () => {
        assert.throws(() => parseCandidates(null));
        assert.throws(() => parseCandidates({}));
    });

    await test("Invalid browser page protection", async () => {
        await assert.rejects(parseFixturePage(null));
    });

    console.log("\n=== REAL BROWSER FIXTURE TESTS ===");

    let manager = null;
    let browser = null;
    let baselinePages = null;
    let sampleResult = null;

    try {

        await test("Available system memory", () => {
            assert.ok(os.freemem() >= 512 * 1024 ** 2);
        });

        const launcher = createBrowserLauncher();

        manager = new BrowserManager({
            maxBrowsers: 1,

            launcher: async context => {
                browser = await launcher(context);
                return browser;
            }
        });

        await test("Real browser startup", async () => {
            const worker = await manager.startBrowser();
            assert.equal(worker.state, "READY");
        });

        baselinePages = (await browser.pages()).length;

        const fixture = `
            <main data-serp-fixture
                  data-structure-complete="true">

                <article data-result-type="ADVERTISEMENT"
                         data-advertisement-position="TOP">

                    <a data-result-link
                       href="https://example.com/">
                        <h3 data-result-title>Top Advertisement</h3>
                    </a>
                </article>

                <article data-result-type="ORGANIC">

                    <a data-result-link
                       href="https://example.com/">
                        <h3 data-result-title>First Organic Result</h3>
                    </a>
                </article>

                <section data-result-type="MAP">
                    Local results
                </section>

                <article data-result-type="ORGANIC">

                    <a data-result-link
                       href="https://second.example.com/">
                        <h3 data-result-title>Second Organic Result</h3>
                    </a>
                </article>

                <article data-result-type="ADVERTISEMENT"
                         data-advertisement-position="MIDDLE">

                    <a data-result-link
                       href="https://middle.example.com/">
                        <h3 data-result-title>Middle Advertisement</h3>
                    </a>
                </article>

                <article data-result-type="ORGANIC">

                    <a data-result-link
                       href="https://third.example.com/">
                        <h3 data-result-title>Third Organic Result</h3>
                    </a>
                </article>

                <article data-result-type="ADVERTISEMENT"
                         data-advertisement-position="BOTTOM">

                    <a data-result-link
                       href="https://bottom.example.com/">
                        <h3 data-result-title>Bottom Advertisement</h3>
                    </a>
                </article>

            </main>
        `;

        const parseHtml = html =>
            manager.executeTask(async page => {
                await page.setContent(html);
                return parseFixturePage(page);
            });

        await test("Real HTML mixed result extraction", async () => {

            sampleResult = await parseHtml(fixture);

            assert.equal(sampleResult.status, "VERIFIED");
            assert.equal(sampleResult.totalResults, 6);
            assert.equal(sampleResult.organicResults, 3);
            assert.equal(sampleResult.advertisementResults, 3);
        });

        await test("Real HTML combined ranking", () => {

            assert.deepEqual(
                sampleResult.results.map(item => item.pageRank),
                [1, 2, 3, 4, 5, 6]
            );
        });

        await test("Real HTML organic ranking", () => {

            assert.deepEqual(
                sampleResult.results.map(
                    item => item.organicPageRank
                ),
                [null, 1, 2, null, 3, null]
            );
        });

        await test("Real HTML advertisement ranking", () => {

            assert.deepEqual(
                sampleResult.results.map(
                    item => item.advertisementPageRank
                ),
                [1, null, null, 2, null, 3]
            );
        });

        await test("Real HTML advertisement positions", () => {

            assert.deepEqual(
                sampleResult.results
                    .filter(item => item.isAdvertisement)
                    .map(item => item.advertisementPosition),
                ["TOP", "MIDDLE", "BOTTOM"]
            );
        });

        await test("Real HTML special module exclusion", () => {
            assert.equal(
                sampleResult.diagnostics.excludedResults,
                1
            );
        });

        await test("Real HTML same domain preservation", () => {

            const matches = sampleResult.results.filter(
                item => item.domain === "example.com"
            );

            assert.equal(matches.length, 2);
            assert.equal(matches[0].isAdvertisement, true);
            assert.equal(matches[1].isAdvertisement, false);
        });

        await test("Missing HTML structure protection", async () => {
            assertParseError(await parseHtml(
                "<html><body><h1>Unknown page</h1></body></html>"
            ));
        });

        await test("Incomplete HTML structure protection", async () => {

            assertParseError(await parseHtml(
                fixture.replace(
                    'data-structure-complete="true"',
                    'data-structure-complete="false"'
                )
            ));
        });

        await test("Malformed organic HTML protection", async () => {

            assertParseError(await parseHtml(
                fixture.replace(
                    "data-result-title>Second Organic Result",
                    "data-invalid-title>Second Organic Result"
                )
            ));
        });

        await test("Malformed advertisement HTML protection", async () => {

            assertParseError(await parseHtml(
                fixture.replace(
                    "data-result-title>Top Advertisement",
                    "data-invalid-title>Top Advertisement"
                )
            ));
        });

        await test("Multiple fixture root protection", async () => {
            assertParseError(await parseHtml(fixture + fixture));
        });

        await test("Automatic task page cleanup", async () => {

            assert.equal(
                (await browser.pages()).length,
                baselinePages
            );
        });

        await test("Graceful browser shutdown", async () => {

            const shutdown = await manager.shutdown();

            assert.equal(shutdown.success, true);

            assert.equal(
                manager.getStatus().pool.totalBrowsers,
                0
            );
        });

        console.log("\n=== MIXED SEARCH RESULT SAMPLE ===");

        console.log(JSON.stringify(
            sampleResult,
            null,
            4
        ));

        assert.equal(passed, 52);

        console.log("\n=== SEARCH PARSER REPORT ===");

        console.log(JSON.stringify({

            status: "SUCCESS",

            tests: {
                total: 52,
                passed,
                failed: 0
            },

            totalResults: sampleResult.totalResults,
            organicResults: sampleResult.organicResults,
            advertisementResults: sampleResult.advertisementResults,

            excludedResults:
                sampleResult.diagnostics.excludedResults,

            combinedRanking: true,
            organicRanking: true,
            advertisementRanking: true,
            advertisementPositionSupport: true,
            sameDomainMultipleResults: true,
            partialRankingProtection: true,
            googleUrlSupport: true,

            realBrowser: true,
            syntheticHtml: true,
            liveGoogleHtmlVerified: false,

            remainingBrowsers:
                manager.getStatus().pool.totalBrowsers,

            googleRequests: 0

        }, null, 4));

        console.log(
            `\nSEARCH PARSER TEST: ${passed}/52 SUCCESS`
        );

    } finally {

        if (manager) {
            await manager.shutdown();
        }
    }
}

run().catch(error => {
    console.error("\n=== SEARCH PARSER ERROR ===");
    console.error(error);
    process.exitCode = 1;
});
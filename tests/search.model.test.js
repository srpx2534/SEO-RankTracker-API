"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

const {
    SEARCH_STATUS,
    SEARCH_DEFAULTS,
    SEARCH_LIMITS
} = require("../src/search/search.constants");

const {
    createSearchRequest
} = require("../src/search/search.request");

const {
    createSearchResult
} = require("../src/search/search.result");

let passed = 0;
let total = 0;

function test(name, operation) {
    total++;
    operation();
    passed++;
    console.log(`[OK] ${name}`);
}

const baseRequest = {
    keyword: "test keyword",
    targetDomain: "example.com"
};

const request = createSearchRequest(baseRequest);

const workerId = "worker_" + randomUUID();
const profileId = "profile_" + randomUUID();

const page1 = {
    page: 1,
    url: "https://www.google.com/search?q=test",
    status: "VERIFIED",
    httpStatus: 200,
    organicResults: 10,
    loadMs: 400,
    parseMs: 20,
    durationMs: 420
};

const page2 = {
    page: 2,
    url: "https://www.google.com/search?q=test",
    status: "VERIFIED",
    httpStatus: 200,
    organicResults: 4,
    loadMs: 500,
    parseMs: 30,
    durationMs: 530
};

const validMatch = {
    title: "Example Website",
    domain: "example.com",
    siteUrl: "https://example.com/",
    googleUrl:
        "https://www.google.com/url?q=https%3A%2F%2Fexample.com%2F",
    page: 2,
    pageRank: 4,
    organicRank: 14
};

const foundInput = {
    status: "FOUND",
    pagesScanned: 2,
    organicResultsScanned: 14,
    match: validMatch,
    history: [page1, page2],
    durationMs: 2500
};

const fullMetadata = {
    browser: {
        workerId,
        name: "Chrome",
        version: "TEST_VERSION",
        userAgent: "TEST_USER_AGENT",
        headless: false,
        platform: "Win32",
        language: "tr-TR",
        languages: ["tr-TR", "tr"],
        timezone: "Europe/Istanbul",
        viewport: {
            width: 1366,
            height: 768
        },
        screen: {
            width: 1920,
            height: 1080,
            colorDepth: 24
        },
        devicePixelRatio: 1,
        hardwareConcurrency: 12,
        deviceMemoryGB: 8,
        maxTouchPoints: 0,
        cookieEnabled: true
    },
    profile: {
        id: profileId,
        createdAt: "2026-12-08T00:00:00.000Z",
        browserInitialized: true,
        persistent: true
    },
    connection: {
        mode: "DIRECT",
        ip: "192.0.2.10",
        country: "TR",
        region: "TEST_REGION",
        city: "TEST_CITY",
        verifiedAt: "2026-12-08T00:00:00.000Z"
    },
    device: {
        type: "DESKTOP"
    },
    search: {
        initialSearchUrl: page1.url,
        finalSearchUrl: page2.url,
        httpStatus: 200
    },
    timing: {
        queueWaitMs: 100,
        browserLaunchMs: 500,
        navigationMs: 100,
        pageLoadMs: 900,
        parsingMs: 50,
        validationMs: 10,
        retryWaitMs: 0
    },
    retry: {
        attempts: 1,
        retries: 0,
        history: [
            {
                attempt: 1,
                status: "FOUND",
                durationMs: 2500,
                waitMs: 0
            }
        ]
    }
};

const result = overrides =>
    createSearchResult(request, {
        ...foundInput,
        ...overrides
    });

const rejectRequest = overrides =>
    assert.throws(() =>
        createSearchRequest({
            ...baseRequest,
            ...overrides
        })
    );

const rejectResult = overrides =>
    assert.throws(() => result(overrides));

console.log("\n=== REQUEST MODEL TESTS ===");

test("Search status definitions", () => {
    assert.equal(Object.keys(SEARCH_STATUS).length, 11);
    assert.ok(Object.isFrozen(SEARCH_STATUS));
});

test("Search default definitions", () => {
    assert.equal(SEARCH_DEFAULTS.maxPages, 10);
    assert.equal(SEARCH_DEFAULTS.language, "tr");
    assert.equal(SEARCH_DEFAULTS.country, "TR");
});

test("Search limit definitions", () => {
    assert.equal(SEARCH_LIMITS.maxPages, 100);
    assert.equal(SEARCH_LIMITS.maxKeywordLength, 500);
});

test("Default search request", () => {
    assert.equal(request.maxPages, 10);
    assert.equal(request.includeSubdomains, false);
});

test("Custom search request", () => {
    const value = createSearchRequest({
        ...baseRequest,
        maxPages: 5,
        language: "en",
        country: "US",
        includeSubdomains: true
    });

    assert.equal(value.maxPages, 5);
    assert.equal(value.language, "en");
    assert.equal(value.country, "US");
    assert.equal(value.includeSubdomains, true);
});

test("Keyword trimming", () => {
    assert.equal(
        createSearchRequest({
            ...baseRequest,
            keyword: "  test keyword  "
        }).keyword,
        "test keyword"
    );
});

test("Unicode keyword preservation", () => {
    const keyword = "istanbul web tasar\u0131m";

    assert.equal(
        createSearchRequest({
            ...baseRequest,
            keyword
        }).keyword,
        keyword
    );
});

test("International domain normalization", () => {
    assert.equal(
        createSearchRequest({
            ...baseRequest,
            targetDomain: "b\u00fccher.de"
        }).targetDomain,
        "xn--bcher-kva.de"
    );
});

test("Invalid keyword protection", () => {
    for (const keyword of [
        "", " ", null, 123,
        "a".repeat(501), "test\nkeyword"
    ]) {
        rejectRequest({ keyword });
    }
});

test("Invalid domain protection", () => {
    for (const targetDomain of [
        "",
        "https://example.com",
        "example.com/path",
        "127.0.0.1"
    ]) {
        rejectRequest({ targetDomain });
    }
});

test("Invalid page count protection", () => {
    for (const maxPages of [
        0, -1, 101, 1.5, "10", null
    ]) {
        rejectRequest({ maxPages });
    }
});

test("Invalid language protection", () => {
    for (const language of ["", "invalid", 123, null]) {
        rejectRequest({ language });
    }
});

test("Invalid country protection", () => {
    for (const country of ["", "Turkey", 123, null]) {
        rejectRequest({ country });
    }
});

test("Invalid subdomain option protection", () => {
    rejectRequest({ includeSubdomains: "true" });
    rejectRequest({ includeSubdomains: null });
});

test("Unknown request field protection", () => {
    rejectRequest({ unexpected: true });
});

test("Immutable search request", () => {
    assert.ok(Object.isFrozen(request));
    assert.throws(() => {
        request.maxPages = 50;
    });
});

console.log("\n=== RESULT MODEL TESTS ===");

test("Successful search result", () => {
    const value = result({});

    assert.equal(value.status, "FOUND");
    assert.equal(value.match.page, 2);
    assert.equal(value.match.pageRank, 4);
    assert.equal(value.match.organicRank, 14);
});

test("Google result URL preservation", () => {
    assert.equal(
        result({}).match.googleUrl,
        validMatch.googleUrl
    );
});

test("Missing Google URL support", () => {
    assert.equal(
        result({
            match: {
                ...validMatch,
                googleUrl: null
            }
        }).match.googleUrl,
        null
    );
});

test("Invalid Google URL protection", () => {
    for (const googleUrl of [
        "https://fakegoogle.com/url",
        "https://google.com.example.com/url",
        "javascript:alert(1)",
        "https://user:pass@google.com/url"
    ]) {
        rejectResult({
            match: { ...validMatch, googleUrl }
        });
    }
});

test("Variable organic page size support", () => {
    const value = result({
        organicResultsScanned: 11,
        history: [
            { ...page1, organicResults: 7 },
            page2
        ],
        match: {
            ...validMatch,
            organicRank: 11
        }
    });

    assert.equal(value.match.organicRank, 11);
});

test("Missing search match protection", () => {
    rejectResult({ match: null });
});

test("Unverified match protection", () => {
    rejectResult({
        pagesScanned: 0,
        organicResultsScanned: 0
    });
});

test("Incorrect target domain protection", () => {
    rejectResult({
        match: {
            ...validMatch,
            domain: "fakeexample.com",
            siteUrl: "https://fakeexample.com/"
        }
    });
});

test("Result URL domain consistency", () => {
    rejectResult({
        match: {
            ...validMatch,
            siteUrl: "https://other.com/"
        }
    });
});

test("Unsafe result URL protection", () => {
    for (const siteUrl of [
        "javascript:alert(1)",
        "ftp://example.com/",
        "https://user:pass@example.com/"
    ]) {
        rejectResult({
            match: { ...validMatch, siteUrl }
        });
    }
});

test("Exact domain matching protection", () => {
    rejectResult({
        match: {
            ...validMatch,
            domain: "www.example.com",
            siteUrl: "https://www.example.com/"
        }
    });
});

test("Optional subdomain matching", () => {
    const value = createSearchResult({
        ...request,
        includeSubdomains: true
    }, {
        ...foundInput,
        match: {
            ...validMatch,
            domain: "www.example.com",
            siteUrl: "https://www.example.com/"
        }
    });

    assert.equal(value.match.domain, "www.example.com");
});

test("Invalid result page protection", () => {
    for (const page of [0, -1, 3, 1.5]) {
        rejectResult({
            match: { ...validMatch, page }
        });
    }
});

test("Invalid rank protection", () => {
    for (const organicRank of [0, 3, 15, -1]) {
        rejectResult({
            match: { ...validMatch, organicRank }
        });
    }
});

test("First page rank consistency", () => {
    rejectResult({
        match: {
            ...validMatch,
            page: 1
        }
    });
});

const completeHistory = Array.from(
    { length: 10 },
    (_, index) => ({
        page: index + 1,
        status: "VERIFIED",
        organicResults: 10
    })
);

test("Complete NOT_FOUND result", () => {
    const value = createSearchResult(request, {
        status: "NOT_FOUND",
        pagesScanned: 10,
        organicResultsScanned: 100,
        scanComplete: true,
        history: completeHistory
    });

    assert.equal(value.status, "NOT_FOUND");
    assert.equal(value.match, null);
});

test("Incomplete NOT_FOUND protection", () => {
    assert.throws(() =>
        createSearchResult(request, {
            status: "NOT_FOUND",
            pagesScanned: 2,
            organicResultsScanned: 14,
            scanComplete: false
        })
    );
});

test("Unverified end of results protection", () => {
    assert.throws(() =>
        createSearchResult(request, {
            status: "NOT_FOUND",
            pagesScanned: 2,
            organicResultsScanned: 14,
            scanComplete: true
        })
    );
});

test("Verified end of results support", () => {
    const value = createSearchResult(request, {
        status: "NOT_FOUND",
        pagesScanned: 2,
        organicResultsScanned: 14,
        scanComplete: true,
        endOfResultsVerified: true,
        history: [page1, page2]
    });

    assert.equal(value.status, "NOT_FOUND");
});

test("Failure status isolation", () => {
    for (const status of Object.values(SEARCH_STATUS)) {

        if (["FOUND", "NOT_FOUND"].includes(status)) {
            continue;
        }

        const value = createSearchResult(request, {
            status
        });

        assert.equal(value.status, status);
        assert.equal(value.match, null);
        assert.equal(value.scanComplete, false);
    }
});

test("Failure result rank protection", () => {
    rejectResult({ status: "CAPTCHA" });
});

test("Invalid search status protection", () => {
    rejectResult({ status: "UNKNOWN" });
});

test("Invalid scan metrics protection", () => {
    for (const overrides of [
        { pagesScanned: -1 },
        { pagesScanned: 11 },
        { organicResultsScanned: -1 },
        { durationMs: -1 },
        { durationMs: 1.5 }
    ]) {
        rejectResult(overrides);
    }
});

test("Immutable result protection", () => {
    const value = result({});

    assert.ok(Object.isFrozen(value));
    assert.ok(Object.isFrozen(value.match));
});

test("Search timestamp generation", () => {
    assert.ok(Number.isFinite(
        Date.parse(result({}).checkedAt)
    ));
});

console.log("\n=== EXTENDED METADATA TESTS ===");

test("Complete metadata creation", () => {
    const value = result(fullMetadata);

    assert.equal(value.browser.workerId, workerId);
    assert.equal(value.profile.id, profileId);
    assert.equal(value.connection.mode, "DIRECT");
    assert.equal(value.device.type, "DESKTOP");
});

test("User-Agent preservation", () => {
    assert.equal(
        result(fullMetadata).browser.userAgent,
        "TEST_USER_AGENT"
    );
});

test("Browser language preservation", () => {
    assert.deepEqual(
        result(fullMetadata).browser.languages,
        ["tr-TR", "tr"]
    );
});

test("Browser display metadata", () => {
    const value = result(fullMetadata);

    assert.equal(value.browser.viewport.width, 1366);
    assert.equal(value.browser.screen.height, 1080);
    assert.equal(value.browser.screen.colorDepth, 24);
});

test("Browser device diagnostics", () => {
    const value = result(fullMetadata);

    assert.equal(value.browser.hardwareConcurrency, 12);
    assert.equal(value.browser.deviceMemoryGB, 8);
    assert.equal(value.browser.maxTouchPoints, 0);
    assert.equal(value.browser.cookieEnabled, true);
});

test("Invalid browser metadata protection", () => {
    rejectResult({
        browser: { headless: "false" }
    });

    rejectResult({
        browser: {
            viewport: { width: -1, height: 768 }
        }
    });

    rejectResult({
        browser: { workerId: "invalid" }
    });
});

test("Profile metadata preservation", () => {
    const value = result(fullMetadata);

    assert.equal(value.profile.id, profileId);
    assert.equal(value.profile.persistent, true);
    assert.equal(value.profile.browserInitialized, true);
});

test("Invalid profile metadata protection", () => {
    rejectResult({
        profile: { id: "../profile" }
    });

    rejectResult({
        profile: { createdAt: "invalid-date" }
    });
});

test("IPv4 connection support", () => {
    const value = result(fullMetadata);

    assert.equal(value.connection.ip, "192.0.2.10");
    assert.equal(value.connection.ipVersion, 4);
});

test("IPv6 connection support", () => {
    const value = result({
        connection: {
            mode: "DIRECT",
            ip: "2001:db8::1"
        }
    });

    assert.equal(value.connection.ipVersion, 6);
});

test("Invalid IP protection", () => {
    for (const ip of [
        "999.999.999.999",
        "example.com",
        "invalid"
    ]) {
        rejectResult({ connection: { ip } });
    }
});

test("Connection location metadata", () => {
    const value = result(fullMetadata);

    assert.equal(value.connection.country, "TR");
    assert.equal(value.connection.region, "TEST_REGION");
    assert.equal(value.connection.city, "TEST_CITY");
});

test("Invalid connection mode protection", () => {
    rejectResult({
        connection: { mode: "UNKNOWN" }
    });
});

test("Direct connection consistency", () => {
    rejectResult({
        connection: {
            mode: "DIRECT",
            proxyId: "proxy_" + randomUUID()
        }
    });
});

test("Device type support", () => {
    for (const type of [
        "DESKTOP", "MOBILE", "TABLET"
    ]) {
        assert.equal(
            result({ device: { type } }).device.type,
            type
        );
    }
});

test("Invalid device type protection", () => {
    rejectResult({
        device: { type: "UNKNOWN" }
    });
});

test("Search URL metadata", () => {
    const value = result(fullMetadata);

    assert.equal(value.search.engine, "GOOGLE");
    assert.equal(value.search.initialSearchUrl, page1.url);
    assert.equal(value.search.finalSearchUrl, page2.url);
    assert.equal(value.search.httpStatus, 200);
});

test("Invalid HTTP status protection", () => {
    rejectResult({
        search: { httpStatus: 999 }
    });
});

test("Page history preservation", () => {
    const value = result({});

    assert.equal(value.history.length, 2);
    assert.equal(value.history[0].organicResults, 10);
    assert.equal(value.history[1].organicResults, 4);
});

test("Page history sequence protection", () => {
    rejectResult({
        history: [page2, page1]
    });
});

test("Page history count protection", () => {
    rejectResult({
        history: [page1]
    });
});

test("Organic result count consistency", () => {
    rejectResult({
        organicResultsScanned: 15
    });
});

test("Cross-page organic rank consistency", () => {
    rejectResult({
        match: {
            ...validMatch,
            organicRank: 13
        }
    });
});

test("Page rank count consistency", () => {
    rejectResult({
        match: {
            ...validMatch,
            pageRank: 5
        }
    });
});

test("Verified history requirement", () => {
    rejectResult({ history: null });
});

test("Unverified page count protection", () => {
    rejectResult({
        history: [
            page1,
            {
                ...page2,
                status: "CAPTCHA"
            }
        ]
    });
});

test("Detailed timing metadata", () => {
    const value = result(fullMetadata);

    assert.equal(value.timing.queueWaitMs, 100);
    assert.equal(value.timing.pageLoadMs, 900);
    assert.equal(value.timing.parsingMs, 50);
    assert.equal(value.timing.totalMs, 2500);
});

test("Invalid timing protection", () => {
    rejectResult({
        timing: { pageLoadMs: -1 }
    });
});

test("Retry metadata preservation", () => {
    const value = result(fullMetadata);

    assert.equal(value.retry.attempts, 1);
    assert.equal(value.retry.retries, 0);
    assert.equal(value.retry.history.length, 1);
});

test("Retry count consistency", () => {
    rejectResult({
        retry: {
            attempts: 1,
            retries: 5
        }
    });
});

test("Retry history consistency", () => {
    rejectResult({
        retry: {
            attempts: 2,
            retries: 1,
            history: [
                {
                    attempt: 1,
                    status: "TIMEOUT"
                }
            ]
        }
    });
});

test("Missing metadata remains unknown", () => {
    const value = result({});

    assert.equal(value.browser.userAgent, null);
    assert.equal(value.profile.id, null);
    assert.equal(value.connection.ip, null);
    assert.equal(value.device.type, null);
    assert.equal(value.retry.attempts, null);
    assert.equal(value.timing.pageLoadMs, null);
});

test("Sensitive metadata field exclusion", () => {
    const value = result({
        browser: {
            cookies: "PRIVATE_COOKIE_TEST",
            fingerprint: "PRIVATE_FINGERPRINT_TEST"
        },
        profile: {
            directory: "PRIVATE_DIRECTORY_TEST"
        },
        connection: {
            password: "PRIVATE_PASSWORD_TEST",
            username: "PRIVATE_USERNAME_TEST"
        }
    });

    const serialized = JSON.stringify(value);

    assert.equal(serialized.includes("PRIVATE_"), false);
});

test("Sensitive URL parameter protection", () => {
    rejectResult({
        match: {
            ...validMatch,
            googleUrl:
                "https://www.google.com/url?token=PRIVATE_TEST"
        }
    });
});

test("Nested metadata immutability", () => {
    const value = result(fullMetadata);

    for (const item of [
        value.browser,
        value.browser.viewport,
        value.browser.languages,
        value.profile,
        value.connection,
        value.device,
        value.search,
        value.history,
        value.history[0],
        value.timing,
        value.retry,
        value.retry.history,
        value.retry.history[0]
    ]) {
        assert.ok(Object.isFrozen(item));
    }
});

test("Failure metadata preservation", () => {
    const value = createSearchResult(request, {
        status: "CAPTCHA",
        pagesScanned: 1,
        organicResultsScanned: 10,
        history: [
            page1,
            {
                page: 2,
                status: "CAPTCHA",
                httpStatus: 200
            }
        ],
        browser: fullMetadata.browser,
        connection: fullMetadata.connection
    });

    assert.equal(value.status, "CAPTCHA");
    assert.equal(value.match, null);
    assert.equal(value.scanComplete, false);
    assert.equal(value.browser.userAgent, "TEST_USER_AGENT");
    assert.equal(value.connection.ip, "192.0.2.10");
});

test("Failure completion state protection", () => {
    assert.throws(() =>
        createSearchResult(request, {
            status: "CAPTCHA",
            scanComplete: true
        })
    );
});

console.log("\n=== EXTENDED FOUND RESULT ===");

console.log(JSON.stringify(
    result(fullMetadata),
    null,
    4
));

console.log("\n=== EXTENDED CAPTCHA RESULT ===");

console.log(JSON.stringify(
    createSearchResult(request, {
        status: "CAPTCHA",
        pagesScanned: 1,
        organicResultsScanned: 10,
        history: [
            page1,
            {
                page: 2,
                status: "CAPTCHA",
                httpStatus: 200
            }
        ],
        browser: fullMetadata.browser,
        profile: fullMetadata.profile,
        connection: fullMetadata.connection,
        device: fullMetadata.device,
        durationMs: 1200
    }),
    null,
    4
));

assert.equal(passed, total);

console.log("\n=== EXTENDED SEARCH MODEL REPORT ===");

console.log(JSON.stringify({
    status: "SUCCESS",
    tests: {
        total,
        passed,
        failed: total - passed
    },
    searchStatuses: Object.keys(SEARCH_STATUS).length,
    requestValidation: true,
    resultValidation: true,
    googleUrlSupport: true,
    browserMetadata: true,
    userAgentSupport: true,
    profileMetadata: true,
    connectionMetadata: true,
    ipv4Support: true,
    ipv6Support: true,
    deviceTypeSupport: true,
    pageHistorySupport: true,
    detailedTimingSupport: true,
    retryMetadataSupport: true,
    crossPageRankValidation: true,
    sensitiveFieldExclusion: true,
    immutableModels: true,
    simulatedResults: true,
    browserLaunches: 0,
    networkRequests: 0
}, null, 4));

console.log(
    `\nEXTENDED SEARCH MODEL TEST: ${passed}/${total} SUCCESS`
);
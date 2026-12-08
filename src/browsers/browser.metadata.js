"use strict";

const { performance } = require("node:perf_hooks");

const {
    getBrowserSession
} = require("./browser.launcher");

const {
    createBrowserMetadata,
    createProfileMetadata,
    createDeviceMetadata
} = require("../search/search.metadata");

function detectDeviceType(userAgent) {

    if (
        typeof userAgent !== "string" ||
        userAgent.trim().length === 0
    ) {
        return null;
    }

    if (
        /iPad|Tablet|Kindle|Silk/i.test(userAgent) ||
        (
            /Android/i.test(userAgent) &&
            !/Mobile/i.test(userAgent)
        )
    ) {
        return "TABLET";
    }

    if (
        /Mobile|iPhone|iPod|Windows Phone/i.test(
            userAgent
        )
    ) {
        return "MOBILE";
    }

    if (
        /Windows NT|Macintosh|X11|CrOS|Linux x86_64/i.test(
            userAgent
        )
    ) {
        return "DESKTOP";
    }

    return null;
}

function parseBrowserVersion(value) {

    if (typeof value !== "string") {
        return {
            name: null,
            version: null
        };
    }

    const match = value.match(
        /^(Chrome|HeadlessChrome|Chromium|Firefox)\/([\d.]+)$/
    );

    if (!match) {
        return {
            name: null,
            version: null
        };
    }

    return {
        name: match[1] === "HeadlessChrome"
            ? "Chrome"
            : match[1],

        version: match[2]
    };
}

async function collectBrowserMetadata(page, context = {}) {

    if (
        !page ||
        typeof page.evaluate !== "function" ||
        typeof page.browser !== "function"
    ) {
        throw new TypeError("Valid browser page required.");
    }

    if (
        typeof page.isClosed === "function" &&
        page.isClosed()
    ) {
        throw new Error("Browser page is closed.");
    }

    const started = performance.now();

    const browser = page.browser();

    const session = getBrowserSession(browser);

    if (
        session?.workerId &&
        context.workerId &&
        session.workerId !== context.workerId
    ) {
        throw new Error("Browser worker mismatch.");
    }

    const rawVersion = await browser.version();

    const version = parseBrowserVersion(rawVersion);

    const measured = await page.evaluate(() => {

        function read(operation) {
            try {
                return operation() ?? null;
            } catch {
                return null;
            }
        }

        function finite(value) {
            return Number.isFinite(value)
                ? value
                : null;
        }

        return {
            userAgent: read(
                () => navigator.userAgent
            ),

            platform: read(
                () => navigator.platform
            ),

            language: read(
                () => navigator.language
            ),

            languages: read(
                () => Array.from(navigator.languages)
            ),

            timezone: read(
                () => Intl.DateTimeFormat()
                    .resolvedOptions().timeZone
            ),

            viewport: {
                width: finite(window.innerWidth),
                height: finite(window.innerHeight)
            },

            screen: {
                width: read(
                    () => finite(window.screen.width)
                ),

                height: read(
                    () => finite(window.screen.height)
                ),

                colorDepth: read(
                    () => finite(window.screen.colorDepth)
                )
            },

            devicePixelRatio: read(
                () => finite(window.devicePixelRatio)
            ),

            hardwareConcurrency: read(
                () => finite(
                    navigator.hardwareConcurrency
                )
            ),

            deviceMemoryGB: read(
                () => finite(navigator.deviceMemory)
            ),

            maxTouchPoints: read(
                () => finite(navigator.maxTouchPoints)
            ),

            cookieEnabled: read(
                () => navigator.cookieEnabled
            )
        };
    });

    const browserMetadata = createBrowserMetadata({

        workerId:
            session?.workerId ??
            context.workerId ??
            null,

        name: version.name,
        version: version.version,

        headless: session?.headless ?? null,

        ...measured
    });

    const profileMetadata = createProfileMetadata({

        id: session?.profileId ?? null,

        createdAt: null,

        browserInitialized:
            session ? true : null,

        persistent:
            session?.persistent ?? null
    });

    const deviceMetadata = createDeviceMetadata({
        type: detectDeviceType(measured.userAgent)
    });

    return Object.freeze({

        browser: browserMetadata,

        profile: profileMetadata,

        device: deviceMetadata,

        collection: Object.freeze({

            durationMs: Math.round(
                performance.now() - started
            ),

            collectedAt: new Date().toISOString(),

            browserLaunchMs:
                session?.launchMs ?? null,

            deviceTypeSource:
                deviceMetadata.type === null
                    ? null
                    : "USER_AGENT_INFERENCE"
        })
    });
}

module.exports = {
    detectDeviceType,
    parseBrowserVersion,
    collectBrowserMetadata
};
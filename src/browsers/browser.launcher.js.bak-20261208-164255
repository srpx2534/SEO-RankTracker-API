"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const puppeteer = require("puppeteer-core");
const config = require("../config/browser.config");

const sessions = new WeakMap();

function resolveExecutable(explicitPath) {

    const configuredPath =
        explicitPath ?? process.env.CHROME_EXECUTABLE_PATH;

    const candidates = configuredPath
        ? [configuredPath]
        : [
            process.env.PROGRAMFILES &&
                path.join(
                    process.env.PROGRAMFILES,
                    "Google", "Chrome", "Application",
                    "chrome.exe"
                ),

            process.env["PROGRAMFILES(X86)"] &&
                path.join(
                    process.env["PROGRAMFILES(X86)"],
                    "Google", "Chrome", "Application",
                    "chrome.exe"
                ),

            process.env.LOCALAPPDATA &&
                path.join(
                    process.env.LOCALAPPDATA,
                    "Google", "Chrome", "Application",
                    "chrome.exe"
                )
        ].filter(Boolean);

    for (const candidate of candidates) {
        try {
            const resolved = path.resolve(candidate);

            if (fs.statSync(resolved).isFile()) {
                return resolved;
            }
        } catch {
            // Continue checking installed Chrome paths.
        }
    }

    const error = new Error(
        "Chrome executable not found."
    );

    error.code = "BROWSER_EXECUTABLE_NOT_FOUND";

    throw error;
}

function getBrowserSession(browser) {
    return sessions.get(browser) ?? null;
}

function createBrowserLauncher(options = {}) {

    const executablePath = resolveExecutable(
        options.executablePath
    );

    const headless =
        options.headless ?? config.headless;

    const timeout =
        options.timeout ?? config.browserTimeout;

    if (typeof headless !== "boolean") {
        throw new TypeError("Invalid headless option.");
    }

    if (
        !Number.isSafeInteger(timeout) ||
        timeout < 1
    ) {
        throw new RangeError("Invalid browser timeout.");
    }

    return async function launchBrowser(context = {}) {

        const workerId = context.workerId ?? null;

        if (
            workerId !== null &&
            (
                typeof workerId !== "string" ||
                !/^worker_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
                    workerId
                )
            )
        ) {
            throw new Error("Invalid worker identifier.");
        }

        const started = performance.now();

        let browser = null;

        try {

            browser = await puppeteer.launch({
                executablePath,
                headless,
                timeout
            });

            const version = await browser.version();

            const metadata = Object.freeze({
                workerId,
                version,
                headless,
                persistent: false,
                profileId: null,
                launchMs: Math.round(
                    performance.now() - started
                ),
                launchedAt: new Date().toISOString()
            });

            sessions.set(browser, metadata);

            browser.once("disconnected", () => {
                sessions.delete(browser);
            });

            return browser;

        } catch (cause) {

            if (browser) {
                try {
                    await browser.close();
                } catch {
                    // Preserve the original launch failure.
                }
            }

            const error = new Error(
                "Browser startup failed.",
                { cause }
            );

            error.code = "BROWSER_LAUNCH_FAILED";

            throw error;
        }
    };
}

module.exports = {
    resolveExecutable,
    createBrowserLauncher,
    getBrowserSession
};
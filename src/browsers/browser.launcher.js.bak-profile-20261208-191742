"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const { createPlugin } = require("puppeteer-with-fingerprints");
const puppeteer = require("puppeteer-core");
const config = require("../config/browser.config");

const sessions = new WeakMap();
const PROFILE_ROOT = path.resolve("./profiles");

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

function getRandomProfileFingerprint() {
    if (!fs.existsSync(PROFILE_ROOT)) {
        return null;
    }

    const dirs = fs.readdirSync(PROFILE_ROOT, { withFileTypes: true })
        .filter(d => d.isDirectory() && d.name.startsWith("profile_"))
        .map(d => path.join(PROFILE_ROOT, d.name));

    if (dirs.length === 0) {
        return null;
    }

    const randomDir = dirs[Math.floor(Math.random() * dirs.length)];
    const fpPath = path.join(randomDir, "fingerprint.txt");

    if (!fs.existsSync(fpPath)) {
        return null;
    }

    try {
        return {
            fingerprint: fs.readFileSync(fpPath, "utf8"),
            profileId: path.basename(randomDir)
        };
    } catch {
        return null;
    }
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
        let usedProfile = null;

        // Her launch icin izole plugin ornegi
        const plugin = createPlugin(puppeteer);
        plugin.setServiceKey(config.serviceKey || "");
        plugin.setEngineTimeout(config.engineTimeout);

        try {

            const profileData = getRandomProfileFingerprint();

            if (profileData) {
                console.log("[Profil] Rastgele profil kullaniliyor:", profileData.profileId);
                require("fs").writeFileSync("./current-profile.txt", profileData.profileId, "utf8");
                plugin.useFingerprint(profileData.fingerprint);
                usedProfile = profileData.profileId;
            } else {
                console.log("[Fingerprint] Kayitli profil yok, yeni fingerprint aliniyor...");
                const fingerprint = await plugin.fetch({
                    tags: ["Microsoft Windows", "Chrome"]
                });
                plugin.useFingerprint(fingerprint);
            }

            browser = await plugin.launch({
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
                profileId: usedProfile,
                fingerprintUsed: true,
                launchMs: Math.round(
                    performance.now() - started
                ),
                launchedAt: new Date().toISOString()
            });

            sessions.set(browser, metadata);

            browser.once("disconnected", () => {
                sessions.delete(browser);
            });

            console.log("[Fingerprint] Tarayici baslatildi. Version:", version);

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


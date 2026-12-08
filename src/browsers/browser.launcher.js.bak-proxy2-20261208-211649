"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const puppeteer = require("puppeteer-core");
const { createPlugin } = require("puppeteer-with-fingerprints");
const config = require("../config/browser.config");

const PROFILE_ROOT = path.resolve("./profiles");
const sessions = new WeakMap();

function getRandomProfile() {
    if (!fs.existsSync(PROFILE_ROOT)) return null;
    const dirs = fs.readdirSync(PROFILE_ROOT)
        .filter(d => d.startsWith("profile_") && fs.existsSync(path.join(PROFILE_ROOT, d, "fingerprint.txt")));
    if (dirs.length === 0) return null;
    const id = dirs[Math.floor(Math.random() * dirs.length)];
    const fp = fs.readFileSync(path.join(PROFILE_ROOT, id, "fingerprint.txt"), "utf8");
    return { profileId: id, fingerprint: fp };
}

function resolveExecutable(explicitPath) {
    const configuredPath = explicitPath ?? process.env.CHROME_EXECUTABLE_PATH;
    const candidates = configuredPath ? [configuredPath] : [
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
        process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe")
    ].filter(Boolean);
    for (const c of candidates) {
        try { if (fs.statSync(path.resolve(c)).isFile()) return path.resolve(c); } catch {}
    }
    const error = new Error("Chrome executable not found.");
    error.code = "BROWSER_EXECUTABLE_NOT_FOUND";
    throw error;
}

function getBrowserSession(browser) { return sessions.get(browser) ?? null; }

function createBrowserLauncher(options = {}) {
    const executablePath = resolveExecutable(options.executablePath);
    const headless = options.headless ?? config.headless;
    const timeout = options.timeout ?? config.browserTimeout;

    return async function launchBrowser(context = {}) {
        const workerId = context.workerId ?? null;
        const started = performance.now();
        let browser = null;

        try {
            const profile = getRandomProfile();
            const plugin = createPlugin(puppeteer);
            plugin.setServiceKey(process.env.BABLOSOFT_SERVICE_KEY || "");
            plugin.setEngineTimeout(600000);

            if (profile) {
                console.log("[Profil] Rastgele profil kullaniliyor:", profile.profileId);
                fs.writeFileSync("./current-profile.txt", profile.profileId);
                plugin.useFingerprint(profile.fingerprint);
            } else {
                console.log("[Profil] Profil bulunamadi.");
            }

            browser = await plugin.launch({
                executablePath, headless, timeout,
                args: ["--disable-blink-features=AutomationControlled"]
            });

            const version = await browser.version();
            sessions.set(browser, Object.freeze({
                workerId, version, headless, persistent: false,
                profileId: profile?.profileId || null,
                launchMs: Math.round(performance.now() - started),
                launchedAt: new Date().toISOString()
            }));
            browser.once("disconnected", () => sessions.delete(browser));
            console.log("[Fingerprint] Tarayici baslatildi. Version:", version);
            return browser;
        } catch (cause) {
            if (browser) try { await browser.close(); } catch {}
            const error = new Error("Browser startup failed.", { cause });
            error.code = "BROWSER_LAUNCH_FAILED";
            throw error;
        }
    };
}

module.exports = { resolveExecutable, createBrowserLauncher, getBrowserSession };

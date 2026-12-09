"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const puppeteer = require("puppeteer-core");
const { createPlugin } = require("puppeteer-with-fingerprints");
const config = require("../config/browser.config");

const PROFILE_ROOT = path.resolve("./profiles");
const PROXY_FILE = path.resolve("./proxies.json");
const sessions = new WeakMap();

let profileOrder = [];
let profileCursor = 0;
let profileSnapshot = "";

function shuffleProfiles(profiles) {
    const result = [...profiles];

    for (let i = result.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));

        [result[i], result[j]] = [result[j], result[i]];
    }

    return result;
}

function getRandomProfile() {
    if (!fs.existsSync(PROFILE_ROOT)) {
        return null;
    }

    const dirs = fs.readdirSync(PROFILE_ROOT)
        .filter(d =>
            d.startsWith("profile_") &&
            fs.existsSync(
                path.join(PROFILE_ROOT, d, "fingerprint.txt")
            )
        );

    if (dirs.length === 0) {
        return null;
    }

    const snapshot = [...dirs].sort().join("|");

    // Profil listesi değiştiyse veya mevcut liste tükendiyse
    // yeni bir karıştırılmış sıra oluştur.
    if (
        snapshot !== profileSnapshot ||
        profileCursor >= profileOrder.length
    ) {
        profileOrder = shuffleProfiles(dirs);
        profileCursor = 0;
        profileSnapshot = snapshot;
    }

    // Her çağrıda sıradaki farklı profili al.
    const id = profileOrder[profileCursor++];

    const fingerprintPath = path.join(
        PROFILE_ROOT,
        id,
        "fingerprint.txt"
    );

    const fingerprint = fs.readFileSync(
        fingerprintPath,
        "utf8"
    );

    return {
        profileId: id,
        fingerprint
    };
}

function getRandomProxy() {
    try {
        if (!fs.existsSync(PROXY_FILE)) return null;
        const data = JSON.parse(fs.readFileSync(PROXY_FILE, "utf8"));
        if (data.enabled === false) return null;

        const list = data.proxies || [];
        if (list.length === 0) return null;

        const raw = list[Math.floor(Math.random() * list.length)];
        const protocol = data.protocol || "http";

        // Senin format: "host:port@username:password"
        if (typeof raw === "string" && raw.includes("@")) {
            const [hostPort, userPass] = raw.split("@");
            const [username, password] = userPass.split(":");
            return `${protocol}://${username}:${password}@${hostPort}`;
        }

        if (typeof raw === "string") {
            return raw.includes("://") ? raw : `${protocol}://${raw}`;
        }
        return null;
    } catch (e) {
        console.error("[Proxy] Okuma hatasi:", e.message);
        return null;
    }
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
            const proxy = getRandomProxy();

            const plugin = createPlugin(puppeteer);
            plugin.setServiceKey(process.env.BABLOSOFT_SERVICE_KEY || "");
            plugin.setEngineTimeout(600000);

            if (profile) {
                console.log("[Profil] Rastgele profil:", profile.profileId);
                fs.writeFileSync("./current-profile.txt", profile.profileId);
                plugin.useFingerprint(profile.fingerprint);
            }

            if (proxy) {
                console.log("[Proxy] Kullaniliyor:", proxy.replace(/:[^:@]+@/, ":****@"));
            } else {
                console.log("[Proxy] Kullanilmiyor (enabled=false veya bos).");
            }

            const launchArgs = ["--disable-blink-features=AutomationControlled"];
            if (proxy) launchArgs.push(`--proxy-server=${proxy}`);

            browser = await plugin.launch({
                executablePath, headless, timeout, args: launchArgs
            });

            const version = await browser.version();
            sessions.set(browser, Object.freeze({
                workerId, version, headless, persistent: false,
                profileId: profile?.profileId || null,
                proxy: proxy || null,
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

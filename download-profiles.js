"use strict";

const fs = require("fs");
const path = require("path");
const { createPlugin } = require("puppeteer-with-fingerprints");
const puppeteer = require("puppeteer-core");
require("dotenv").config();

const PROFILE_ROOT = path.resolve("./profiles");
const COUNT = parseInt(process.argv[2]) || 10;

async function downloadProfiles(count) {
    if (!fs.existsSync(PROFILE_ROOT)) fs.mkdirSync(PROFILE_ROOT, { recursive: true });

    const plugin = createPlugin(puppeteer);
    plugin.setServiceKey(process.env.BABLOSOFT_SERVICE_KEY || "");
    plugin.setEngineTimeout(600000);

    console.log(`[Profil] ${count} adet MOBIL profil indiriliyor...`);

    let success = 0;
    for (let i = 1; i <= count; i++) {
        try {
            const fingerprint = await plugin.fetch({
                tags: ["Android", "Chrome", "Mobile"],
                minBrowserVersion: 140,
                maxBrowserVersion: 157,
                timeLimit: "15 days"
            });

            const id = `profile_${Date.now()}_${i}`;
            const dir = path.join(PROFILE_ROOT, id);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, "fingerprint.txt"), fingerprint, "utf8");
            fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify({
                id,
                createdAt: new Date().toISOString(),
                type: "mobile",
                tags: ["Android", "Chrome", "Mobile"],
                minVersion: 140,
                maxVersion: 157
            }, null, 2));

            console.log(`[${i}/${count}] OK: ${id}`);
            success++;
            await new Promise(r => setTimeout(r, 1200));
        } catch (err) {
            console.error(`[${i}/${count}] Hata:`, err.message);
        }
    }

    console.log(`\n[Profil] Tamamlandi. Basarili: ${success}/${count}`);
    console.log(`Klasor: ${PROFILE_ROOT}`);
}

downloadProfiles(COUNT).catch(console.error);

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { plugin } = require("puppeteer-with-fingerprints");
const config = require("./src/config/browser.config");

const PROFILE_ROOT = path.resolve("./profiles");
const DEFAULT_COUNT = 50;

async function downloadProfiles(count) {
    if (!fs.existsSync(PROFILE_ROOT)) {
        fs.mkdirSync(PROFILE_ROOT, { recursive: true });
    }

    plugin.setServiceKey(config.serviceKey || "");
    plugin.setEngineTimeout(config.engineTimeout);

    console.log(`[Profil] ${count} adet profil indiriliyor...`);
    console.log(`[Profil] Hedef klasor: ${PROFILE_ROOT}`);

    let success = 0;

    for (let i = 1; i <= count; i++) {
        const profileId = `profile_${Date.now()}_${i}`;
        const profileDir = path.join(PROFILE_ROOT, profileId);

        try {
            fs.mkdirSync(profileDir, { recursive: true });

            console.log(`[${i}/${count}] Fingerprint aliniyor...`);

            const fingerprint = await plugin.fetch({
                tags: ["Microsoft Windows", "Chrome"]
            });

            const fpPath = path.join(profileDir, "fingerprint.txt");
            fs.writeFileSync(fpPath, fingerprint, "utf8");

            const meta = {
                id: profileId,
                createdAt: new Date().toISOString(),
                tags: ["Microsoft Windows", "Chrome"],
                fingerprintSaved: true
            };
            fs.writeFileSync(
                path.join(profileDir, "profile.json"),
                JSON.stringify(meta, null, 2),
                "utf8"
            );

            success++;
            console.log(`[${i}/${count}] OK -> ${profileId}`);

            await new Promise(r => setTimeout(r, 800));

        } catch (err) {
            console.error(`[${i}/${count}] FAIL:`, err.message);
        }
    }

    console.log("");
    console.log(`[Profil] Tamamlandi. Basarili: ${success}/${count}`);
    console.log(`[Profil] Klasor: ${PROFILE_ROOT}`);
}

const count = parseInt(process.argv[2], 10) || DEFAULT_COUNT;

downloadProfiles(count).catch(err => {
    console.error("[FAIL]", err);
    process.exit(1);
});

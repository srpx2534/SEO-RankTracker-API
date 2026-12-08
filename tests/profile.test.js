const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const ProfileManager = require(
    "../src/profiles/profile.manager"
);

async function run() {
    const directory = await fs.mkdtemp(
        path.join(os.tmpdir(), "seo-profile-test-")
    );

    try {
        const manager = new ProfileManager({
            profileCount: 3,
            profileDirectory: directory,
            preserveProfiles: true
        });

        const initial = await manager.initialize();

        assert.equal(initial.totalProfiles, 0);

        console.log("[OK] Profil depolama baslatildi");

        const first = await manager.createProfile();
        const second = await manager.createProfile();
        const third = await manager.createProfile();

        assert.equal(
            new Set([
                first.id,
                second.id,
                third.id
            ]).size,
            3
        );

        console.log("[OK] Benzersiz profil ID");

        const loaded = await manager.getProfile(first.id);

        assert.equal(loaded.id, first.id);
        assert.equal(loaded.createdAt, first.createdAt);

        console.log("[OK] Profil kaydetme ve okuma");

        const profiles = await manager.listProfiles();

        assert.equal(profiles.length, 3);

        console.log("[OK] Profil listeleme");

        const restarted = new ProfileManager({
            profileCount: 3,
            profileDirectory: directory,
            preserveProfiles: true
        });

        const status = await restarted.initialize();

        assert.equal(status.totalProfiles, 3);
        assert.equal(status.missingProfiles, 0);

        console.log("[OK] Kalici profil kayitlari");

        await assert.rejects(
            () => manager.getProfile("../invalid")
        );

        console.log("[OK] Gecersiz profil ID engellendi");

        console.log("\n=== TEST SONUCU ===");
        console.log("Profil sayisi:", status.totalProfiles);
        console.log("Eksik profil:", status.missingProfiles);
        console.log("Durum: BASARILI");
    } finally {
        await fs.rm(directory, {
            recursive: true,
            force: true
        });
    }
}

run().catch(error => {
    console.error("TEST ERROR:", error.message);
    process.exitCode = 1;
});
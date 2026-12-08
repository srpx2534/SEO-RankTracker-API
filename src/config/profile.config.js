const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "../..");
const configPath = path.join(root, "profiles.json");

function loadProfileConfig() {
    const config = JSON.parse(
        fs.readFileSync(configPath, "utf8")
            .replace(/^\uFEFF/, "")
    );

    if (
        !Number.isSafeInteger(config.profileCount) ||
        config.profileCount < 1
    ) {
        throw new Error("Gecersiz profileCount");
    }

    if (
        typeof config.profileDirectory !== "string" ||
        !config.profileDirectory.trim()
    ) {
        throw new Error("Gecersiz profileDirectory");
    }

    return Object.freeze({
        profileCount: config.profileCount,
        profileDirectory: path.resolve(
            root,
            config.profileDirectory
        ),
        preserveProfiles: config.preserveProfiles !== false
    });
}

module.exports = {
    loadProfileConfig
};
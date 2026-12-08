const fs = require("node:fs/promises");
const path = require("node:path");

const {
    validateProfileId,
    validateProfile
} = require("./profile.validator");

class ProfileStorage {
    constructor(directory) {
        this.directory = path.resolve(directory);
    }

    async initialize() {
        await fs.mkdir(this.directory, {
            recursive: true
        });
    }

    getProfilePath(id) {
        validateProfileId(id);
        return path.join(this.directory, id);
    }

    async save(profile) {
        validateProfile(profile);

        const directory = this.getProfilePath(profile.id);

        await fs.mkdir(directory, {
            recursive: false
        });

        try {
            await fs.writeFile(
                path.join(directory, "profile.json"),
                JSON.stringify(profile, null, 4),
                {
                    encoding: "utf8",
                    flag: "wx"
                }
            );
        } catch (error) {
            await fs.rm(directory, {
                recursive: true,
                force: true
            });

            throw error;
        }

        return profile;
    }

    async get(id) {
        const directory = this.getProfilePath(id);

        const content = await fs.readFile(
            path.join(directory, "profile.json"),
            "utf8"
        );

        const profile = JSON.parse(content);

        validateProfile(profile);

        if (profile.id !== id) {
            throw new Error("Profil ID uyusmazligi");
        }

        return profile;
    }

    async list() {
        await this.initialize();

        const entries = await fs.readdir(
            this.directory,
            { withFileTypes: true }
        );

        const profiles = [];

        for (const entry of entries) {
            if (
                !entry.isDirectory() ||
                !entry.name.startsWith("profile_")
            ) {
                continue;
            }

            profiles.push(await this.get(entry.name));
        }

        return profiles;
    }

    async count() {
        return (await this.list()).length;
    }
}

module.exports = ProfileStorage;
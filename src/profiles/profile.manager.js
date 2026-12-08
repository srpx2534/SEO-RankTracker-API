const { randomUUID } = require("node:crypto");

const {
    loadProfileConfig
} = require("../config/profile.config");

const ProfileStorage = require("./profile.storage");

class ProfileManager {
    constructor(config = loadProfileConfig()) {
        this.config = config;

        this.storage = new ProfileStorage(
            config.profileDirectory
        );
    }

    async initialize() {
        await this.storage.initialize();
        return this.getStatus();
    }

    async createProfile() {
        const profile = {
            id: "profile_" + randomUUID(),
            createdAt: new Date().toISOString(),
            browserInitialized: false
        };

        await this.storage.save(profile);

        return {
            ...profile,
            directory: this.storage.getProfilePath(profile.id)
        };
    }

    async getProfile(id) {
        const profile = await this.storage.get(id);

        return {
            ...profile,
            directory: this.storage.getProfilePath(id)
        };
    }

    async listProfiles() {
        return this.storage.list();
    }

    async getStatus() {
        const total = await this.storage.count();

        return {
            targetProfileCount: this.config.profileCount,
            totalProfiles: total,
            missingProfiles: Math.max(
                0,
                this.config.profileCount - total
            ),
            profileDirectory: this.config.profileDirectory
        };
    }
}

module.exports = ProfileManager;
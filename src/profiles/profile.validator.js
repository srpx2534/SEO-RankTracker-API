function validateProfileId(id) {
    if (
        typeof id !== "string" ||
        !/^profile_[a-f0-9-]{36}$/.test(id)
    ) {
        throw new Error("Gecersiz profil ID");
    }

    return id;
}

function validateProfile(profile) {
    if (!profile || typeof profile !== "object") {
        throw new Error("Gecersiz profil");
    }

    validateProfileId(profile.id);

    if (
        typeof profile.createdAt !== "string" ||
        !Number.isFinite(Date.parse(profile.createdAt))
    ) {
        throw new Error("Gecersiz olusturma tarihi");
    }

    return true;
}

module.exports = {
    validateProfileId,
    validateProfile
};
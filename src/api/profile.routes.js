"use strict";

const createAuthMiddleware = require(
    "../middleware/auth.middleware"
);

const {
    ApiError
} = require("../middleware/error.middleware");

const {
    parsePagination,
    successResponse
} = require("../utils/helpers");

const PROFILE_ID_PATTERN =
    /^profile_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function publicProfile(profile) {

    if (
        !profile ||
        typeof profile.id !== "string" ||
        !PROFILE_ID_PATTERN.test(profile.id)
    ) {

        throw new ApiError(500);
    }

    return {

        id: profile.id,

        createdAt: profile.createdAt ?? null,

        browserInitialized:
            profile.browserInitialized === true
    };
}

function publicStatus(status) {

    const total = status.totalProfiles;

    const target =

        status.targetProfiles ??
        status.targetProfileCount ??
        status.profileCount ??
        null;

    if (
        !Number.isSafeInteger(total) ||
        total < 0
    ) {

        throw new ApiError(500);
    }

    if (
        target !== null &&
        (
            !Number.isSafeInteger(target) ||
            target < 0
        )
    ) {

        throw new ApiError(500);
    }

    return {

        totalProfiles: total,

        targetProfiles: target,

        remainingProfiles: target === null

            ? null

            : Math.max(0, target - total),

        progressPercent: target > 0

            ? Number(
                (total / target * 100).toFixed(2)
            )

            : null
    };
}

async function profileRoutes(app, options = {}) {

    const profileManager = options.profileManager;

    if (
        !profileManager ||
        typeof profileManager.listProfiles !== "function" ||
        typeof profileManager.getProfile !== "function" ||
        typeof profileManager.getStatus !== "function"
    ) {

        throw new TypeError(
            "Valid profile manager is required."
        );
    }

    const authenticate = createAuthMiddleware({

        apiKey: options.apiKey
    });

    app.addHook("onRequest", authenticate);

    app.get("/api/profiles", {

        schema: {

            querystring: {

                type: "object",

                properties: {

                    offset: {

                        type: "integer",

                        minimum: 0,

                        maximum: Number.MAX_SAFE_INTEGER,

                        default: 0
                    },

                    limit: {

                        type: "integer",

                        minimum: 1,

                        maximum: 1000,

                        default: 100
                    }
                }
            }
        }

    }, async request => {

        const pagination = parsePagination({

            offset: request.query.offset,

            limit: request.query.limit
        });

        const profiles =
            await profileManager.listProfiles();

        if (!Array.isArray(profiles)) {

            throw new ApiError(500);
        }

        const sorted = [...profiles].sort(

            (first, second) =>

                String(first.id).localeCompare(
                    String(second.id)
                )
        );

        const items = sorted

            .slice(

                pagination.offset,

                pagination.offset + pagination.limit
            )

            .map(publicProfile);

        return successResponse({

            items,

            pagination: {

                offset: pagination.offset,

                limit: pagination.limit,

                total: profiles.length,

                returned: items.length,

                hasMore:

                    pagination.offset + items.length <
                    profiles.length
            }

        }, request.id);
    });

    app.get("/api/profiles/status", async request => {

        const status =
            await profileManager.getStatus();

        return successResponse(

            publicStatus(status),

            request.id
        );
    });

    app.get("/api/profiles/:id", {

        schema: {

            params: {

                type: "object",

                required: ["id"],

                properties: {

                    id: {

                        type: "string",

                        pattern:
                            PROFILE_ID_PATTERN.source
                    }
                }
            }
        }

    }, async request => {

        let profile;

        try {

            profile = await profileManager.getProfile(
                request.params.id
            );

        } catch (error) {

            if (error?.code === "ENOENT") {

                throw new ApiError(404);
            }

            throw error;
        }

        if (!profile) {

            throw new ApiError(404);
        }

        return successResponse(

            publicProfile(profile),

            request.id
        );
    });
}

module.exports = profileRoutes;
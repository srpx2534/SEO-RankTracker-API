"use strict";

const {
    createHash,
    timingSafeEqual
} = require("node:crypto");

function hashKey(value) {

    return createHash("sha256")
        .update(value, "utf8")
        .digest();
}

function createAuthMiddleware(options = {}) {

    const apiKey = options.apiKey;

    if (
        typeof apiKey !== "string" ||
        apiKey.trim().length === 0
    ) {

        throw new Error(
            "API key configuration is required."
        );
    }

    const expectedHash = hashKey(apiKey);

    return async function authenticate(
        request,
        reply
    ) {

        const suppliedKey =
            request.headers["x-api-key"];

        if (
            typeof suppliedKey !== "string" ||
            suppliedKey.trim().length === 0 ||
            suppliedKey.length > 4096
        ) {

            return reply.code(401).send({

                success: false,

                error: {

                    code: "UNAUTHORIZED",

                    message: "Valid API key required."
                }
            });
        }

        const suppliedHash =
            hashKey(suppliedKey);

        if (
            !timingSafeEqual(
                expectedHash,
                suppliedHash
            )
        ) {

            return reply.code(401).send({

                success: false,

                error: {

                    code: "UNAUTHORIZED",

                    message: "Valid API key required."
                }
            });
        }
    };
}

module.exports = createAuthMiddleware;
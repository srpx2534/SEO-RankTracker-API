"use strict";

const ERROR_TYPES = Object.freeze({

    400: Object.freeze({
        code: "BAD_REQUEST",
        message: "Invalid request."
    }),

    401: Object.freeze({
        code: "UNAUTHORIZED",
        message: "Authentication required."
    }),

    403: Object.freeze({
        code: "FORBIDDEN",
        message: "Access forbidden."
    }),

    404: Object.freeze({
        code: "NOT_FOUND",
        message: "Requested resource not found."
    }),

    405: Object.freeze({
        code: "METHOD_NOT_ALLOWED",
        message: "HTTP method not allowed."
    }),

    409: Object.freeze({
        code: "CONFLICT",
        message: "Request conflicts with current state."
    }),

    413: Object.freeze({
        code: "PAYLOAD_TOO_LARGE",
        message: "Request payload is too large."
    }),

    415: Object.freeze({
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "Unsupported content type."
    }),

    422: Object.freeze({
        code: "VALIDATION_ERROR",
        message: "Request validation failed."
    }),

    429: Object.freeze({
        code: "RATE_LIMITED",
        message: "Too many requests."
    }),

    500: Object.freeze({
        code: "INTERNAL_ERROR",
        message: "An internal server error occurred."
    }),

    502: Object.freeze({
        code: "BAD_GATEWAY",
        message: "Upstream service error."
    }),

    503: Object.freeze({
        code: "SERVICE_UNAVAILABLE",
        message: "Service temporarily unavailable."
    }),

    504: Object.freeze({
        code: "GATEWAY_TIMEOUT",
        message: "Upstream service timed out."
    })
});

class ApiError extends Error {

    constructor(statusCode = 500) {

        if (
            !Number.isInteger(statusCode) ||
            !Object.hasOwn(ERROR_TYPES, statusCode)
        ) {

            throw new RangeError(
                "Unsupported API error status."
            );
        }

        const definition = ERROR_TYPES[statusCode];

        super(definition.message);

        this.name = "ApiError";

        this.statusCode = statusCode;

        this.code = definition.code;
    }
}

function normalizeError(error) {

    if (Array.isArray(error?.validation)) {

        return {
            statusCode: 422,
            ...ERROR_TYPES[422]
        };
    }

    const suppliedStatus = error?.statusCode;

    const statusCode =

        Number.isInteger(suppliedStatus) &&

        Object.hasOwn(ERROR_TYPES, suppliedStatus)

            ? suppliedStatus

            : 500;

    return {

        statusCode,

        ...ERROR_TYPES[statusCode]
    };
}

function buildErrorResponse(error, requestId) {

    const normalized = normalizeError(error);

    return {

        statusCode: normalized.statusCode,

        body: {

            success: false,

            error: {

                code: normalized.code,

                message: normalized.message
            },

            requestId: requestId ?? null
        }
    };
}

function errorHandler(error, request, reply) {

    const response = buildErrorResponse(

        error,

        request.id
    );

    if (response.statusCode >= 500) {

        request.log.error({

            requestId: request.id,

            statusCode: response.statusCode,

            errorCode: response.body.error.code

        }, "API request failed");
    }

    return reply

        .code(response.statusCode)

        .send(response.body);
}

function notFoundHandler(request, reply) {

    const response = buildErrorResponse(

        new ApiError(404),

        request.id
    );

    return reply

        .code(response.statusCode)

        .send(response.body);
}

function registerErrorMiddleware(app) {

    if (
        !app ||
        typeof app.setErrorHandler !== "function" ||
        typeof app.setNotFoundHandler !== "function"
    ) {

        throw new TypeError(
            "Valid Fastify instance is required."
        );
    }

    app.setErrorHandler(errorHandler);

    app.setNotFoundHandler(notFoundHandler);

    return app;
}

module.exports = {

    ApiError,

    ERROR_TYPES,

    normalizeError,

    buildErrorResponse,

    errorHandler,

    notFoundHandler,

    registerErrorMiddleware
};
"use strict";

const pino = require("pino");

const config = require(
    "../config/server.config"
);

const LOG_LEVELS = Object.freeze([

    "trace",
    "debug",
    "info",
    "warn",
    "error",
    "fatal",
    "silent"
]);

const SENSITIVE_FIELDS = new Set([

    "password",
    "passwd",
    "apikey",
    "xapikey",
    "authorization",
    "proxyauthorization",
    "proxy",
    "proxyurl",
    "proxyconfig",
    "proxycredentials",
    "username",
    "token",
    "accesstoken",
    "refreshtoken",
    "servicetoken",
    "servicekey",
    "bablosoftservicekey",
    "secret",
    "clientsecret",
    "cookie",
    "cookies",
    "setcookie",
    "headers",
    "credentials",
    "fingerprint",
    "sessionid",
    "sessiontoken",
    "privatekey",
    "connectionstring"
]);

function normalizeFieldName(value) {

    return value
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
}

function sanitizeLogData(value) {

    const visited = new WeakSet();

    function visit(input, depth = 0) {

        if (depth > 10) {

            return "[MAX_DEPTH]";
        }

        if (input === null) {
            return null;
        }

        if (input instanceof Error) {

            return {
                type: "Error",
                message: "[ERROR_DETAILS_HIDDEN]"
            };
        }

        if (typeof input === "bigint") {

            return input.toString();
        }

        if (typeof input === "string") {

            if (
                /(?:https?|socks[45]?):\/\/[^\s/@]+:[^\s/@]+@/i.test(input) ||
                /(?:password|api[_-]?key|token|secret|authorization)\s*[:=]/i.test(input) ||
                /\bBearer\s+\S+/i.test(input)
            ) {

                return "[REDACTED]";
            }

            return input.length > 4096

                ? input.slice(0, 4096) + "[TRUNCATED]"

                : input;
        }

        if (
            typeof input === "number" ||
            typeof input === "boolean"
        ) {

            return input;
        }

        if (typeof input !== "object") {

            return "[UNSUPPORTED_VALUE]";
        }

        if (visited.has(input)) {

            return "[CIRCULAR]";
        }

        visited.add(input);

        if (Array.isArray(input)) {

            return input
                .slice(0, 100)
                .map(item => visit(item, depth + 1));
        }

        const output = Object.create(null);

        const entries = Object.entries(
            Object.getOwnPropertyDescriptors(input)
        ).slice(0, 100);

        for (const [key, descriptor] of entries) {

            if (!descriptor.enumerable) {
                continue;
            }

            if (
                SENSITIVE_FIELDS.has(
                    normalizeFieldName(key)
                )
            ) {

                output[key] = "[REDACTED]";

                continue;
            }

            if (!Object.hasOwn(descriptor, "value")) {

                output[key] = "[ACCESSOR_HIDDEN]";

                continue;
            }

            output[key] = visit(
                descriptor.value,
                depth + 1
            );
        }

        return output;
    }

    return visit(value);
}

function createLogger(options = {}) {

    const level = options.level ?? config.logLevel;

    if (!LOG_LEVELS.includes(level)) {

        throw new RangeError(
            "Invalid log level."
        );
    }

    const destination =
        options.destination ?? process.stdout;

    const rawLogger = pino({

        level,

        base: {

            service: "seo-ranktracker-api",

            pid: process.pid
        },

        timestamp: pino.stdTimeFunctions.isoTime

    }, destination);

    function wrap(instance) {

        const logger = {

            get level() {

                return instance.level;
            },

            child(moduleName) {

                if (
                    typeof moduleName !== "string" ||
                    !/^[a-zA-Z0-9_.-]{1,64}$/.test(moduleName)
                ) {

                    throw new TypeError(
                        "Invalid logger module name."
                    );
                }

                return wrap(

                    instance.child({

                        module: moduleName
                    })
                );
            }
        };

        for (const logLevel of LOG_LEVELS) {

            if (logLevel === "silent") {
                continue;
            }

            logger[logLevel] = function (
                event,
                data = {}
            ) {

                if (
                    typeof event !== "string" ||
                    !/^[A-Z][A-Z0-9_.-]{0,79}$/.test(event)
                ) {

                    throw new TypeError(
                        "Invalid log event identifier."
                    );
                }

                if (!instance.isLevelEnabled(logLevel)) {

                    return;
                }

                instance[logLevel]({

                    event,

                    data: sanitizeLogData(data)

                }, event);
            };
        }

        return Object.freeze(logger);
    }

    return wrap(rawLogger);
}

const logger = createLogger();

module.exports = {

    logger,

    createLogger,

    sanitizeLogData,

    LOG_LEVELS
};
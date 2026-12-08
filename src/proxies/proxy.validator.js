"use strict";

const { isIP } = require("node:net");

const SUPPORTED_PROTOCOLS = Object.freeze([
    "http",
    "https",
    "socks4",
    "socks5"
]);

function validateProtocol(protocol = "http") {

    if (typeof protocol !== "string") {
        throw new Error("Invalid proxy protocol.");
    }

    const value = protocol.trim().toLowerCase();

    if (!SUPPORTED_PROTOCOLS.includes(value)) {
        throw new Error("Unsupported proxy protocol.");
    }

    return value;
}

function validateHost(host) {

    if (typeof host !== "string" || !host.trim()) {
        throw new Error("Proxy host is required.");
    }

    const value = host.trim().toLowerCase();

    if (isIP(value) === 4) {
        return value;
    }

    if (/^[\d.]+$/.test(value)) {
        throw new Error("Invalid proxy IP address.");
    }

    const pattern =
        /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

    if (!pattern.test(value)) {
        throw new Error("Invalid proxy hostname.");
    }

    return value;
}

function parseProxy(value, protocol = "http") {

    if (typeof value !== "string" || !value.trim()) {
        throw new Error("Proxy configuration is required.");
    }

    if (/[\r\n\0]/.test(value)) {
        throw new Error("Invalid proxy characters.");
    }

    const parts = value
    .replace(/^([^:]+):(\d+)@/, "$1:$2:")
    .split(":");

    if (parts.length < 4) {
        throw new Error(
            "Invalid proxy format. Expected host:port:username:password."
        );
    }

    const host = validateHost(parts[0]);

    const portValue = parts[1].trim();

    if (!/^\d+$/.test(portValue)) {
        throw new Error("Invalid proxy port.");
    }

    const port = Number(portValue);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error("Invalid proxy port.");
    }

    const username = parts[2];

    const password = parts.slice(3).join(":");

    if (!username.trim() || !password.trim()) {
        throw new Error("Proxy credentials are required.");
    }

    return Object.freeze({

        protocol: validateProtocol(protocol),

        host,

        port,

        username,

        password
    });
}

function parseProxyList(values, protocol = "http") {

    if (!Array.isArray(values)) {
        throw new Error("Proxy list must be an array.");
    }

    const normalizedProtocol =
        validateProtocol(protocol);

    const proxies = [];
    const errors = [];
    const seen = new Set();

    values.forEach((value, index) => {

        try {

            const proxy = parseProxy(
                value,
                normalizedProtocol
            );

            const key = JSON.stringify([
                proxy.protocol,
                proxy.host,
                proxy.port,
                proxy.username,
                proxy.password
            ]);

            if (seen.has(key)) {

                errors.push({
                    index,
                    error: "Duplicate proxy configuration."
                });

                return;
            }

            seen.add(key);

            proxies.push(proxy);

        } catch (error) {

            errors.push({
                index,
                error: error.message
            });
        }
    });

    return {

        total: values.length,

        valid: proxies.length,

        invalid: errors.length,

        proxies,

        errors
    };
}

function buildProxyUrl(proxy, includeCredentials = false) {

    let credentials = "";

    if (includeCredentials) {

        credentials =
            `${encodeURIComponent(proxy.username)}:` +
            `${encodeURIComponent(proxy.password)}@`;
    }

    return (
        `${proxy.protocol}://` +
        `${credentials}${proxy.host}:${proxy.port}`
    );
}

function sanitizeProxy(proxy) {

    return {

        protocol: proxy.protocol,

        host: proxy.host,

        port: proxy.port,

        authenticated: Boolean(
            proxy.username && proxy.password
        ),

        username: "[HIDDEN]",

        password: "[HIDDEN]",

        url: buildProxyUrl(proxy)
    };
}

module.exports = {

    SUPPORTED_PROTOCOLS,

    validateProtocol,

    validateHost,

    parseProxy,

    parseProxyList,

    buildProxyUrl,

    sanitizeProxy
};
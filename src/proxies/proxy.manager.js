"use strict";

const { randomUUID } = require("node:crypto");

const { loadProxyConfig } = require(
    "../config/proxy.config"
);

const {
    parseProxyList,
    validateProtocol,
    sanitizeProxy
} = require("./proxy.validator");

class ProxyManager {

    constructor(options = {}) {

        this.enabled = false;
        this.protocol = "http";

        this.proxies = new Map();
        this.errors = [];

        this.createdAt = new Date().toISOString();
        this.loadedAt = null;

        if (options.config) {
            this.load(options.config);
        }
    }

    initialize() {

        return this.load(loadProxyConfig());
    }

    load(config) {

        if (
            !config ||
            typeof config !== "object" ||
            Array.isArray(config)
        ) {
            throw new Error("Invalid proxy configuration.");
        }

        if (typeof config.enabled !== "boolean") {
            throw new Error("Invalid proxy enabled value.");
        }

        const protocol = validateProtocol(
            config.protocol ?? "http"
        );

        const parsed = parseProxyList(
            config.proxies,
            protocol
        );

        const entries = new Map();

        for (const proxy of parsed.proxies) {

            const id = `proxy_${randomUUID()}`;

            entries.set(id, {

                id,

                config: proxy,

                enabled: true,

                createdAt: new Date().toISOString(),

                lastCheckedAt: null,

                connectionStatus: "UNTESTED",

                metrics: {

                    totalChecks: 0,

                    successfulChecks: 0,

                    failedChecks: 0,

                    lastResponseMs: null
                }
            });
        }

        this.enabled = config.enabled;
        this.protocol = protocol;
        this.proxies = entries;
        this.errors = parsed.errors;
        this.loadedAt = new Date().toISOString();

        return this.getStatus();
    }

    getEntry(proxyId) {

        const entry = this.proxies.get(proxyId);

        if (!entry) {
            throw new Error("Proxy not found.");
        }

        return entry;
    }

    getConnectionConfig(proxyId) {

        if (!this.enabled) {
            throw new Error("Proxy system is disabled.");
        }

        const entry = this.getEntry(proxyId);

        if (!entry.enabled) {
            throw new Error("Proxy is disabled.");
        }

        return Object.freeze({
            ...entry.config
        });
    }

    setEnabled(enabled) {

        if (typeof enabled !== "boolean") {
            throw new Error("Invalid enabled value.");
        }

        this.enabled = enabled;

        return this.getStatus();
    }

    setProxyEnabled(proxyId, enabled) {

        if (typeof enabled !== "boolean") {
            throw new Error("Invalid enabled value.");
        }

        const entry = this.getEntry(proxyId);

        entry.enabled = enabled;

        return this.getProxy(proxyId);
    }

    recordConnectionResult(proxyId, result) {

        const entry = this.getEntry(proxyId);

        if (
            !result ||
            typeof result.success !== "boolean"
        ) {
            throw new Error("Invalid connection result.");
        }

        const responseMs =
            result.responseMs ?? null;

        if (
            responseMs !== null &&
            (
                !Number.isFinite(responseMs) ||
                responseMs < 0
            )
        ) {
            throw new Error("Invalid response time.");
        }

        entry.metrics.totalChecks++;

        if (result.success) {

            entry.metrics.successfulChecks++;

            entry.connectionStatus = "HEALTHY";

        } else {

            entry.metrics.failedChecks++;

            entry.connectionStatus = "FAILED";
        }

        entry.metrics.lastResponseMs = responseMs;

        entry.lastCheckedAt =
            new Date().toISOString();

        return this.getProxy(proxyId);
    }

    getProxy(proxyId) {

        const entry = this.getEntry(proxyId);

        return {

            id: entry.id,

            ...sanitizeProxy(entry.config),

            enabled: entry.enabled,

            connectionStatus:
                entry.connectionStatus,

            createdAt: entry.createdAt,

            lastCheckedAt:
                entry.lastCheckedAt,

            metrics: {
                ...entry.metrics
            }
        };
    }

    listProxies() {

        return Array.from(
            this.proxies.keys(),
            id => this.getProxy(id)
        );
    }

    getStatus() {

        const proxies = this.listProxies();

        const enabledProxies = proxies.filter(
            proxy => proxy.enabled
        ).length;

        const metrics = proxies.reduce(

            (result, proxy) => {

                result.totalChecks +=
                    proxy.metrics.totalChecks;

                result.successfulChecks +=
                    proxy.metrics.successfulChecks;

                result.failedChecks +=
                    proxy.metrics.failedChecks;

                return result;
            },

            {
                totalChecks: 0,
                successfulChecks: 0,
                failedChecks: 0
            }
        );

        return {

            enabled: this.enabled,

            protocol: this.protocol,

            totalConfigured:
                proxies.length + this.errors.length,

            totalProxies: proxies.length,

            invalidProxies: this.errors.length,

            enabledProxies,

            disabledProxies:
                proxies.length - enabledProxies,

            healthyProxies: proxies.filter(
                proxy =>
                    proxy.connectionStatus === "HEALTHY"
            ).length,

            failedProxies: proxies.filter(
                proxy =>
                    proxy.connectionStatus === "FAILED"
            ).length,

            untestedProxies: proxies.filter(
                proxy =>
                    proxy.connectionStatus === "UNTESTED"
            ).length,

            metrics,

            errors: this.errors.map(
                error => ({ ...error })
            ),

            createdAt: this.createdAt,

            loadedAt: this.loadedAt
        };
    }
}

module.exports = ProxyManager;
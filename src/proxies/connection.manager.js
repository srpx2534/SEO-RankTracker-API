"use strict";

const ProxyManager = require("./proxy.manager");

const CONNECTION_MODES = Object.freeze({
    DIRECT: "DIRECT",
    PROXY: "PROXY"
});

class ConnectionManager {

    constructor(options = {}) {

        this.proxyManager =
            options.proxyManager ?? new ProxyManager();

        this.initialized = false;
    }

    initialize() {

        this.proxyManager.initialize();

        this.initialized = true;

        return this.getStatus();
    }

    ensureInitialized() {

        if (!this.initialized) {

            throw new Error(
                "Connection manager is not initialized."
            );
        }
    }

    getMode() {

        this.ensureInitialized();

        const status = this.proxyManager.getStatus();

        if (!status.enabled) {
            return CONNECTION_MODES.DIRECT;
        }

        if (status.totalConfigured === 0) {
            return CONNECTION_MODES.DIRECT;
        }

        if (status.invalidProxies > 0) {

            throw new Error(
                "Invalid proxy configuration."
            );
        }

        if (status.enabledProxies === 0) {

            throw new Error(
                "No enabled proxy available."
            );
        }

        return CONNECTION_MODES.PROXY;
    }

    resolveConnection(proxyId = null) {

        const mode = this.getMode();

        if (mode === CONNECTION_MODES.DIRECT) {

            if (proxyId !== null) {

                throw new Error(
                    "Proxy requested in direct mode."
                );
            }

            return Object.freeze({

                mode: CONNECTION_MODES.DIRECT,

                proxyId: null,

                proxy: null
            });
        }

        if (!proxyId) {

            throw new Error(
                "Proxy identifier is required."
            );
        }

        const proxy =
            this.proxyManager.getConnectionConfig(
                proxyId
            );

        return Object.freeze({

            mode: CONNECTION_MODES.PROXY,

            proxyId,

            proxy
        });
    }

    getStatus() {

        this.ensureInitialized();

        const proxyStatus =
            this.proxyManager.getStatus();

        let mode = null;
        let error = null;

        try {

            mode = this.getMode();

        } catch (exception) {

            error = exception.message;
        }

        return {

            initialized: this.initialized,

            mode,

            ready: error === null,

            error,

            proxyEnabled: proxyStatus.enabled,

            configuredProxies:
                proxyStatus.totalConfigured,

            validProxies:
                proxyStatus.totalProxies,

            invalidProxies:
                proxyStatus.invalidProxies,

            enabledProxies:
                proxyStatus.enabledProxies
        };
    }
}

ConnectionManager.MODES = CONNECTION_MODES;

module.exports = ConnectionManager;
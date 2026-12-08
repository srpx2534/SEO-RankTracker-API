const fs = require("fs");
const path = require("path");

const configPath = path.resolve(
    __dirname,
    "../../proxies.json"
);

function loadProxyConfig() {
    const config = JSON.parse(
        fs.readFileSync(configPath, "utf8")
            .replace(/^\uFEFF/, "")
    );

    if (!Array.isArray(config.proxies)) {
        throw new Error("Gecersiz proxy listesi");
    }

    return {
        enabled: config.enabled === true,
        protocol: config.protocol ?? "http",
        proxies: config.proxies
    };
}

module.exports = {
    loadProxyConfig
};
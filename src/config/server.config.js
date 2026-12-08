const path = require("path");

require("dotenv").config({
    path: path.resolve(__dirname, "../../.env"),
    quiet: true
});

const port = Number(process.env.API_PORT || 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Gecersiz API_PORT");
}

module.exports = Object.freeze({
    environment: process.env.NODE_ENV || "development",
    host: process.env.API_HOST || "127.0.0.1",
    port,
    apiKey: process.env.API_KEY || "",
    logLevel: process.env.LOG_LEVEL || "info"
});
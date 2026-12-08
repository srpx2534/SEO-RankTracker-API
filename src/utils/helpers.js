"use strict";

const os = require("node:os");

const { randomUUID } = require("node:crypto");

const { domainToASCII } = require("node:url");

const { isIP } = require("node:net");

const { performance } = require("node:perf_hooks");

function createId(prefix = "id") {

    if (
        typeof prefix !== "string" ||
        !/^[a-z][a-z0-9_]{0,31}$/.test(prefix)
    ) {

        throw new TypeError(
            "Invalid identifier prefix."
        );
    }

    return `${prefix}_${randomUUID()}`;
}

function roundNumber(value, digits = 2) {

    if (
        !Number.isFinite(value) ||
        !Number.isInteger(digits) ||
        digits < 0 ||
        digits > 10
    ) {

        throw new RangeError(
            "Invalid numeric value."
        );
    }

    return Number(value.toFixed(digits));
}

function bytesToMB(bytes) {

    if (
        !Number.isFinite(bytes) ||
        bytes < 0
    ) {

        throw new RangeError(
            "Invalid byte value."
        );
    }

    return roundNumber(
        bytes / 1024 / 1024
    );
}

function createTimer() {

    const startedAt = performance.now();

    return Object.freeze({

        elapsedMs() {

            return Math.max(

                0,

                Math.round(
                    performance.now() - startedAt
                )
            );
        }
    });
}

function getMemoryStatus() {

    const total = os.totalmem();

    const free = os.freemem();

    const used = Math.max(0, total - free);

    const processMemory = process.memoryUsage();

    return {

        totalMB: bytesToMB(total),

        freeMB: bytesToMB(free),

        usedMB: bytesToMB(used),

        usagePercent: total > 0

            ? roundNumber(used / total * 100)

            : null,

        process: {

            rssMB: bytesToMB(processMemory.rss),

            heapTotalMB:
                bytesToMB(processMemory.heapTotal),

            heapUsedMB:
                bytesToMB(processMemory.heapUsed),

            externalMB:
                bytesToMB(processMemory.external)
        }
    };
}

function getCpuSnapshot() {

    const cpus = os.cpus();

    let idle = 0;

    let total = 0;

    for (const cpu of cpus) {

        idle += cpu.times.idle;

        total += Object.values(
            cpu.times
        ).reduce((sum, value) => sum + value, 0);
    }

    return {

        idle,

        total,

        logicalCpus: cpus.length,

        capturedAt: new Date().toISOString()
    };
}

function calculateCpuUsage(before, after) {

    for (const snapshot of [before, after]) {

        if (
            !snapshot ||
            !Number.isFinite(snapshot.idle) ||
            !Number.isFinite(snapshot.total) ||
            snapshot.idle < 0 ||
            snapshot.total < snapshot.idle
        ) {

            throw new TypeError(
                "Invalid CPU snapshot."
            );
        }
    }

    const total = after.total - before.total;

    const idle = after.idle - before.idle;

    if (
        total <= 0 ||
        idle < 0 ||
        idle > total
    ) {

        return null;
    }

    return roundNumber(

        (1 - idle / total) * 100
    );
}

function getSystemStatus() {

    return {

        platform: os.platform(),

        architecture: os.arch(),

        nodeVersion: process.version,

        logicalCpus: os.cpus().length,

        cpuModel: os.cpus()[0]?.model ?? null,

        systemUptimeSeconds:
            Math.floor(os.uptime()),

        processUptimeSeconds:
            Math.floor(process.uptime()),

        memory: getMemoryStatus(),

        timestamp: new Date().toISOString()
    };
}

function normalizeDomain(value) {

    if (
        typeof value !== "string" ||
        value.trim().length === 0 ||
        value.length > 2048
    ) {

        throw new TypeError(
            "Invalid domain."
        );
    }

    const input = value.trim();

    if (/[\s\\/?#@:%]/u.test(input)) {

        throw new Error(
            "Invalid domain format."
        );
    }

    const domain = domainToASCII(

        input
            .toLowerCase()
            .replace(/\.$/, "")
    );

    const pattern =

        /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

    if (
        !domain ||
        !pattern.test(domain) ||
        isIP(domain) !== 0
    ) {

        throw new Error(
            "Invalid domain format."
        );
    }

    return domain;
}

function matchesDomain(
    candidate,
    target,
    options = {}
) {

    const candidateDomain =
        normalizeDomain(candidate);

    const targetDomain =
        normalizeDomain(target);

    if (candidateDomain === targetDomain) {

        return true;
    }

    return options.includeSubdomains === true &&

        candidateDomain.endsWith(
            "." + targetDomain
        );
}

function parsePagination(options = {}) {

    const maxLimit = options.maxLimit ?? 1000;

    const defaultLimit = options.defaultLimit ?? 100;

    const offset = options.offset ?? 0;

    const limit = options.limit ?? defaultLimit;

    if (
        !Number.isSafeInteger(maxLimit) ||
        maxLimit < 1 ||
        !Number.isSafeInteger(defaultLimit) ||
        defaultLimit < 1 ||
        defaultLimit > maxLimit ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > maxLimit
    ) {

        throw new RangeError(
            "Invalid pagination."
        );
    }

    return Object.freeze({

        offset,

        limit
    });
}

function successResponse(
    data = null,
    requestId = null
) {

    return {

        success: true,

        data,

        requestId
    };
}

module.exports = {

    createId,

    roundNumber,

    bytesToMB,

    createTimer,

    getMemoryStatus,

    getCpuSnapshot,

    calculateCpuUsage,

    getSystemStatus,

    normalizeDomain,

    matchesDomain,

    parsePagination,

    successResponse
};
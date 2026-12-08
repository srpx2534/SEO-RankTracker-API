// STAGE_11_8_3
"use strict";

const {
    setTimeout: sleep
} = require("node:timers/promises");

const {
    createSearchBudget
} = require("../search/search.budget");

const RETRYABLE_CODES = new Set([

    "ETIMEDOUT",

    "ECONNRESET",

    "ECONNREFUSED",

    "EAI_AGAIN",

    "ENETUNREACH",

    "EHOSTUNREACH"
]);

const RETRYABLE_HTTP_STATUS = new Set([
    408,

    502,

    503,

    504
]);

class QueueRetry {

    constructor(options = {}) {

        this.maxAttempts =
            options.maxAttempts ?? 3;

        this.baseDelayMs =
            options.baseDelayMs ?? 1000;

        this.maxDelayMs =
            options.maxDelayMs ?? 30000;

        this.sleep =
            options.sleep ?? sleep;

        if (
            !Number.isSafeInteger(this.maxAttempts) ||
            this.maxAttempts < 1 ||
            this.maxAttempts > 10
        ) {

            throw new RangeError(
                "Invalid maximum attempts."
            );
        }

        if (
            !Number.isSafeInteger(this.baseDelayMs) ||
            this.baseDelayMs < 0
        ) {

            throw new RangeError(
                "Invalid base delay."
            );
        }

        if (
            !Number.isSafeInteger(this.maxDelayMs) ||
            this.maxDelayMs < this.baseDelayMs ||
            this.maxDelayMs > 2147483647
        ) {

            throw new RangeError(
                "Invalid maximum delay."
            );
        }

        if (typeof this.sleep !== "function") {

            throw new TypeError(
                "Invalid sleep function."
            );
        }
    }

    classifyError(error) {

        const code =

            typeof error?.code === "string"

                ? error.code.toUpperCase()

                : null;

        const message =

            error instanceof Error

                ? error.message

                : typeof error?.message === "string"

                    ? error.message

                    : String(error ?? "Unknown error");

        const httpStatus =

            error?.statusCode ??

            error?.status ??

            error?.response?.status ??

            null;

        const blocked =

            code === "CAPTCHA" ||

            code === "ACCESS_DENIED" ||

            code === "RATE_LIMITED" ||
            code === "CONSENT_REQUIRED" ||

            /\bcaptcha\b|unusual traffic/i.test(message) ||

            [401, 403, 407, 429, 451].includes(httpStatus);

        if (blocked) {

            return {

                retryable: false,

                category: "ACCESS_RESTRICTED",

                code,

                httpStatus
            };
        }

        if (httpStatus !== null) {

            return {

                retryable:
                    RETRYABLE_HTTP_STATUS.has(httpStatus),

                category:
                    RETRYABLE_HTTP_STATUS.has(httpStatus)

                        ? "TEMPORARY_HTTP_ERROR"

                        : "HTTP_ERROR",

                code,

                httpStatus
            };
        }

        if (RETRYABLE_CODES.has(code)) {

            return {

                retryable: true,

                category: "NETWORK_ERROR",

                code,

                httpStatus
            };
        }

        if (
            error?.name === "TimeoutError" ||
            code === "TIMEOUT"
        ) {

            return {

                retryable: true,

                category: "TIMEOUT",

                code,

                httpStatus
            };
        }

        return {

            retryable: false,

            category: "UNKNOWN_ERROR",

            code,

            httpStatus
        };
    }

    getDelayMs(failedAttempt) {

        if (
            !Number.isSafeInteger(failedAttempt) ||
            failedAttempt < 1
        ) {

            throw new RangeError(
                "Invalid attempt number."
            );
        }

        if (this.baseDelayMs === 0) {
            return 0;
        }

        return Math.min(

            this.maxDelayMs,

            this.baseDelayMs *
            Math.pow(2, failedAttempt - 1)
        );
    }

    async execute(handler, payload, context = {}) {

        if (typeof handler !== "function") {

            throw new TypeError(
                "Task handler is required."
            );
        }

        const startedAt = Date.now();

        const budget = payload?.type === "SEO_SEARCH"
            ? createSearchBudget({
                totalMs: 60000,
                minimumOperationMs: 1000
            })
            : null;

        const history = [];

        function assertBudget() {

            if (budget && !budget.checkOperation().allowed) {

                throw Object.assign(
                    new Error("Search time budget exhausted."),
                    {
                        code: "SEARCH_BUDGET_EXHAUSTED"
                    }
                );
            }
        }

        for (
            let attempt = 1;
            attempt <= this.maxAttempts;
            attempt++
        ) {

            try {

                assertBudget();

                const result = await handler(

                    payload,

                    Object.freeze({

                        ...context,

                        retryAttempt: attempt,

                        maxAttempts: this.maxAttempts
                    })
                );

                return {

                    result,

                    retry: {

                        attempts: attempt,

                        retries: attempt - 1,

                        durationMs:
                            Date.now() - startedAt,

                        history
                    }
                };

            } catch (error) {

                const classification =
                    this.classifyError(error);

                const eligible =
                    classification.retryable &&
                    attempt < this.maxAttempts;

                const proposedDelayMs = eligible
                    ? this.getDelayMs(attempt)
                    : 0;

                const budgetAllowsRetry =
                    !budget ||
                    (
                        eligible &&
                        proposedDelayMs <= 599000 &&
                        budget.checkOperation(
                            proposedDelayMs + 1000
                        ).allowed
                    );

                const canRetry =
                    eligible && budgetAllowsRetry;

                const delayMs = canRetry
                    ? proposedDelayMs
                    : 0;

                history.push({

                    attempt,

                    ...classification,

                    willRetry: canRetry,

                    delayMs
                });

                if (!canRetry) {

                    const failure = new Error(

                        `Task failed: ${classification.category}`
                    );

                    failure.name = "QueueRetryError";

                    failure.code = classification.category;

                    failure.retry = {

                        attempts: attempt,

                        retries: attempt - 1,

                        exhausted:

                            classification.retryable &&

                            attempt >= this.maxAttempts,

                        durationMs:
                            Date.now() - startedAt,

                        history
                    };

                    throw failure;
                }

                await this.sleep(delayMs);
            }
        }

        throw new Error(
            "Unexpected retry execution state."
        );
    }

    wrap(handler) {

        if (typeof handler !== "function") {

            throw new TypeError(
                "Task handler is required."
            );
        }

        return (payload, context) =>

            this.execute(
                handler,
                payload,
                context
            );
    }
}

module.exports = QueueRetry;
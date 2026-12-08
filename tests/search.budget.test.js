"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const {
    createSearchBudget,
    DEFAULT_TOTAL_MS,
    MAX_TOTAL_MS,
    MIN_OPERATION_MS
} = require("../src/search/search.budget");

let passed = 0;
let total = 0;

function test(name, operation) {

    total++;

    try {

        operation();

        passed++;

        console.log(`[OK] ${name}`);

    } catch (error) {

        console.error(`[FAIL] ${name}: ${error.message}`);

        process.exitCode = 1;
    }
}

function fixture(options = {}) {

    let now = 10000;

    const budget = createSearchBudget({
        totalMs: 60000,
        minimumOperationMs: 1000,
        ...options,
        clock: () => now
    });

    return {
        budget,
        advance: ms => { now += ms; },
        set: value => { now = value; }
    };
}

test("Default total budget", () => {
    assert.equal(DEFAULT_TOTAL_MS, 60000);
    assert.equal(
        createSearchBudget().snapshot().totalMs,
        60000
    );
});

test("Maximum total budget", () => {
    assert.equal(MAX_TOTAL_MS, 600000);
});

test("Default minimum operation budget", () => {
    assert.equal(MIN_OPERATION_MS, 1000);
});

test("Initial remaining budget", () => {
    assert.equal(
        fixture().budget.snapshot().remainingMs,
        60000
    );
});

test("Initial elapsed time", () => {
    assert.equal(
        fixture().budget.snapshot().elapsedMs,
        0
    );
});

test("Elapsed time calculation", () => {

    const f = fixture();

    f.advance(1500);

    assert.equal(f.budget.snapshot().elapsedMs, 1500);
    assert.equal(f.budget.snapshot().remainingMs, 58500);
});

test("Conservative fractional time rounding", () => {

    const f = fixture();

    f.advance(0.25);

    assert.equal(f.budget.snapshot().elapsedMs, 1);
    assert.equal(f.budget.snapshot().remainingMs, 59999);
});

test("Exact expiration", () => {

    const f = fixture();

    f.advance(60000);

    assert.equal(f.budget.snapshot().expired, true);
    assert.equal(f.budget.snapshot().remainingMs, 0);
});

test("Expired budget cannot become negative", () => {

    const f = fixture();

    f.advance(120000);

    assert.equal(f.budget.snapshot().remainingMs, 0);
});

test("Operation allowed with sufficient budget", () => {

    assert.equal(
        fixture().budget.checkOperation().allowed,
        true
    );
});

test("Exact minimum budget boundary", () => {

    const f = fixture();

    f.advance(59000);

    assert.equal(f.budget.checkOperation().allowed, true);
});

test("Below minimum budget", () => {

    const f = fixture();

    f.advance(59001);

    assert.equal(f.budget.checkOperation().allowed, false);
});

test("Requested operation exceeds budget", () => {

    assert.equal(
        fixture().budget.checkOperation(60001).allowed,
        false
    );
});

test("Requested time cannot bypass minimum", () => {

    const f = fixture();

    f.advance(59500);

    assert.equal(f.budget.checkOperation(1).allowed, false);
});

test("Cancellation blocks operation", () => {

    const f = fixture();

    f.budget.cancel();

    assert.equal(f.budget.checkOperation().allowed, false);
    assert.equal(f.budget.snapshot().cancelled, true);
});

test("Cancellation is idempotent", () => {

    const f = fixture();

    f.budget.cancel();

    assert.equal(f.budget.cancel().cancelled, true);
});

test("Cancelled budget remains cancelled", () => {

    const f = fixture();

    f.budget.cancel();
    f.advance(500);

    assert.equal(f.budget.snapshot().cancelled, true);
});

test("Expired operation reason", () => {

    const f = fixture();

    f.advance(60000);

    assert.equal(
        f.budget.checkOperation().reason,
        "BUDGET_EXPIRED"
    );
});

test("Insufficient operation reason", () => {

    const f = fixture();

    f.advance(59500);

    assert.equal(
        f.budget.checkOperation().reason,
        "INSUFFICIENT_BUDGET"
    );
});

test("Cancelled operation reason", () => {

    const f = fixture();

    f.budget.cancel();

    assert.equal(
        f.budget.checkOperation().reason,
        "OPERATION_CANCELLED"
    );
});

test("Available operation reason", () => {

    assert.equal(
        fixture().budget.checkOperation().reason,
        "BUDGET_AVAILABLE"
    );
});

test("Budget object is immutable", () => {

    assert.ok(Object.isFrozen(fixture().budget));
});

test("Snapshot is immutable", () => {

    assert.ok(
        Object.isFrozen(fixture().budget.snapshot())
    );
});

test("Decision is immutable", () => {

    assert.ok(
        Object.isFrozen(fixture().budget.checkOperation())
    );
});

test("Independent task budgets", () => {

    const a = fixture();
    const b = fixture();

    a.advance(5000);
    a.budget.cancel();

    assert.equal(b.budget.snapshot().remainingMs, 60000);
    assert.equal(b.budget.snapshot().cancelled, false);
});

test("Maximum valid custom budget", () => {

    const f = fixture({ totalMs: 600000 });

    assert.equal(f.budget.snapshot().remainingMs, 600000);
});

test("Minimum valid custom budget", () => {

    const f = fixture({
        totalMs: 1,
        minimumOperationMs: 1
    });

    assert.equal(f.budget.checkOperation().allowed, true);
});

test("Custom minimum operation budget", () => {

    const f = fixture({
        minimumOperationMs: 5000
    });

    f.advance(56000);

    assert.equal(f.budget.checkOperation().allowed, false);
});

for (const value of [
    0, -1, 600001, 1.5, NaN, Infinity, "60000"
]) {

    test(`Invalid total budget: ${String(value)}`, () => {

        assert.throws(() => {
            createSearchBudget({ totalMs: value });
        });
    });
}

for (const value of [
    0, -1, 60001, 1.5, NaN, Infinity, "1000"
]) {

    test(`Invalid minimum budget: ${String(value)}`, () => {

        assert.throws(() => {
            createSearchBudget({
                minimumOperationMs: value
            });
        });
    });
}

for (const value of [
    0, -1, 600001, 1.5, NaN, Infinity, "1000"
]) {

    test(`Invalid operation time: ${String(value)}`, () => {

        assert.throws(() => {
            fixture().budget.checkOperation(value);
        });
    });
}

for (const value of [
    NaN, Infinity, -1, "10000"
]) {

    test(`Invalid clock value: ${String(value)}`, () => {

        assert.throws(() => {
            createSearchBudget({
                clock: () => value
            });
        });
    });
}

test("Clock regression rejected", () => {

    const f = fixture();

    f.advance(1000);
    f.budget.snapshot();

    f.advance(-500);

    assert.throws(() => f.budget.snapshot());
});

test("Invalid clock function rejected", () => {

    assert.throws(() => {
        createSearchBudget({ clock: "invalid" });
    });
});

test("Unknown option rejected", () => {

    assert.throws(() => {
        createSearchBudget({ unknown: true });
    });
});

test("Invalid options rejected", () => {

    for (const value of [null, [], 123, "invalid"]) {
        assert.throws(() => createSearchBudget(value));
    }
});

test("Snapshot does not reset elapsed time", () => {

    const f = fixture();

    f.advance(1000);
    f.budget.snapshot();

    f.advance(2000);

    assert.equal(f.budget.snapshot().elapsedMs, 3000);
});

test("Budget expiry does not imply cancellation", () => {

    const f = fixture();

    f.advance(60000);

    const state = f.budget.snapshot();

    assert.equal(state.expired, true);
    assert.equal(state.cancelled, false);
});

const capacityStarted = performance.now();

let allowed = 0;
let denied = 0;
let invalidDecisions = 0;

test("100000 independent budget evaluations", () => {

    for (let i = 0; i < 100000; i++) {

        const f = fixture();

        const shouldAllow = i % 2 === 0;

        f.advance(shouldAllow ? 1000 : 60000);

        const result = f.budget.checkOperation();

        if (result.allowed) {
            allowed++;
        } else {
            denied++;
        }

        if (result.allowed !== shouldAllow) {
            invalidDecisions++;
        }
    }

    assert.equal(allowed, 50000);
    assert.equal(denied, 50000);
    assert.equal(invalidDecisions, 0);
});

console.log("CAPACITY_JSON=" + JSON.stringify({
    evaluations: 100000,
    allowed,
    denied,
    invalidDecisions,
    durationMs: Number(
        (performance.now() - capacityStarted).toFixed(3)
    )
}));

console.log(`TEST_RESULT=${passed}/${total}`);

if (passed !== total) {
    process.exitCode = 1;
}
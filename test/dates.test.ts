import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, addYears, formatDay, formatTimestamp, isValidDay, splitRange } from "../src/dates.ts";

describe("isValidDay", () => {
  it("accepts real dates only", () => {
    assert.equal(isValidDay("2024-02-29"), true);
    assert.equal(isValidDay("2026-02-29"), false);
    assert.equal(isValidDay("2026-13-01"), false);
    assert.equal(isValidDay("2026-1-01"), false);
    assert.equal(isValidDay("01.02.2026"), false);
  });
});

describe("formatDay", () => {
  it("returns the booking day of MoneyMoney's noon-UTC dates", () => {
    assert.equal(formatDay(new Date("2026-03-01T12:00:00Z")), "2026-03-01");
    assert.equal(formatDay(new Date("2026-12-31T12:00:00Z")), "2026-12-31");
  });
});

describe("formatTimestamp", () => {
  it("formats local time with offset", () => {
    assert.match(formatTimestamp(new Date("2026-10-20T07:30:00Z")), /^2026-10-2\dT\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  });
});

describe("addDays / addYears", () => {
  it("does calendar arithmetic", () => {
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
    assert.equal(addDays("2024-12-31", 1), "2025-01-01");
    assert.equal(addYears("2026-10-20", -1), "2025-10-20");
    assert.equal(addYears("2024-02-29", 1), "2025-03-01");
  });
});

describe("splitRange", () => {
  it("keeps a range of up to a year in one window", () => {
    assert.deepEqual(splitRange({ from: "2025-10-20", to: "2026-10-20" }), [
      { from: "2025-10-21", to: "2026-10-20" },
      { from: "2025-10-20", to: "2025-10-20" },
    ]);
    assert.deepEqual(splitRange({ from: "2026-01-01", to: "2026-03-31" }), [{ from: "2026-01-01", to: "2026-03-31" }]);
  });

  it("splits long ranges into gapless yearly windows, newest first", () => {
    const windows = splitRange({ from: "2016-01-01", to: "2026-10-20" });
    assert.equal(windows.length, 11);
    assert.deepEqual(windows[0], { from: "2025-10-21", to: "2026-10-20" });
    assert.deepEqual(windows.at(-1), { from: "2016-01-01", to: "2016-10-20" });
    for (let i = 1; i < windows.length; i++) {
      assert.equal(addDays(windows[i]!.to, 1), windows[i - 1]!.from);
    }
  });

  it("returns a single day and nothing for an empty range", () => {
    assert.deepEqual(splitRange({ from: "2026-05-05", to: "2026-05-05" }), [{ from: "2026-05-05", to: "2026-05-05" }]);
    assert.deepEqual(splitRange({ from: "2026-05-06", to: "2026-05-05" }), []);
  });
});

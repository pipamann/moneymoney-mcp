import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  addYears,
  daysIn,
  formatDay,
  formatTimestamp,
  isValidDay,
  localDay,
  windowEndingOn,
  yearsBefore,
} from "../src/dates.ts";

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

describe("windowEndingOn / daysIn", () => {
  it("covers one year back from the end day, not before the floor", () => {
    assert.deepEqual(windowEndingOn("2026-10-20", 1, "2000-01-01"), { from: "2025-10-21", to: "2026-10-20" });
    assert.deepEqual(windowEndingOn("2026-10-20", 4, "2024-01-01"), { from: "2024-01-01", to: "2026-10-20" });
    assert.deepEqual(windowEndingOn("2024-02-29", 1, "2000-01-01"), { from: "2023-03-01", to: "2024-02-29" });
  });

  it("leaves no gap between consecutive windows around February 29", () => {
    assert.equal(yearsBefore("2024-02-29", 1), "2023-03-01");
    assert.equal(yearsBefore("2025-02-28", 1), "2024-03-01");
    assert.equal(addDays(yearsBefore("2025-02-28", 1), -1), "2024-02-29", "the next window ends on the leap day");
  });

  it("counts both ends", () => {
    assert.equal(daysIn({ from: "2026-05-05", to: "2026-05-05" }), 1);
    assert.equal(daysIn({ from: "2024-01-01", to: "2024-12-31" }), 366);
  });
});

describe("localDay", () => {
  it("uses the Mac's time zone, so just after midnight it is already the new day", () => {
    const saved = process.env.TZ;
    process.env.TZ = "Europe/Berlin";
    try {
      assert.equal(localDay(new Date("2026-10-19T23:30:00Z")), "2026-10-20");
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });
});

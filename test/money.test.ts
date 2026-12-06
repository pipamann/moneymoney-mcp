import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fromUnits, sumByCurrency, toUnits } from "../src/money.ts";

describe("toUnits", () => {
  it("gives opposite amounts opposite units, so they cancel", () => {
    assert.deepEqual(
      sumByCurrency([
        ["EUR", 34000000.02],
        ["EUR", -34000000.02],
      ]),
      [["EUR", 0]],
    );
    for (let i = 0; i < 20_000; i++) {
      const cents = Math.floor(Math.random() * 1e11);
      const amount = cents / 100;
      assert.equal(toUnits(amount), BigInt(cents) * 1_000_000n, String(amount));
      assert.equal(toUnits(-amount), -toUnits(amount), String(amount));
    }
  });

  it("keeps the eight decimals of Bitcoin and rounds float noise away", () => {
    assert.equal(toUnits(0.12345678), 12345678n);
    assert.equal(toUnits(842984749.57), 84298474957000000n, "not the binary value 842984749.57000005");
    assert.equal(toUnits(0.1 + 0.2), 30000000n);
    assert.equal(toUnits(1.5e-7), 15n, "written as 1.5e-7");
    assert.equal(toUnits(1e-9), 0n);
    assert.equal(toUnits(-1e-9), 0n);
    assert.equal(toUnits(2e21), 2n * 10n ** 29n, "written as 2e+21");
    assert.throws(() => toUnits(Number.NaN), RangeError);
  });
});

describe("fromUnits", () => {
  it("returns the float closest to the exact amount", () => {
    assert.equal(fromUnits(1570904000000n), 15709.04);
    assert.equal(fromUnits(-5n), -0.00000005);
    assert.equal(fromUnits(0n), 0);
    assert.equal(fromUnits(12345678912345678912n), 123456789123.45679);
  });
});

describe("sumByCurrency", () => {
  it("adds up exactly, per currency, in the order the currencies appear", () => {
    const amounts: [string, number][] = Array.from({ length: 1000 }, (_, i) => [i % 2 ? "USD" : "EUR", 15.71]);
    amounts.push(["BTC", 0.00000001], ["BTC", 0.12345678]);
    assert.deepEqual(sumByCurrency(amounts), [
      ["EUR", 7855],
      ["USD", 7855],
      ["BTC", 0.12345679],
    ]);
  });
});

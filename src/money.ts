/** Round to cents, for amounts that must be whole cents such as a transfer. */
export function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/** MoneyMoney's amounts have at most 8 decimals (Bitcoin). */
const DECIMALS = 8;
const UNITS_PER_ONE = 10n ** BigInt(DECIMALS);

const DECIMAL_TEXT = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

/**
 * An amount as a whole number of 10^-8 units. Sums of these are exact, where
 * adding up thousands of floats ends in noise like 15709.04000002.
 *
 * It converts the shortest decimal text that reads back as the float, the
 * "842984749.57" MoneyMoney wrote. amount * 10^8 and toFixed(8) see the binary
 * value 842984749.57000005 instead, and the product even rounds 34000000.02 and
 * -34000000.02 to units that do not cancel. Only the magnitude is converted, so
 * x and -x always give opposite units.
 */
export function toUnits(amount: number): bigint {
  const match = DECIMAL_TEXT.exec(String(Math.abs(amount)));
  if (!match) throw new RangeError(`Not a finite amount: ${amount}`);
  const [, int, fraction = "", exponent = "0"] = match;
  const digits = BigInt(int! + fraction);
  // The text stands for digits * 10^-(fraction.length - exponent); units are 10^-8.
  const shift = DECIMALS - fraction.length + Number(exponent);
  let units: bigint;
  if (shift >= 0) units = digits * 10n ** BigInt(shift);
  else {
    // More than eight decimals, as in 0.1 + 0.2 = 0.30000000000000004: round half up.
    const divisor = 10n ** BigInt(-shift);
    units = (digits + divisor / 2n) / divisor;
  }
  return amount < 0 ? -units : units;
}

/** Back from units, through the decimal text, so the result is the float closest to the exact sum. */
export function fromUnits(units: bigint): number {
  const sign = units < 0n ? "-" : "";
  const abs = units < 0n ? -units : units;
  return Number(`${sign}${abs / UNITS_PER_ONE}.${(abs % UNITS_PER_ONE).toString().padStart(DECIMALS, "0")}`);
}

/** Exact sums per currency, in the order the currencies first appear. */
export function sumByCurrency(amounts: Iterable<readonly [currency: string, amount: number]>): [string, number][] {
  const units = new Map<string, bigint>();
  for (const [currency, amount] of amounts) units.set(currency, (units.get(currency) ?? 0n) + toUnits(amount));
  return [...units].map(([currency, total]) => [currency, fromUnits(total)]);
}

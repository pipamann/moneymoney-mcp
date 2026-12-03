import * as z from "zod";

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** True for a real calendar date in YYYY-MM-DD form. */
export function isValidDay(value: string): boolean {
  const match = DAY_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export const daySchema = z
  .string()
  .regex(DAY_RE, "Expected a date in YYYY-MM-DD format")
  .refine(isValidDay, "Expected a real date in YYYY-MM-DD format");

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Date-only fields (booking and value dates) arrive as noon UTC of the day,
 * so the UTC calendar date is the booking day in every time zone.
 */
export function formatDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Timestamps (refresh times, price times) in local time with offset, e.g. 2026-10-20T14:03+02:00. */
export function formatTimestamp(value: Date): string {
  const offset = -value.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` +
    `T${pad(value.getHours())}:${pad(value.getMinutes())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** Today's date on this Mac. */
export function localDay(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function toUtc(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return fromUtc(toUtc(day) + days * DAY_MS);
}

/** Same calendar day `years` later (Feb 29 becomes Mar 1 in non-leap years). */
export function addYears(day: string, years: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return fromUtc(Date.UTC(y + years, m - 1, d));
}

/** Inclusive range of booking dates, both YYYY-MM-DD. */
export interface DayRange {
  from: string;
  to: string;
}

/** First day of the `years` years that end on `end` (inclusive). */
export function yearsBefore(end: string, years: number): string {
  // Step past the end first: going back from Feb 29 would otherwise land on Mar 1 and skip a day.
  return addYears(addDays(end, 1), -years);
}

/** The window of `years` years that ends on `end` (inclusive) and does not start before `floor`. */
export function windowEndingOn(end: string, years: number, floor: string): DayRange {
  const start = yearsBefore(end, years);
  return { from: start > floor ? start : floor, to: end };
}

/** Number of days from `from` to `to`, counting both. */
export function daysIn(range: DayRange): number {
  return Math.round((toUtc(range.to) - toUtc(range.from)) / DAY_MS) + 1;
}

import { parse, type PlistValue } from "plist";
import { PlistParseError } from "./errors.ts";

export type { PlistValue };

/**
 * Parse an XML plist string into a JavaScript value.
 */
export function parsePlist(xml: string): PlistValue {
  try {
    return parse(xml);
  } catch (e) {
    throw new PlistParseError(e instanceof Error ? e.message : "Invalid XML plist");
  }
}

/** A plist dictionary, or undefined for anything else. */
export function asDict(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof Uint8Array)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The array stored under `key` of a plist dictionary, e.g. `transactions` or `portfolio`. */
export function dictArray(value: unknown, key: string): Record<string, unknown>[] {
  const list = asDict(value)?.[key];
  if (!Array.isArray(list)) {
    throw new PlistParseError(`expected a dictionary with a "${key}" list`);
  }
  return dicts(list);
}

/** A top-level plist array of dictionaries, as returned by `export accounts` and `export categories`. */
export function topArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new PlistParseError("expected a list");
  return dicts(value);
}

function dicts(list: unknown[]): Record<string, unknown>[] {
  return list.flatMap((item) => {
    const dict = asDict(item);
    return dict ? [dict] : [];
  });
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function date(value: unknown): Date | undefined {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value : undefined;
}

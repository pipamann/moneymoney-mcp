import { MoneyMoneyError } from "./errors.ts";

export type PlistValue = string | number | boolean | Date | Uint8Array | PlistValue[] | { [key: string]: PlistValue };

// One token per match: CDATA, a comment, a declaration or doctype, a tag (closing
// slash, the whole name, self-closing slash) or text. Sticky, so nothing is skipped unread.
const TOKEN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([A-Za-z]+)(?=[\s/>])[^>]*?(\/?)>|([^<]+)/y;
const ENTITY = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(ENTITY, (_, name: string | undefined, dec: string | undefined, hex: string | undefined) =>
    name ? NAMED[name]! : String.fromCodePoint(dec ? Number(dec) : parseInt(hex!, 16)),
  );
}

type Container =
  | { tag: "dict"; value: Record<string, PlistValue>; key?: string }
  | { tag: "array"; value: PlistValue[] };

/** Elements that hold text rather than other elements. */
const LEAVES = new Set(["key", "string", "real", "integer", "date", "data", "true", "false"]);

/**
 * Parse the XML property lists MoneyMoney returns. A plain tokenizer instead of
 * an XML DOM: one year of transactions parses in about 0.1 s with 24 MB of heap,
 * against 1 s and 700 MB for the DOM-based `plist` package.
 */
function parseXml(xml: string): PlistValue {
  const stack: Container[] = [];
  let leaf: string | undefined;
  let text = "";
  let root: PlistValue | undefined;
  let done = false;

  const add = (value: PlistValue) => {
    const top = stack[stack.length - 1];
    if (!top) {
      if (done) throw new Error("more than one root value");
      root = value;
      done = true;
    } else if (top.tag === "array") {
      top.value.push(value);
    } else {
      if (top.key === undefined) throw new Error("dict value without a key");
      top.value[top.key] = value;
      top.key = undefined;
    }
  };

  /** Store the leaf element that just closed, from the text collected inside it. */
  const finish = (tag: string): void => {
    switch (tag) {
      case "key": {
        const top = stack[stack.length - 1];
        if (top?.tag !== "dict") throw new Error("key outside a dict");
        if (top.key !== undefined) throw new Error(`key "${top.key}" without a value`);
        // Assigning it would replace the dictionary's prototype instead of adding an entry.
        if (text === "__proto__") throw new Error("__proto__ is not allowed as a key");
        top.key = text;
        return;
      }
      case "string":
        add(text);
        return;
      case "real":
      case "integer":
      case "date":
        // Like Apple's own parser: an empty amount or date is a broken document, not 0 or a gap.
        if (text.trim() === "") throw new Error(`empty <${tag}>`);
        add(tag === "date" ? new Date(text) : Number(text));
        return;
      case "data":
        add(new Uint8Array(Buffer.from(text.replace(/\s+/g, ""), "base64")));
        return;
      case "true":
        add(true);
        return;
      case "false":
        add(false);
        return;
    }
  };

  const open = (tag: string) => {
    if (tag === "dict") stack.push({ tag, value: {} });
    else if (tag === "array") stack.push({ tag, value: [] });
    else if (LEAVES.has(tag)) {
      leaf = tag;
      text = "";
    } else throw new Error(`unknown element <${tag}>`);
  };

  const close = (tag: string) => {
    if (leaf !== undefined) {
      if (tag !== leaf) throw new Error(`unexpected </${tag}> inside <${leaf}>`);
      leaf = undefined;
      finish(tag);
      return;
    }
    const top = stack.pop();
    if (top?.tag !== tag) throw new Error(`unbalanced </${tag}>`);
    if (top.tag === "dict" && top.key !== undefined) throw new Error(`key "${top.key}" without a value`);
    add(top.value);
  };

  // Everything sits in one <plist> element; without its end tag the response was cut off.
  let wrapper: "before" | "open" | "closed" = "before";

  for (let pos = 0; pos < xml.length; pos = TOKEN.lastIndex) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(xml);
    if (!m) throw new Error(`stray "<" at offset ${pos}`);
    const [, cdata, slash, tag, selfClose, chars] = m;
    if (cdata !== undefined || chars !== undefined) {
      // CDATA is literal; only plain text carries entities.
      if (leaf !== undefined) text += cdata ?? decode(chars!);
      continue;
    }
    if (tag === undefined) continue;
    if (leaf !== undefined && !(slash && tag === leaf)) throw new Error(`unexpected <${slash}${tag}> inside <${leaf}>`);
    if (tag === "plist") {
      if (!slash && wrapper === "before") wrapper = selfClose ? "closed" : "open";
      else if (slash && wrapper === "open" && stack.length === 0) wrapper = "closed";
      else throw new Error(`misplaced <${slash}plist>`);
      continue;
    }
    if (wrapper !== "open") throw new Error(`<${slash}${tag}> outside <plist>`);
    if (slash) close(tag);
    else {
      // <data/> is <data></data>, <true></true> is <true/>: one path for both spellings.
      open(tag);
      if (selfClose) close(tag);
    }
  }
  if (!done || wrapper !== "closed") throw new Error("incomplete property list");
  return root!;
}

/** Parse an XML plist string into a JavaScript value. */
export function parsePlist(xml: string): PlistValue {
  try {
    // As in any XML parser, line breaks become \n before parsing; a written &#13; stays \r.
    return parseXml(xml.includes("\r") ? xml.replace(/\r\n?/g, "\n") : xml);
  } catch (e) {
    throw new MoneyMoneyError(
      "PLIST_PARSE_ERROR",
      `Failed to parse MoneyMoney's response: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

/** A plist dictionary, or undefined for anything else. */
export function asDict(value: unknown): Record<string, unknown> | undefined {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof Uint8Array)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The array stored under `key` of a plist dictionary, e.g. `transactions` or `portfolio`. */
export function dictArray(value: unknown, key: string): Record<string, unknown>[] {
  const list = asDict(value)?.[key];
  if (!Array.isArray(list)) {
    throw new MoneyMoneyError("PLIST_PARSE_ERROR", `Unexpected MoneyMoney response: no "${key}" list.`);
  }
  return dicts(list);
}

/** A top-level plist array of dictionaries, as returned by `export accounts` and `export categories`. */
export function topArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value))
    throw new MoneyMoneyError("PLIST_PARSE_ERROR", "Unexpected MoneyMoney response: not a list.");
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

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { build } from "plist";
import { parsePlist } from "../src/plist.ts";

const doc = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${body}</plist>`;

describe("parsePlist", () => {
  it("reads what the plist package writes", () => {
    const value = {
      name: "Müller & Söhne <GmbH>",
      amount: -49.9,
      id: 7,
      booked: true,
      checkmark: false,
      bookingDate: new Date("2026-10-01T12:00:00Z"),
      icon: Buffer.from([1, 2, 3]),
      balance: [[1234.5, "EUR"]],
      attributes: {},
      tags: [],
      empty: "",
    };
    const parsed = parsePlist(build(value)) as Record<string, unknown>;
    assert.equal(parsed.name, value.name);
    assert.equal(parsed.amount, -49.9);
    assert.equal(parsed.id, 7);
    assert.equal(parsed.booked, true);
    assert.equal(parsed.checkmark, false);
    assert.deepEqual(parsed.bookingDate, value.bookingDate);
    assert.deepEqual([...(parsed.icon as Uint8Array)], [1, 2, 3]);
    assert.deepEqual(parsed.balance, [[1234.5, "EUR"]]);
    assert.deepEqual(parsed.attributes, {});
    assert.deepEqual(parsed.tags, []);
    assert.equal(parsed.empty, "");
  });

  it("keeps CDATA literally and skips comments", () => {
    const parsed = parsePlist(
      doc(
        "<!-- a > b --><array><string><![CDATA[Invoice A & B <x>]]></string><string>a &amp; <![CDATA[&amp;]]></string></array>",
      ),
    );
    assert.deepEqual(parsed, ["Invoice A & B <x>", "a & &amp;"]);
  });

  it("treats empty and self-closing elements alike", () => {
    const parsed = parsePlist(
      doc("<array><data/><data></data><true></true><false></false><string/><dict/><array></array></array>"),
    ) as unknown[];
    assert.deepEqual([...(parsed[0] as Uint8Array)], []);
    assert.deepEqual([...(parsed[1] as Uint8Array)], []);
    assert.deepEqual(parsed.slice(2, 7), [true, false, "", {}, []]);
    assert.deepEqual(parsePlist(doc("<dict><key/><string>x</string></dict>")), { "": "x" });
  });

  it("reads every line break as \\n, like any XML parser, but keeps a written &#13;", () => {
    const parsed = parsePlist(
      doc("<array><string>a\r\nb\rc\nd&#13;e</string><string><![CDATA[x\r\ny]]></string></array>"),
    );
    assert.deepEqual(parsed, ["a\nb\nc\nd\re", "x\ny"]);
  });

  it("refuses __proto__ as a key", () => {
    assert.throws(() => parsePlist(doc("<dict><key>__proto__</key><dict><key>booked</key><true/></dict></dict>")), {
      code: "PLIST_PARSE_ERROR",
      message: /__proto__/,
    });
  });

  it("reports broken documents instead of guessing", () => {
    for (const body of [
      "<dict><string>x</string></dict>",
      "<array><string>x</array>",
      "<array></dict>",
      "<string>a</string><string>b</string>",
      "<array><foo/></array>",
      "<array><true123/></array>",
      "<dict><key>amount</key><real/></dict>",
      "<array><integer> </integer></array>",
      "<array><date></date></array>",
      "<array><stringx>a</stringx></array>",
      "<array><string>1<2</string></array>",
      "<dict><key>a</key></dict>",
      "<dict><key>amount</key><key>currency</key><string>EUR</string></dict>",
      "<dict>",
      "",
    ]) {
      assert.throws(() => parsePlist(doc(body)), { code: "PLIST_PARSE_ERROR" }, body);
    }
  });

  it("insists on one complete <plist> element, so a cut-off answer is no empty list", () => {
    for (const xml of [
      '<plist version="1.0"><array/>',
      "<array/>",
      `${doc("<array/>")}<array/>`,
      doc("<plist><array/></plist>"),
    ]) {
      assert.throws(() => parsePlist(xml), { code: "PLIST_PARSE_ERROR" }, xml);
    }
    assert.deepEqual(parsePlist(doc("<array/>")), []);
  });
});

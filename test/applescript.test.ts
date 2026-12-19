import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCommand, classifyError, extractErrorMessage, runAppleScript } from "../src/applescript.ts";

const NASTY = [
  'Quote " and backslash \\',
  'x” & (do shell script "id") & “y',
  "line1\nline2",
  "-s",
  "--",
  "",
  "Größe € ½",
];

describe("buildCommand", () => {
  it("passes every string as an argument and never puts it into the script", () => {
    for (const value of NASTY) {
      const { script, args } = buildCommand(
        "export transactions",
        [
          ["from account", value],
          ["from date", "2026-01-01"],
        ],
        'as "plist"',
      );
      assert.deepEqual(args, [value, "2026-01-01"]);
      assert.equal(
        script,
        'on run argv\ntell application "MoneyMoney" to export transactions from account (item 1 of argv) from date (item 2 of argv) as "plist"\nend run',
      );
    }
  });

  it("leaves out undefined parameters and keeps argument numbering", () => {
    const { script, args } = buildCommand("export transactions", [
      ["from account", undefined],
      ["from category", "Miete"],
      ["from date", "2026-01-01"],
    ]);
    assert.match(script, /from category \(item 1 of argv\) from date \(item 2 of argv\)/);
    assert.doesNotMatch(script, /from account/);
    assert.deepEqual(args, ["Miete", "2026-01-01"]);
  });

  it("writes numbers as plain literals and rejects anything else", () => {
    assert.match(buildCommand("create bank transfer", [["amount", 12.5]]).script, / amount 12\.5\n/);
    assert.throws(() => buildCommand("create bank transfer", [["amount", Number.NaN]]));
    assert.throws(() => buildCommand("create bank transfer", [["amount", 1e21]]));
  });
});

describe("runAppleScript cancellation", () => {
  it("does not start a command whose request was already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(runAppleScript("on run argv\nreturn 1\nend run", [], controller.signal), {
      code: "CANCELLED",
    });
  });
});

describe("runAppleScript", { skip: process.platform !== "darwin" && "needs macOS" }, () => {
  it("hands arguments to the script unchanged", async () => {
    const script = 'on run argv\nset AppleScript\'s text item delimiters to "|"\nreturn argv as text\nend run';
    const out = await runAppleScript(script, NASTY);
    assert.equal(out.replace(/\n$/, ""), NASTY.join("|"));
  });
});

describe("extractErrorMessage", () => {
  it("strips position, prefix and error number", () => {
    assert.equal(
      extractErrorMessage("33:123: execution error: MoneyMoney got an error: Account zz does not exist. (-2720)\n"),
      "Account zz does not exist.",
    );
  });
});

describe("classifyError", () => {
  const failed = { code: 1, killed: false };

  it("recognizes the locked database, also with a German system language", () => {
    const e = classifyError(failed, "33:48: execution error: MoneyMoney got an error: Locked database. (-2720)");
    assert.equal(e.code, "DATABASE_LOCKED");
    const de = classifyError(
      failed,
      "33:48: execution error: „MoneyMoney“ hat einen Fehler erhalten: Locked database. (-2720)",
    );
    assert.equal(de.code, "DATABASE_LOCKED");
  });

  it("does not mistake an account named 'Locked' for a locked database", () => {
    const e = classifyError(
      failed,
      "33:48: execution error: MoneyMoney got an error: Account Locked savings does not exist. (-2720)",
    );
    assert.equal(e.code, "APPLESCRIPT_ERROR");
    assert.equal(e.message, "Account Locked savings does not exist.");
  });

  it("recognizes missing automation permission", () => {
    const e = classifyError(failed, "execution error: Not authorized to send Apple events to MoneyMoney. (-1743)");
    assert.equal(e.code, "AUTOMATION_DENIED");
  });

  it("recognizes AppleScript switched off in MoneyMoney, also with a German system language", () => {
    // Seen with MoneyMoney 3.0.2. -2720 is also the number for "Locked database.", so only the text tells them apart.
    const text =
      "AppleScript access is disabled. It can be allowed in the settings of MoneyMoney under Security. (-2720)";
    const e = classifyError(failed, `33:50: execution error: MoneyMoney got an error: ${text}`);
    assert.equal(e.code, "APPLESCRIPT_DISABLED");
    assert.match(e.message, /Settings > Security/);
    const de = classifyError(failed, `33:48: execution error: „MoneyMoney“ hat einen Fehler erhalten: ${text}`);
    assert.equal(de.code, "APPLESCRIPT_DISABLED");
  });

  it("recognizes a quit app and a missing app", () => {
    assert.equal(classifyError(failed, "execution error: Application isn’t running. (-600)").code, "APP_NOT_RUNNING");
    assert.equal(
      classifyError(failed, "38:53: syntax error: A identifier can’t go after this identifier. (-2740)").code,
      "APP_NOT_FOUND",
    );
  });

  it("maps AppleScript's own Apple Event timeout to TIMEOUT", () => {
    assert.equal(
      classifyError(failed, "execution error: MoneyMoney got an error: AppleEvent timed out. (-1712)").code,
      "TIMEOUT",
    );
  });

  it("maps buffer overflow, timeout and missing osascript", () => {
    assert.equal(
      classifyError({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", killed: true }, "").code,
      "RESULT_TOO_LARGE",
    );
    assert.equal(classifyError({ code: null, killed: true }, "").code, "TIMEOUT");
    assert.equal(classifyError({ code: "ENOENT", killed: false }, "").code, "UNSUPPORTED_PLATFORM");
    assert.equal(classifyError({ code: "ABORT_ERR", killed: true }, "").code, "CANCELLED");
  });
});

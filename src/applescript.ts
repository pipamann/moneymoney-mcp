import { execFile, type ExecFileException } from "node:child_process";
import { MoneyMoneyError } from "./errors.ts";

const OSASCRIPT = "/usr/bin/osascript";
/**
 * MoneyMoney answers one Apple Event at a time, for every app and session on the
 * Mac, so a request may first wait for someone else's export. Two minutes is also
 * AppleScript's own limit for one Apple Event (error -1712).
 */
const TIMEOUT_MS = 120_000;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/**
 * Runs an AppleScript `on run argv` script with the given arguments and
 * returns stdout. Injected into the tools so tests can fake MoneyMoney.
 */
export type ScriptRunner = (script: string, args: readonly string[], signal?: AbortSignal) => Promise<string>;

/** A MoneyMoney command: fixed script source plus the values it reads from argv. */
export interface MoneyMoneyCommand {
  script: string;
  args: string[];
}

/**
 * Parameter of a MoneyMoney command. Strings are passed to osascript as
 * arguments and never become part of the script source, so no value can
 * change what the script does. Numbers are written as literals after a
 * strict format check. Undefined values are left out.
 */
export type CommandParam = readonly [keyword: string, value: string | number | undefined];

function numberLiteral(value: number): string {
  const text = String(value);
  if (!Number.isFinite(value) || !/^-?\d+(\.\d+)?$/.test(text)) {
    throw new MoneyMoneyError("APPLESCRIPT_ERROR", `Refusing to pass ${text} to MoneyMoney as a number.`);
  }
  return text;
}

/**
 * Build `tell application "MoneyMoney" to <verb> <keyword> (item n of argv) ...`.
 * `verb`, the keywords and `suffix` must be constants from this code base.
 */
export function buildCommand(
  verb: string,
  params: readonly CommandParam[] = [],
  suffix?: string,
): MoneyMoneyCommand {
  const parts = [verb];
  const args: string[] = [];
  for (const [keyword, value] of params) {
    if (value === undefined) continue;
    if (typeof value === "number") {
      parts.push(`${keyword} ${numberLiteral(value)}`);
    } else {
      args.push(value);
      parts.push(`${keyword} (item ${args.length} of argv)`);
    }
  }
  if (suffix) parts.push(suffix);
  const script = [
    "on run argv",
    `tell application "MoneyMoney" to ${parts.join(" ")}`,
    "end run",
  ].join("\n");
  return { script, args };
}

/**
 * Pull MoneyMoney's own message out of osascript's stderr, e.g.
 * `33:123: execution error: MoneyMoney got an error: Account X does not exist. (-2720)`.
 */
export function extractErrorMessage(stderr: string): string {
  const message = stderr
    .trim()
    .replace(/^\d+:\d+: /, "")
    .replace(/^(?:execution|syntax) error: /, "")
    // "MoneyMoney got an error: ", or localized like "„MoneyMoney“ hat einen Fehler erhalten: "
    .replace(/^[^:\n]*MoneyMoney[^:\n]*: /, "")
    .replace(/ \(-?\d+\)$/, "")
    .trim();
  return message || "Unknown AppleScript error";
}

/**
 * Turn a failed osascript run into a typed error. The checks on stderr use
 * AppleScript error numbers where they exist, because the texts are localized.
 */
export function classifyError(
  error: Pick<ExecFileException, "code" | "killed">,
  stderr: string,
): MoneyMoneyError {
  if (error.code === "ENOENT") return new MoneyMoneyError("UNSUPPORTED_PLATFORM");
  if (error.code === "ABORT_ERR") return new MoneyMoneyError("CANCELLED");
  // Checked before `killed`: Node also kills the child when the buffer overflows.
  if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return new MoneyMoneyError("RESULT_TOO_LARGE");
  if (error.killed) return new MoneyMoneyError("TIMEOUT");

  const message = extractErrorMessage(stderr);
  if (/\(-1743\)|not authori[sz]ed to send apple events/i.test(stderr)) {
    return new MoneyMoneyError("AUTOMATION_DENIED");
  }
  // -600: application isn't running, -609: connection is invalid (app quit mid-call)
  if (/\((-600|-609)\)/.test(stderr)) return new MoneyMoneyError("APP_NOT_RUNNING");
  // -1712: AppleScript gave up waiting for MoneyMoney's answer.
  if (/\(-1712\)/.test(stderr)) return new MoneyMoneyError("TIMEOUT");
  if (/^locked database\b|\bdatabase is locked\b/i.test(message)) {
    return new MoneyMoneyError("DATABASE_LOCKED");
  }
  // MoneyMoney 3.0.2 and later. Same error number as "Locked database." (-2720), and the text is not localized either.
  if (/^AppleScript access is disabled\b/i.test(message)) return new MoneyMoneyError("APPLESCRIPT_DISABLED");
  // Without MoneyMoney's dictionary its commands do not compile.
  if (/syntax error:.*\((-2740|-2741)\)/s.test(stderr)) return new MoneyMoneyError("APP_NOT_FOUND");
  return new MoneyMoneyError("APPLESCRIPT_ERROR", message);
}

/**
 * Serialization queue: MoneyMoney handles one AppleScript request at a time,
 * so concurrent tool calls wait for each other.
 */
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const task = queue.then(fn, fn);
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
}

/**
 * Run a script with osascript. The `--` keeps arguments like "-s" from being
 * read as options. Aborting `signal` kills the osascript process.
 */
export const runAppleScript: ScriptRunner = (script, args, signal) =>
  enqueue(
    () =>
      new Promise<string>((resolve, reject) => {
        // A request cancelled while it waited in the queue must not run at all.
        if (signal?.aborted) {
          reject(new MoneyMoneyError("CANCELLED"));
          return;
        }
        execFile(
          OSASCRIPT,
          ["-e", script, "--", ...args],
          { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER_BYTES, encoding: "utf8", signal },
          (error, stdout, stderr) => {
            if (error) {
              reject(classifyError(error, stderr));
              return;
            }
            resolve(stdout);
          },
        );
      }),
  );

/** Run a command built with {@link buildCommand}. */
export function runCommand(runner: ScriptRunner, command: MoneyMoneyCommand, signal?: AbortSignal): Promise<string> {
  return runner(command.script, command.args, signal);
}

export type ErrorCode =
  | "DATABASE_LOCKED"
  | "APP_NOT_RUNNING"
  | "APP_NOT_FOUND"
  | "AUTOMATION_DENIED"
  | "APPLESCRIPT_DISABLED"
  | "TIMEOUT"
  | "CANCELLED"
  | "RESULT_TOO_LARGE"
  | "UNSUPPORTED_PLATFORM"
  | "APPLESCRIPT_ERROR"
  | "INVALID_INPUT"
  | "PLIST_PARSE_ERROR";

/** Messages for the codes whose text does not depend on the situation. */
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  DATABASE_LOCKED: "MoneyMoney is locked. Please unlock it with your password and try again.",
  APP_NOT_RUNNING: "MoneyMoney is not running or quit during the request. Please start it and try again.",
  APP_NOT_FOUND: "MoneyMoney's AppleScript commands are not available. Is MoneyMoney installed in /Applications?",
  AUTOMATION_DENIED:
    "macOS denied control of MoneyMoney. Allow it in System Settings > Privacy & Security > Automation: enable MoneyMoney under the app that runs your AI assistant (for example Claude, Terminal or Cursor).",
  // Since MoneyMoney 3.0.2. Often switched off on purpose, so the user decides, not the assistant.
  APPLESCRIPT_DISABLED:
    "AppleScript access is switched off in MoneyMoney, and this server needs it. Only the user should change that: MoneyMoney > Settings > Security. MoneyMoney recommends keeping it off while AI Connect, its own MCP server, is in use.",
  TIMEOUT:
    "MoneyMoney did not answer in time. It handles one request at a time, so another app or session may be keeping it busy; if macOS or MoneyMoney is asking whether to allow the access (MoneyMoney calls it osascript), answer that first. Otherwise narrow the date range or try again.",
  CANCELLED: "The request was cancelled.",
  RESULT_TOO_LARGE:
    "MoneyMoney returned more data than this server accepts in one request. Narrow the date range with fromDate/toDate or filter by account.",
  UNSUPPORTED_PLATFORM: "This server needs macOS with MoneyMoney installed (/usr/bin/osascript was not found).",
  PLIST_PARSE_ERROR: "Failed to parse MoneyMoney's response.",
};

/** Every error this server reports to the model carries one of the codes above. */
export class MoneyMoneyError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message?: string) {
    super(message ?? MESSAGES[code] ?? code);
    this.name = "MoneyMoneyError";
    this.code = code;
  }
}

export const invalidInput = (message: string): MoneyMoneyError => new MoneyMoneyError("INVALID_INPUT", message);

/** Stop a cancelled request with CANCELLED instead of the signal's raw AbortError. */
export function checkCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new MoneyMoneyError("CANCELLED");
}

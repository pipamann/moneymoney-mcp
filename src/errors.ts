export class MoneyMoneyError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "MoneyMoneyError";
    this.code = code;
  }
}

export class DatabaseLockedError extends MoneyMoneyError {
  constructor() {
    super(
      "MoneyMoney is locked. Please unlock it with your password and try again.",
      "DATABASE_LOCKED",
    );
    this.name = "DatabaseLockedError";
  }
}

export class AppNotRunningError extends MoneyMoneyError {
  constructor() {
    super(
      "MoneyMoney is not running or quit during the request. Please start it and try again.",
      "APP_NOT_RUNNING",
    );
    this.name = "AppNotRunningError";
  }
}

export class AppNotFoundError extends MoneyMoneyError {
  constructor() {
    super(
      "MoneyMoney's AppleScript commands are not available. Is MoneyMoney installed in /Applications?",
      "APP_NOT_FOUND",
    );
    this.name = "AppNotFoundError";
  }
}

export class AutomationDeniedError extends MoneyMoneyError {
  constructor() {
    super(
      "macOS denied control of MoneyMoney. Allow it in System Settings > Privacy & Security > Automation: enable MoneyMoney under the app that runs your AI assistant (for example Claude, Terminal or Cursor).",
      "AUTOMATION_DENIED",
    );
    this.name = "AutomationDeniedError";
  }
}

export class TimeoutError extends MoneyMoneyError {
  constructor(seconds: number) {
    super(
      `MoneyMoney did not answer within ${seconds} seconds. If macOS is asking whether the app may control MoneyMoney, allow it. Otherwise narrow the date range or try again.`,
      "TIMEOUT",
    );
    this.name = "TimeoutError";
  }
}

export class CancelledError extends MoneyMoneyError {
  constructor() {
    super("The request was cancelled.", "CANCELLED");
    this.name = "CancelledError";
  }
}

export class ResultTooLargeError extends MoneyMoneyError {
  constructor() {
    super(
      "MoneyMoney returned more data than this server accepts in one request. Narrow the date range with fromDate/toDate or filter by account.",
      "RESULT_TOO_LARGE",
    );
    this.name = "ResultTooLargeError";
  }
}

export class UnsupportedPlatformError extends MoneyMoneyError {
  constructor() {
    super(
      "This server needs macOS with MoneyMoney installed (/usr/bin/osascript was not found).",
      "UNSUPPORTED_PLATFORM",
    );
    this.name = "UnsupportedPlatformError";
  }
}

export class AppleScriptError extends MoneyMoneyError {
  constructor(message: string) {
    super(message, "APPLESCRIPT_ERROR");
    this.name = "AppleScriptError";
  }
}

export class InvalidInputError extends MoneyMoneyError {
  constructor(message: string) {
    super(message, "INVALID_INPUT");
    this.name = "InvalidInputError";
  }
}

export class PlistParseError extends MoneyMoneyError {
  constructor(detail?: string) {
    super(
      detail
        ? `Failed to parse MoneyMoney response: ${detail}`
        : "Failed to parse MoneyMoney response.",
      "PLIST_PARSE_ERROR",
    );
    this.name = "PlistParseError";
  }
}

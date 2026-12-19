import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { daySchema, localDay } from "../dates.ts";
import { invalidInput, MoneyMoneyError } from "../errors.ts";
import { roundCents } from "../money.ts";
import { bool, num, str } from "../plist.ts";
import { accountNames, bicOf, ibanOf, isValidIban, loadAccounts, maskAccountNumber, resolveAccount } from "./accounts.ts";
import { exportWindow } from "./transactions.ts";

function hasAtMostTwoDecimals(amount: number): boolean {
  return Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6;
}

export const transferInputSchema = z
  .strictObject({
    fromAccount: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Account to pay from: name, UUID or IBAN (see export_accounts)"),
    recipientFrom: z
      .strictObject({
        id: z.number().int().describe("The transaction's id, as search_transactions returns it"),
        date: daySchema.describe("The transaction's booking date (its date field), YYYY-MM-DD"),
      })
      .optional()
      .describe(
        "Optional shortcut: copy recipient name, IBAN and BIC from any earlier booked transaction (money in or out; find id and date with search_transactions). Cannot be combined with iban or bic",
      ),
    recipientName: z
      .string()
      .trim()
      .min(1)
      .max(70)
      .optional()
      .describe("Recipient name (max. 70 characters). With recipientFrom, overrides the booked counterparty name"),
    iban: z
      .string()
      .transform((s) => s.replace(/\s+/g, "").toUpperCase())
      .refine(isValidIban, "Not a valid IBAN (checksum or format)")
      .optional()
      .describe("Recipient IBAN; spaces are allowed. Cannot be combined with recipientFrom"),
    bic: z
      .string()
      .transform((s) => s.replace(/\s+/g, "").toUpperCase())
      .refine((s) => bicOf(s) !== undefined, "Not a valid BIC")
      .optional()
      .describe("Recipient BIC; MoneyMoney usually derives it from the IBAN. Cannot be combined with recipientFrom"),
    amount: z
      .number()
      .min(0.01, "Amount must be at least 0.01")
      .max(999_999_999.99)
      .refine(hasAtMostTwoDecimals, "Amount must have at most two decimals")
      .transform(roundCents)
      .optional()
      .describe("Amount in EUR"),
    purpose: z.string().trim().min(1).max(140).optional().describe("Remittance text (max. 140 characters)"),
    endToEndReference: z
      .string()
      .trim()
      .min(1)
      .max(35)
      .optional()
      .describe("SEPA end-to-end reference (max. 35 characters)"),
    purposeCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{4}$/, "Expected a four-letter SEPA purpose code, e.g. SALA")
      .optional()
      .describe("SEPA purpose code"),
    instant: z.boolean().default(false).describe("Instant transfer (Echtzeitüberweisung)"),
    scheduledDate: daySchema.optional().describe("Execution date for a future transfer, YYYY-MM-DD"),
    target: z
      .enum(["window", "outbox"])
      .default("window")
      .describe(
        "window (default): open the transfer pre-filled in MoneyMoney's payment window. outbox: save it to MoneyMoney's outbox without opening a window, e.g. for several transfers or when the user asks for it",
      ),
  })
  .superRefine((value, ctx) => {
    if (value.recipientFrom && (value.iban !== undefined || value.bic !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: [value.iban !== undefined ? "iban" : "bic"],
        message: "Pass either recipientFrom or iban/bic, not both",
      });
    }
    if (value.instant && value.scheduledDate) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledDate"],
        message: "An instant transfer cannot have a scheduled date",
      });
    }
  });

export const transferOutputSchema = z.object({
  message: z.string(),
  fromAccount: z.string().optional().describe("Account the transfer is prepared from"),
  recipientName: z.string().optional(),
  iban: z.string().optional().describe("Recipient IBAN, masked; the user sees it in full in MoneyMoney"),
  amount: z.number().optional(),
  purpose: z.string().optional(),
  instant: z.boolean(),
  scheduledDate: z.string().optional(),
  target: z.enum(["window", "outbox"]),
});

export type TransferParams = z.infer<typeof transferInputSchema>;
export type TransferResult = z.infer<typeof transferOutputSchema>;

interface Recipient {
  name?: string;
  iban: string;
  bic?: string;
}

/**
 * Name, IBAN and BIC of the counterparty of any earlier, booked transaction
 * (incoming or outgoing). Reads only the one booking day, across all accounts.
 */
async function recipientOf(
  runner: ScriptRunner,
  ref: { id: number; date: string },
  today: string,
  hasExplicitName: boolean,
  signal?: AbortSignal,
): Promise<Recipient> {
  const pickBooked = "Take id and date of a booked transaction from search_transactions, or pass recipientName and iban directly.";
  if (ref.date > today) throw invalidInput(`recipientFrom.date ${ref.date} is in the future. ${pickBooked}`);
  const rows = await exportWindow(runner, {}, { from: ref.date, to: ref.date }, signal);
  const t = rows.find((row) => num(row.id) === ref.id);
  if (!t) throw invalidInput(`No transaction ${ref.id} is booked on ${ref.date}. ${pickBooked}`);
  const booked = bool(t.booked);
  if (booked === false) throw invalidInput(`Transaction ${ref.id} is pending or scheduled, not booked. ${pickBooked}`);
  if (booked === undefined) {
    throw invalidInput(`MoneyMoney gives no booking status for transaction ${ref.id}. ${pickBooked}`);
  }
  const iban = ibanOf(t.accountNumber);
  if (!iban) {
    throw invalidInput(
      `Transaction ${ref.id} has no counterparty IBAN to copy (card payments and some bank-internal bookings have none). Pick another transaction with this recipient, or pass recipientName and iban directly.`,
    );
  }
  const rawName = str(t.name)?.trim();
  const name = rawName && rawName.length > 0 ? rawName : undefined;
  if (!hasExplicitName) {
    if (!name) {
      throw invalidInput(
        `Transaction ${ref.id} has no counterparty name to copy. Pass recipientName alongside recipientFrom, or pick another transaction.`,
      );
    }
    if (name.length > 70) {
      throw invalidInput(
        `The counterparty name of transaction ${ref.id} is longer than the 70 characters a transfer allows. Pass recipientName (max. 70 characters) alongside recipientFrom to set a shorter name.`,
      );
    }
  }
  return { name, iban, bic: bicOf(t.bankCode) };
}

/**
 * Open MoneyMoney's transfer window, pre-filled, or with `target: "outbox"` save the
 * transfer to the outbox without showing it. Either way nothing is sent: the user
 * reviews the transfer and confirms it with a TAN in MoneyMoney.
 */
export async function createBankTransfer(
  runner: ScriptRunner,
  params: TransferParams,
  now: Date,
  signal?: AbortSignal,
): Promise<TransferResult> {
  const today = localDay(now);
  if (params.scheduledDate && params.scheduledDate < today) {
    throw invalidInput("scheduledDate is in the past.");
  }
  let fromAccount: string | undefined;
  let fromLabel: string | undefined;
  if (params.fromAccount !== undefined) {
    const accounts = await loadAccounts(runner, signal);
    fromAccount = resolveAccount(accounts, params.fromAccount, true);
    fromLabel = accountNames(accounts).get(fromAccount) ?? params.fromAccount;
  }
  const recipient = params.recipientFrom
    ? await recipientOf(runner, params.recipientFrom, today, params.recipientName !== undefined, signal)
    : undefined;
  const recipientName = params.recipientName ?? recipient?.name;
  const iban = recipient?.iban ?? params.iban;
  const bic = recipient?.bic ?? params.bic;

  const command = buildCommand("create bank transfer", [
      ["from account", fromAccount],
      ["to", recipientName],
      ["iban", iban],
      ["bic", bic],
      ["amount", params.amount],
      ["purpose", params.purpose],
      ["endtoend reference", params.endToEndReference],
      ["purpose code", params.purposeCode],
      ["instrument code", params.instant ? "INST" : undefined],
      ["scheduled date", params.scheduledDate],
      ["into", params.target === "outbox" ? "outbox" : undefined],
    ]);
  try {
    await runCommand(runner, command, signal);
  } catch (e) {
    // MoneyMoney may have saved the transfer before the answer timed out. A blind retry would
    // put it into the outbox twice, where both could go out with one TAN.
    if (params.target === "outbox" && e instanceof MoneyMoneyError && e.code === "TIMEOUT") {
      throw new MoneyMoneyError(
        "TIMEOUT",
        "MoneyMoney did not answer in time, but it may have saved the transfer to its outbox anyway. Ask the user to check the outbox before trying again.",
      );
    }
    throw e;
  }
  return {
    message:
      (params.target === "outbox"
        ? "Saved the transfer to MoneyMoney's outbox. Nothing has been sent: the user has to review it there and send it with a TAN."
        : "Opened a pre-filled transfer in MoneyMoney. Nothing has been sent: the user has to review it there and confirm it with a TAN.") +
      (iban ? "" : " The recipient's IBAN is still empty; the user enters it there."),
    fromAccount: fromLabel,
    recipientName,
    iban: maskAccountNumber(iban),
    amount: params.amount,
    purpose: params.purpose,
    instant: params.instant,
    scheduledDate: params.scheduledDate,
    target: params.target,
  };
}

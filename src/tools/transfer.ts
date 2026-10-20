import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { daySchema, localDay } from "../dates.ts";
import { InvalidInputError } from "../errors.ts";
import { roundCents } from "../money.ts";

/** ISO 13616 check: move the first four characters to the end, letters to numbers, mod 97 must be 1. */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

function hasAtMostTwoDecimals(amount: number): boolean {
  return Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6;
}

export const transferInputSchema = z
  .object({
    fromAccount: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Account to pay from: UUID, IBAN, account number or name (see export_accounts)"),
    recipientName: z.string().trim().min(1).max(70).optional().describe("Recipient name"),
    iban: z
      .string()
      .transform((s) => s.replace(/\s+/g, "").toUpperCase())
      .refine(isValidIban, "Not a valid IBAN (checksum or format)")
      .optional()
      .describe("Recipient IBAN; spaces are allowed"),
    bic: z
      .string()
      .transform((s) => s.trim().toUpperCase())
      .refine((s) => /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s), "Not a valid BIC")
      .optional()
      .describe("Recipient BIC; MoneyMoney usually derives it from the IBAN"),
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
  })
  .superRefine((value, ctx) => {
    if (value.instant && value.scheduledDate) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledDate"],
        message: "An instant transfer cannot have a scheduled date",
      });
    }
  });

export type TransferParams = z.infer<typeof transferInputSchema>;

/**
 * Open MoneyMoney's transfer window, pre-filled. Deliberately never passes
 * `into "outbox"`, which would save the transfer without showing it: the
 * user always reviews the transfer and confirms it with a TAN in MoneyMoney.
 */
export async function createBankTransfer(
  runner: ScriptRunner,
  params: TransferParams,
  now: Date,
  signal?: AbortSignal,
): Promise<string> {
  if (params.scheduledDate && params.scheduledDate < localDay(now)) {
    throw new InvalidInputError("scheduledDate is in the past.");
  }
  await runCommand(
    runner,
    buildCommand("create bank transfer", [
      ["from account", params.fromAccount],
      ["to", params.recipientName],
      ["iban", params.iban],
      ["bic", params.bic],
      ["amount", params.amount],
      ["purpose", params.purpose],
      ["endtoend reference", params.endToEndReference],
      ["purpose code", params.purposeCode],
      ["instrument code", params.instant ? "INST" : undefined],
      ["scheduled date", params.scheduledDate],
    ]),
    signal,
  );
  return "Opened a pre-filled transfer in MoneyMoney. Nothing has been sent: the user has to review it there and confirm it with a TAN.";
}

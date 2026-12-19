import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { daySchema } from "../dates.ts";
import { invalidInput } from "../errors.ts";
import { bool, num, str } from "../plist.ts";
import { categoryPaths, loadCategories } from "./categories.ts";
import { exportWindow } from "./transactions.ts";

export const editInputSchema = z
  .strictObject({
    id: z.number().int().describe("The transaction's id, as search_transactions or export_transactions return it"),
    date: daySchema.describe(
      "The transaction's booking date (its date field), YYYY-MM-DD. Checked together with id, so an id from another day changes nothing",
    ),
    category: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("New category: UUID or name, nested names joined with a backslash, e.g. Haushalt\\Lebensmittel"),
    comment: z.string().optional().describe("New comment; replaces the current one"),
    checkmark: z.boolean().optional().describe("Set or clear the checkmark"),
  })
  .superRefine((value, ctx) => {
    if (value.category === undefined && value.comment === undefined && value.checkmark === undefined) {
      ctx.addIssue({ code: "custom", path: ["category"], message: "Give category, comment or checkmark" });
    }
  });

const editedFields = z.object({
  category: z.string().optional(),
  comment: z.string().optional(),
  checkmark: z.boolean().optional(),
});

export const editOutputSchema = z.object({
  message: z.string(),
  id: z.number(),
  date: z.string(),
  name: z.string().optional().describe("Counterparty"),
  amount: z.number().optional(),
  currency: z.string().optional(),
  before: editedFields.describe("The previous values of the changed fields, to restore them if needed"),
  after: editedFields,
});

export type EditParams = z.infer<typeof editInputSchema>;
export type EditResult = z.infer<typeof editOutputSchema>;

/**
 * Set category, comment and/or checkmark of one transaction. The id is looked up on
 * its booking day first: ids are plain numbers across all accounts, so a mistyped one
 * would otherwise change an unrelated transaction from any day. MoneyMoney has no undo, so the
 * result carries the previous values of every field it changes.
 */
export async function editTransaction(
  runner: ScriptRunner,
  params: EditParams,
  signal?: AbortSignal,
): Promise<EditResult> {
  const rows = await exportWindow(runner, {}, { from: params.date, to: params.date }, signal);
  const t = rows.find((row) => num(row.id) === params.id);
  if (!t) {
    throw invalidInput(
      `No transaction ${params.id} is booked on ${params.date}. Take id and date from search_transactions or export_transactions.`,
    );
  }

  const before: EditResult["before"] = {};
  const after: EditResult["after"] = {};
  if (params.category !== undefined) {
    const paths = categoryPaths(await loadCategories(runner, signal));
    const uuid = str(t.categoryUuid);
    // Falls back to the UUID, which MoneyMoney also accepts, so the old value can always be restored.
    before.category = (uuid && paths.get(uuid)) || str(t.category) || uuid || "";
    after.category = paths.get(params.category) ?? params.category;
  }
  if (params.comment !== undefined) {
    before.comment = str(t.comment) ?? "";
    after.comment = params.comment;
  }
  if (params.checkmark !== undefined) {
    before.checkmark = bool(t.checkmark) ?? false;
    after.checkmark = params.checkmark;
  }

  await runCommand(
    runner,
    buildCommand("set transaction", [
      ["id", params.id],
      ["checkmark to", params.checkmark === undefined ? undefined : params.checkmark ? "on" : "off"],
      ["category to", params.category],
      ["comment to", params.comment],
    ]),
    signal,
  );
  return {
    message: "Changed the transaction in MoneyMoney. `before` holds the previous values.",
    id: params.id,
    date: params.date,
    name: str(t.name),
    amount: num(t.amount),
    currency: str(t.currency),
    before,
    after,
  };
}

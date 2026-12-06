import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { asDict, num, parsePlist, str, topArray } from "../plist.ts";

export interface Category {
  name: string;
  uuid?: string;
  budget?: { amount: number; available?: number; period?: string };
  children?: Category[];
}

const categorySchema: z.ZodType<Category> = z.lazy(() =>
  z.object({
    name: z.string(),
    uuid: z.string().optional(),
    budget: z
      .object({
        amount: z.number(),
        available: z.number().optional().describe("Amount left in the current period"),
        period: z.string().optional().describe("monthly, quarterly, yearly or total"),
      })
      .optional(),
    children: z.array(categorySchema).optional(),
  }),
);

export const categoriesOutputSchema = z.object({ categories: z.array(categorySchema) });

export type CategoriesResult = z.infer<typeof categoriesOutputSchema>;
export type RawCategory = Record<string, unknown>;

export async function loadCategories(runner: ScriptRunner, signal?: AbortSignal): Promise<RawCategory[]> {
  const xml = await runCommand(runner, buildCommand("export categories"), signal);
  return topArray(parsePlist(xml));
}

/** Walk MoneyMoney's flat, indented category list, calling `visit` with each item's ancestors. */
function walk(raw: RawCategory[], visit: (item: RawCategory, ancestors: RawCategory[]) => void): void {
  const stack: { item: RawCategory; indentation: number }[] = [];
  for (const item of raw) {
    const indentation = num(item.indentation) ?? 0;
    while (stack.length > 0 && stack[stack.length - 1]!.indentation >= indentation) stack.pop();
    visit(
      item,
      stack.map((s) => s.item),
    );
    stack.push({ item, indentation });
  }
}

function budget(value: unknown): Category["budget"] {
  const dict = asDict(value);
  const amount = num(dict?.amount);
  // Categories without a budget carry an empty dict or amount 0.
  if (!dict || !amount) return undefined;
  return { amount, available: num(dict.available), period: str(dict.period) };
}

/** Build the category tree from the indented list. */
export function buildCategoryTree(raw: RawCategory[]): Category[] {
  const root: Category[] = [];
  const nodes = new Map<RawCategory, Category>();
  walk(raw, (item, ancestors) => {
    const node: Category = {
      name: str(item.name) ?? "Unknown",
      uuid: str(item.uuid),
      budget: budget(item.budget),
    };
    nodes.set(item, node);
    const parent = ancestors.length > 0 ? nodes.get(ancestors[ancestors.length - 1]!) : undefined;
    if (parent) {
      parent.children ??= [];
      parent.children.push(node);
    } else {
      root.push(node);
    }
  });
  return root;
}

/**
 * uuid -> full category name with groups separated by backslashes, the same
 * form the `category` filter accepts, e.g. `Haushalt\Lebensmittel`.
 */
export function categoryPaths(raw: RawCategory[]): Map<string, string> {
  const paths = new Map<string, string>();
  walk(raw, (item, ancestors) => {
    const uuid = str(item.uuid);
    if (!uuid) return;
    paths.set(uuid, [...ancestors, item].map((c) => str(c.name) ?? "Unknown").join("\\"));
  });
  return paths;
}

export async function exportCategories(runner: ScriptRunner, signal?: AbortSignal): Promise<CategoriesResult> {
  return { categories: buildCategoryTree(await loadCategories(runner, signal)) };
}

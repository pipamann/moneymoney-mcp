import * as z from "zod";
import { buildCommand, runCommand, type ScriptRunner } from "../applescript.ts";
import { formatTimestamp } from "../dates.ts";
import { sumByCurrency } from "../money.ts";
import { date, dictArray, num, parsePlist, str } from "../plist.ts";
import { accountNames, loadAccounts, resolveAccount } from "./accounts.ts";

export const positionSchema = z.object({
  name: z.string(),
  isin: z.string().optional(),
  wkn: z.string().optional(),
  type: z.string().optional(),
  account: z.string().optional(),
  quantity: z.number().optional(),
  quantityCurrency: z
    .string()
    .optional()
    .describe("Set when quantity is a nominal amount in this currency (bonds) rather than a number of units"),
  price: z.number().optional().describe("Current price per unit"),
  priceCurrency: z.string().optional(),
  marketValue: z.number().optional(),
  currency: z.string().optional().describe("Currency of marketValue"),
  purchasePrice: z.number().optional().describe("Average purchase price per unit"),
  purchasePriceCurrency: z.string().optional(),
  profit: z.number().optional(),
  profitPercent: z.number().optional(),
  profitCurrency: z.string().optional(),
  market: z.string().optional(),
  priceTime: z.string().optional().describe("Time of the price, local time"),
});

export const portfolioOutputSchema = z.object({
  positions: z.array(positionSchema),
  totals: z
    .array(z.object({ currency: z.string(), marketValue: z.number() }))
    .describe("Sum of marketValue per currency"),
});

export type Position = z.infer<typeof positionSchema>;
export type PortfolioResult = z.infer<typeof portfolioOutputSchema>;

export function mapPosition(p: Record<string, unknown>, accounts: Map<string, string>): Position {
  const accountUuid = str(p.accountUuid);
  // Older MoneyMoney versions spelled the key "tradeTimstamp".
  const priceTime = date(p.tradeTimestamp) ?? date(p.tradeTimstamp);
  return {
    name: str(p.name) ?? "Unknown",
    isin: str(p.isin),
    wkn: str(p.securityNumber),
    type: str(p.type),
    account: accountUuid ? (accounts.get(accountUuid) ?? accountUuid) : undefined,
    quantity: num(p.quantity),
    quantityCurrency: str(p.currencyOfQuantity),
    price: num(p.price),
    priceCurrency: str(p.currencyOfPrice),
    marketValue: num(p.amount),
    currency: str(p.currencyOfAmount),
    purchasePrice: num(p.purchasePrice),
    purchasePriceCurrency: str(p.currencyOfPurchasePrice),
    profit: num(p.absoluteProfit),
    profitPercent: num(p.relativeProfit),
    profitCurrency: str(p.currencyOfProfit),
    market: str(p.market),
    priceTime: priceTime ? formatTimestamp(priceTime) : undefined,
  };
}

export async function exportPortfolio(
  runner: ScriptRunner,
  params: { account?: string; assetClass?: string },
  signal?: AbortSignal,
): Promise<PortfolioResult> {
  const rawAccounts = await loadAccounts(runner, signal);
  const xml = await runCommand(
    runner,
    buildCommand(
      "export portfolio",
      [
        ["from account", params.account === undefined ? undefined : resolveAccount(rawAccounts, params.account)],
        ["from asset class", params.assetClass],
      ],
      'as "plist"',
    ),
    signal,
  );
  const accounts = accountNames(rawAccounts);
  const positions = dictArray(parsePlist(xml), "portfolio").map((p) => mapPosition(p, accounts));

  const values = positions.flatMap((p) =>
    p.marketValue !== undefined && p.currency ? [[p.currency, p.marketValue] as const] : [],
  );
  return {
    positions,
    totals: sumByCurrency(values).map(([currency, marketValue]) => ({ currency, marketValue })),
  };
}

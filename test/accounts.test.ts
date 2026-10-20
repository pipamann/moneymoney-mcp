import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountNames, exportAccounts, maskAccountNumber } from "../src/tools/accounts.ts";
import { buildCategoryTree, categoryPaths } from "../src/tools/categories.ts";
import { CATEGORIES, fakeMoneyMoney } from "./helpers.ts";

describe("maskAccountNumber", () => {
  it("keeps only the country code and the last four characters of an IBAN", () => {
    assert.equal(maskAccountNumber("DE89370400440532013000"), "DE****3000");
    assert.equal(maskAccountNumber("DE89 3704 0044 0532 0130 00"), "DE****3000");
  });

  it("masks card numbers, account numbers and e-mail addresses", () => {
    assert.equal(maskAccountNumber("4111 1111 1111 1111"), "****1111");
    assert.equal(maskAccountNumber("1234567890"), "****7890");
    assert.equal(maskAccountNumber("max@example.com"), "****.com");
  });

  it("leaves labels readable but always masks numbers", () => {
    assert.equal(maskAccountNumber("Bargeld"), "Bargeld");
    assert.equal(maskAccountNumber("Konto 2"), "Konto 2");
    assert.equal(maskAccountNumber("123"), "***");
    assert.equal(maskAccountNumber(undefined), undefined);
  });
});

describe("exportAccounts", () => {
  it("lists accounts with group, balances and totals, masked by default", async () => {
    const { runner } = fakeMoneyMoney();
    const result = await exportAccounts(runner, { includeSensitive: false });
    assert.equal(result.accounts.length, 3);
    const [giro, cash, depot] = result.accounts;
    assert.equal(giro!.group, "Privat");
    assert.equal(giro!.accountNumber, "DE****3000");
    assert.equal(giro!.balance, 1234.5);
    assert.equal(giro!.currency, "EUR");
    assert.match(giro!.refreshed!, /^2026-10-20T/);
    assert.deepEqual(cash!.otherBalances, [{ amount: 50.25, currency: "USD" }]);
    assert.equal(depot!.group, undefined, "an account at indentation 0 is outside the group");
    assert.equal(depot!.portfolio, true);
    assert.deepEqual(result.totals, [
      { currency: "EUR", balance: 3334.6 },
      { currency: "USD", balance: 50.25 },
    ]);
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, /0532013000/, "no full IBAN anywhere, including raw attributes");
    assert.doesNotMatch(text, /icon/);
  });

  it("returns full account numbers when asked", async () => {
    const { runner } = fakeMoneyMoney();
    const result = await exportAccounts(runner, { includeSensitive: true });
    assert.equal(result.accounts[0]!.accountNumber, "DE89370400440532013000");
  });
});

describe("accountNames", () => {
  it("adds the masked number when several accounts share a name", () => {
    const labels = accountNames([
      { uuid: "x-1", name: "Girokonto", accountNumber: "DE89370400440532013000" },
      { uuid: "x-2", name: "Girokonto", accountNumber: "1234567890" },
      { uuid: "x-3", name: "Tagesgeld", accountNumber: "DE02120300000000202051" },
      { uuid: "g-9", name: "Girokonto", group: true },
    ]);
    assert.deepEqual([...labels.values()], ["Girokonto (DE****3000)", "Girokonto (****7890)", "Tagesgeld"]);
  });
});

describe("categories", () => {
  it("builds the tree from indentation and keeps only real budgets", () => {
    const tree = buildCategoryTree(CATEGORIES);
    assert.deepEqual(
      tree.map((c) => [c.name, c.children?.map((k) => k.name)]),
      [
        ["Haushalt", ["Lebensmittel", "Miete"]],
        ["Einnahmen", undefined],
        ["Sonstiges", undefined],
      ],
    );
    const [food, rent] = tree[0]!.children!;
    assert.deepEqual(food!.budget, { amount: 400, available: 120.5, period: "monthly" });
    assert.equal(rent!.budget, undefined);
  });

  it("names nested categories with backslashes, like the category filter", () => {
    const paths = categoryPaths(CATEGORIES);
    assert.equal(paths.get("c-2"), "Haushalt\\Lebensmittel");
    assert.equal(paths.get("c-4"), "Einnahmen");
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accountNames,
  bicOf,
  exportAccounts,
  ibanOf,
  isValidIban,
  maskAccountNumber,
  resolveAccount,
} from "../src/tools/accounts.ts";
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

  it("masks every value, since labels and identifiers look alike", () => {
    assert.equal(maskAccountNumber("RO49AAAAAAAAAAAAAAAAAAAA"), "RO****AAAA", "an IBAN with few digits");
    assert.equal(maskAccountNumber("Bargeld"), "****");
    assert.equal(maskAccountNumber(undefined), undefined);
  });

  it("hides short identifiers completely", () => {
    assert.equal(maskAccountNumber("AB1234"), "****", "no country code for what is no IBAN");
    assert.equal(maskAccountNumber("123"), "****", "not even the length");
    assert.equal(maskAccountNumber("12345678"), "****5678");
  });
});

describe("ibanOf and bicOf", () => {
  it("accept only checksum-valid IBANs and real BICs", () => {
    assert.equal(isValidIban("DE89370400440532013000"), true);
    assert.equal(isValidIban("GB82WEST12345698765432"), true);
    assert.equal(isValidIban("DE89370400440532013001"), false);
    assert.equal(
      isValidIban("DE890370400440532013000"),
      false,
      "23 chars passes mod-97 via extra leading zero, wrong length for DE",
    );
    assert.equal(isValidIban("DE8937040044"), false);
    assert.equal(ibanOf(" de89 3704 0044 0532 0130 00"), "DE89370400440532013000");
    assert.equal(ibanOf("max@example.com"), undefined);
    assert.equal(bicOf("cobadeffxxx"), "COBADEFFXXX");
    assert.equal(bicOf("COBADEFF"), "COBADEFF");
    assert.equal(bicOf("37040044"), undefined, "a German bank code (BLZ)");
    assert.equal(bicOf("NOTPROVIDED"), undefined, "shaped like a BIC, but a placeholder");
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
    assert.equal(cash!.accountNumber, "****");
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

describe("resolveAccount", () => {
  const raw = [
    { name: "Gemeinschaftskonto", group: true, indentation: 0, uuid: "g-1" },
    { name: "Gemeinschaftskonto", group: false, indentation: 1, uuid: "a-1", accountNumber: "DE89370400440532013000" },
    { name: "Depot", group: false, indentation: 1, uuid: "a-2", portfolio: true },
    { name: "Reisekasse", group: false, indentation: 0, uuid: "a-3", type: "Bargeld", accountNumber: "Bargeld" },
    { name: "PayPal", group: false, indentation: 0, uuid: "a-4", accountNumber: "max@example.com" },
    { name: "PayPal Business", group: false, indentation: 0, uuid: "a-5", accountNumber: "max@example.com" },
    {
      name: "Visa",
      group: false,
      indentation: 0,
      uuid: "a-6",
      type: "Credit card",
      accountNumber: "DE02120300000000202051",
    },
  ];

  it("asks back when a group and an account share the name, unless only accounts count", () => {
    assert.throws(() => resolveAccount(raw, "Gemeinschaftskonto"), {
      code: "INVALID_INPUT",
      message: /Gemeinschaftskonto \(group, uuid g-1\); Gemeinschaftskonto \(account in Gemeinschaftskonto, uuid a-1\)/,
    });
    assert.equal(resolveAccount(raw, "Gemeinschaftskonto", true), "a-1");
    assert.equal(resolveAccount(raw, "de89370400440532013000", true), "a-1");
  });

  it("matches account numbers without digits, such as PayPal addresses", () => {
    assert.throws(() => resolveAccount(raw, "MAX@example.com"), {
      code: "INVALID_INPUT",
      message: /matches 2 accounts/,
    });
  });

  it("lets only bank accounts with an IBAN pay a transfer", () => {
    assert.equal(resolveAccount(raw, "Depot"), "a-2");
    assert.equal(resolveAccount(raw, "Reisekasse"), "a-3");
    for (const selector of ["Depot", "g-1", "Reisekasse", "PayPal", "Visa"]) {
      assert.throws(() => resolveAccount(raw, selector, true), /cannot pay a transfer/, selector);
    }
  });

  it("passes selectors it does not know through to MoneyMoney, except for transfers", () => {
    assert.equal(resolveAccount(raw, "  Sparbuch "), "Sparbuch");
    assert.throws(() => resolveAccount(raw, "Sparbuch", true), /No account matches "Sparbuch"/);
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

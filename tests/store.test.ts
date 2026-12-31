import { describe, expect, it } from "vitest";
import { statementLines } from "../src/core/analyze";
import { toCsv } from "../src/core/csv";
import { parseStatement } from "../src/core/parse";
import { parseBackup } from "../src/store";
import { fakeRows } from "./fixture";

const st = parseStatement(fakeRows());
const good = { app: "bank-statement-digest", version: 1, statements: [st], overrides: { "TIENDA A": "home" } };

describe("parseBackup", () => {
  it("upgrades the old format", () =>
    expect(parseBackup(JSON.stringify(good))).toEqual({ ...good, version: 2, debits: [], commitments: [], rules: {}, incomes: [], rate: null, budgets: {}, hidden: [], yearHidden: false }));
  it.each([
    ["not JSON", "hola"],
    ["another app", JSON.stringify({ ...good, app: "x" })],
    ["a broken statement", JSON.stringify({ ...good, statements: [{ ...st, periodEnd: 5 }] })],
    ["a bad amount", JSON.stringify({ ...good, statements: [{ ...st, movements: [{ ...st.movements[0], amount: "1" }] }] })],
    ["an unknown category", JSON.stringify({ ...good, overrides: { A: "nope" } })],
  ])("rejects %s", (_, text) => expect(parseBackup(text)).toBeNull());
});

it("CSV never starts a cell with a formula", () => {
  const [line] = statementLines(st, {});
  const csv = toCsv(["a"], [{ ...line!, description: '=HYPERLINK("x")' }], () => "c", "s", "n");
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
});

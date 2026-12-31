import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { expected, lastDeposit, monthlyIncome, received, type Income, type Rate } from "../src/core/income";
import { buildLedger, type Data } from "../src/core/ledger";
import { RATE_URL, readRate } from "../src/core/rate";
import { monthlyTotals } from "../src/core/trends";
import type { DebitMovement } from "../src/core/types";
import { parseBackup } from "../src/store";

const rate: Rate = { value: 20, date: "2025-01-10", source: "auto" };
const salary: Income = {
  id: "job", kind: "salary", name: "Sueldo", currency: "USD", amount: 100000, feeFixed: 500, feePercent: 1.5, category: null,
  every: "fortnight", next: "2025-01-15", end: null,
};
const payback: Income = {
  id: "tv", kind: "payback", name: "Tele de Ana", currency: "MXN", amount: 80000, feeFixed: 0, feePercent: 0, category: "shopping",
  every: "month", next: "2025-01-10", end: "2025-03-10",
};
const into = (date: string, who: string, amount: number, concept = "x"): DebitMovement => ({ date, description: "SPEI RECIBIDO", concept, who, amount: -amount });
const base: Data = {
  statements: [], overrides: {}, rules: {}, commitments: [], incomes: [payback], rate, budgets: {}, hidden: [], yearHidden: false,
  debits: [{
    id: "d", account: "Cuenta", own: null, periodStart: "2025-01-01", periodEnd: "2025-01-31", opening: 0, closing: 0, setAside: 0, mismatches: [],
    movements: [
      into("2025-01-10", "ana", 80000), into("2025-01-20", "ana", 15000, "cena"), into("2025-01-15", "boss", 1930000),
      { date: "2025-01-12", description: "TIENDA", concept: "", who: null, amount: 300000 },
    ],
  }],
};
const ledger = (d: Partial<Data> = {}) => buildLedger({ ...base, ...d });
const entry = (d: Partial<Data>, amount: number) => ledger(d).find((e) => e.amount === -amount)!;

describe("what arrives from a payment", () => {
  it("takes off the fees before changing dollars to pesos", () =>
    // 1,000.00 - 5.00 - 15.00 = 980.00 dollars, at 20 pesos.
    expect(received(salary, rate)).toEqual({ fixed: 500, percent: 1500, arrives: 98000, mxn: 1960000 }));
  it("needs a rate for dollars but not for pesos", () => {
    expect(received(salary, null).mxn).toBeNull();
    expect(received(payback, null).mxn).toBe(80000);
  });
  it("never arrives below zero", () => expect(received({ ...salary, feeFixed: 999999 }, rate).mxn).toBe(0));
});

describe("a usual month", () => {
  it("keeps paybacks apart from what is earned", () =>
    expect(monthlyIncome([salary, payback], rate, "2025-01-01")).toEqual({ earned: 3920000, payback: 80000, needsRate: false }));
  it("leaves out what has ended, and says when the rate is missing", () =>
    expect(monthlyIncome([salary, payback], null, "2025-04-01")).toEqual({ earned: 0, payback: 0, needsRate: true }));
  it("adds what is expected between two dates", () =>
    expect(expected([salary, payback], rate, "2025-01-01", "2025-01-31")).toBe(2 * 1960000 + 80000));
});

describe("deposits in the statements", () => {
  it("lowers spending with a payback instead of raising income", () => {
    const e = entry({}, 80000);
    expect(e).toMatchObject({ kind: "refund", counts: "out", category: "shopping", commitment: "tv", suggested: "tv" });
    const [january] = monthlyTotals(base, ledger());
    expect(january).toMatchObject({ spent: 220000, income: 1930000 });
  });
  it("remembers the person's answer only for similar amounts", () => {
    const rules: Data["rules"] = { "who:ana": { kind: "refund", commitment: "tv" } };
    expect(entry({ rules }, 80000)).toMatchObject({ kind: "refund", commitment: "tv", suggested: null });
    expect(entry({ rules }, 15000)).toMatchObject({ kind: "deposit", counts: "none", commitment: null });
  });
  it("goes back to unconfirmed when the person says no", () =>
    expect(entry({ rules: { "one:d#0": { kind: "deposit" } } }, 80000)).toMatchObject({ kind: "deposit", counts: "none", commitment: null }));
  it("finds the rate a dollar salary really got", () =>
    expect(lastDeposit(salary, rate, ledger())).toEqual({ date: "2025-01-15", amount: 1930000, perDollar: 19.3 }));
});

describe("exchange rate", () => {
  it("accepts a normal answer", () =>
    expect(readRate({ base: "USD", date: "2025-01-10", rates: { MXN: 20.5 } })).toEqual({ value: 20.5, date: "2025-01-10", source: "auto" }));
  it.each([[null], [{}], [{ date: "2025-01-10", rates: { MXN: "20" } }], [{ date: "2025-01-10", rates: { MXN: 0.05 } }], [{ date: "ayer", rates: { MXN: 20 } }]])(
    "rejects %j", (answer) => expect(readRate(answer)).toBeNull());
  it("is the only outside address the app may contact", () => {
    const { origin, search } = new URL(RATE_URL);
    expect(search).toBe("?base=USD&symbols=MXN");
    expect(readFileSync("vite.config.ts", "utf8")).toContain(`"connect-src ${origin}"`);
    expect(readFileSync("src/sw.js", "utf8")).toContain(`const RATE = "${origin}";`);
  });
});

describe("backup", () => {
  const good = { app: "bank-statement-digest", version: 2, statements: [], overrides: {}, incomes: [salary, payback], rate };
  it("keeps incomes and the rate", () => expect(parseBackup(JSON.stringify(good))).toMatchObject({ incomes: [salary, payback], rate }));
  it.each([["amount", { incomes: [{ ...salary, amount: 0 }] }], ["fee", { incomes: [{ ...salary, feePercent: 100 }] }], ["rate", { rate: { ...rate, value: 0 } }]])(
    "rejects a bad %s", (_, bad) => expect(parseBackup(JSON.stringify({ ...good, ...bad }))).toBeNull());
});

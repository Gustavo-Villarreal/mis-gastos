import { describe, expect, it } from "vitest";
import { buildLedger, type Data } from "../src/core/ledger";
import { monthlyTotals } from "../src/core/trends";
import type { DebitMovement, DebitStatement, Plan, Statement } from "../src/core/types";
import { yearInSeason, yearReview, yearsToTell } from "../src/core/year";

type Extra = [day: number, description: string, amount: number][];
const days = [31, 28, 31, 30, 31, 30];
const pad = (n: number) => String(n).padStart(2, "0");

/** Invented months of 2025: 20,000 in, 8,000 of rent, and what each test adds. */
function data(extra: Extra[], plans: Plan[] = [], ends: number[] = days): Data {
  const debits = extra.map((list, i): DebitStatement => {
    const m = pad(i + 1);
    const move = (day: number, description: string, amount: number): DebitMovement => ({ date: `2025-${m}-${pad(day)}`, description, concept: "", who: null, amount });
    return {
      id: `d${m}`, account: "Cuenta", own: null, periodStart: `2025-${m}-01`, periodEnd: `2025-${m}-${pad(ends[i]!)}`, opening: 0, closing: 0, setAside: 0, mismatches: [],
      movements: [move(1, "NOMINA", -2000000), move(1, "RENTA", 800000), ...list.map(([d, n, a]) => move(d, n, a))],
    };
  });
  const statements: Statement[] = plans.length ? [1, 2].map((k): Statement => ({
    id: `c${k}`, card: "Tarjeta", periodStart: `2025-0${k}-01`, periodEnd: `2025-0${k}-28`, dueDate: null, minimumPayment: null, creditLimit: null,
    summary: { previousBalance: 0, regularCharges: 0, instalmentCapital: 0, interest: 0, fees: 0, tax: 0, credits: 0, payToAvoidInterest: 0 }, movements: [], plans, mismatches: [],
  })) : [];
  return { statements, debits, overrides: {}, rules: {}, commitments: [], incomes: [], rate: null, budgets: {}, hidden: [] };
}
const months = (d: Data) => monthlyTotals(d, buildLedger(d));
const review = (d: Data) => yearReview(d, months(d), "2025");
const plan = (p: Partial<Plan>): Plan => ({ date: "2025-01-10", description: "VIVA AEROBUS", original: 900000, pending: 0, payment: 50000, paid: 1, total: 18, rate: 0, ...p });

describe("the months of the year", () => {
  const r = review(data([[[10, "TACOS UNO", 100000]], [[10, "TACOS UNO", 100000], [12, "HOTEL PLAYA", 1500000]], [[10, "TACOS UNO", 50000]]]));
  it("names the most expensive month and what made it so", () =>
    expect(r.highest).toEqual({ month: "2025-02", spent: 2400000, usual: 875000, because: { category: "travel", more: 1500000 } }));
  it("names the cheapest month and the savings of each", () => {
    expect(r.lowest).toEqual({ month: "2025-03", spent: 850000 });
    expect(r.saved).toEqual({ total: 1850000, months: 3, positive: 2, best: { month: "2025-03", kept: 1150000 }, worst: { month: "2025-02", kept: -400000 } });
  });
  it("always has twelve months, with the unknown ones empty", () => {
    expect(r.months).toHaveLength(12);
    expect(r.months[5]).toEqual({ month: "2025-06", spent: 0, kept: null, complete: false });
  });
  it("adds an incomplete month to the year but never ranks it", () => {
    const x = review(data([[], [], [[2, "HOTEL PLAYA", 5000000]]], [], [31, 28, 15]));
    expect(x.spent).toBe(2400000 + 5000000);
    expect(x.complete).toBe(2);
    expect(x.highest!.month).not.toBe("2025-03");
    expect(x.saved!.months).toBe(2);
  });
});

describe("purchases", () => {
  it("leaves out rent that repeats, and what the shop refunded in full", () => {
    const r = review(data([[[5, "LIVERPOOL", 300000], [9, "LIVERPOOL", -300000], [6, "DEVOLUCION LIVERPOOL", -1]], [[7, "IKEA", 200000]], []]));
    expect(r.purchases.map((p) => p.name)).not.toContain("RENTA");
    expect(r.purchases[0]).toMatchObject({ name: "LIVERPOOL", amount: 300000 });
    const refunded = data([[[5, "BONIFICACION X", 300000], [9, "BONIFICACION X", -300000]], [[7, "IKEA", 200000]], []]);
    expect(review(refunded).purchases.map((p) => p.name)).toEqual(["IKEA"]);
  });
  it("counts an instalment purchase once, whole, and skips loans and other years", () => {
    const d = data([[[5, "IKEA", 200000]], []], [plan({}), plan({ description: "EFECTIVO INMEDIATO", original: 9000000 }), plan({ date: "2024-12-30", original: 8000000 })]);
    expect(review(d).purchases.slice(0, 1)).toEqual([{ name: "VIVA AEROBUS", date: "2025-01-10", amount: 900000, category: "travel", over: 18, returned: false }]);
    expect(review(d).purchases.filter((p) => p.over)).toHaveLength(1);
    // The same purchase makes that day, and that shop, the biggest.
    expect(review(d).day).toMatchObject({ date: "2025-01-10", amount: 900000, count: 1 });
    expect(review(d).most).toEqual({ name: "VIVA AEROBUS", count: 1, amount: 900000 });
    const back = { ...d, incomes: [{ id: "i", kind: "payback" as const, name: "Ana", currency: "MXN" as const, amount: 50000, feeFixed: 0, feePercent: 0, category: null, every: "month" as const, next: "2025-01-20", end: null }] };
    expect(review(back as Data).purchases[0]!.returned).toBe(true);
  });
});

it("finds the shops, the biggest day, the quiet days and the piles", () => {
  const r = review(data([
    [[3, "OXXO UNO", 5000], [3, "IKEA", 100000], [4, "OXXO UNO", 6000], [20, "OXXO UNO", 7000]],
    [[10, "NETFLIX", 20000], [11, "COMISION POR MANEJO", 30000], [12, "RETIRO CAJERO", 40000]],
  ]));
  expect(r.often).toEqual({ name: "OXXO UNO", count: 3, amount: 18000 });
  expect(r.places).toEqual({ all: 4, once: 2 });
  expect(r.piles.map((p) => [p.kind, p.amount, p.count])).toEqual([["cash", 40000, 1], ["fees", 30000, 1], ["subscriptions", 20000, 1], ["small", 18000, 3]]);
  expect(r.day).toEqual({ date: "2025-01-01", amount: 800000, count: 1, top: "RENTA" });
  // 13 to 28 February, after the withdrawal.
  expect(r.quiet).toEqual({ from: "2025-02-13", to: "2025-02-28", days: 16 });
});

it("does not join quiet days across a month that is missing", () => {
  const d = data([[[30, "OXXO UNO", 5000]], [], [[2, "OXXO UNO", 5000]]]);
  d.debits.splice(1, 1);
  expect(review(d).quiet!.days).toBeLessThan(31);
});

it("offers a year with two complete months, on the first screen only as it ends", () => {
  const m = months(data([[], []]));
  expect(yearsToTell(m)).toEqual(["2025"]);
  expect(yearsToTell(months(data([[]])))).toEqual([]);
  expect(["2025-11-30", "2025-12-01", "2026-01-31", "2026-02-01", "2026-12-31"].map((d) => yearInSeason(m, d))).toEqual([null, "2025", "2025", null, null]);
});

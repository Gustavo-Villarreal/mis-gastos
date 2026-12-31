import { describe, expect, it } from "vitest";
import { budgetLines, highlights, incomeSplit, possible, spentOn, suggestLimits, tips, type Tip } from "../src/core/advice";
import { buildLedger, type Data } from "../src/core/ledger";
import { monthlyTotals } from "../src/core/trends";
import type { DebitMovement, DebitStatement } from "../src/core/types";
import { parseBackup } from "../src/store";

const TODAY = "2025-05-02";
const last = [31, 28, 31, 30];
type Extra = [description: string, amount: number][];

/** Four invented months: 20,000 in, 8,000 of rent, and what each test adds. */
function data(food: number[], extra: Extra[] = [], income = 2000000): Data {
  const debits = food.map((amount, i): DebitStatement => {
    const m = String(i + 1).padStart(2, "0");
    const move = (day: string, description: string, value: number): DebitMovement => ({ date: `2025-${m}-${day}`, description, concept: "", who: null, amount: value });
    return {
      id: `d${m}`, account: "Cuenta", own: null, periodStart: `2025-${m}-01`, periodEnd: `2025-${m}-${last[i]}`, opening: 0, closing: 500000, setAside: 0, mismatches: [],
      movements: [move("01", "NOMINA", -income), move("02", "RENTA", 800000), move("10", "TACOS UNO", amount), ...(extra[i] ?? []).map(([d, a]) => move("15", d, a))],
    };
  });
  return { statements: [], debits, overrides: {}, rules: {}, commitments: [], incomes: [], rate: null, budgets: {}, hidden: [], yearHidden: false };
}
const months = (d: Data) => monthlyTotals(d, buildLedger(d));
const find = <K extends Tip["kind"]>(d: Data, kind: K) => tips(d, months(d), TODAY).find((x) => x.kind === kind) as Extract<Tip, { kind: K }> | undefined;

describe("limits", () => {
  const d = data([100000, 200000, 300000, 200000]);
  it("suggests what the person already managed in their cheaper months", () => {
    // Cheaper half: 1,000 and 2,000. Average of all: 2,000.
    expect(suggestLimits(months(d))).toEqual([{ category: "restaurants", average: 200000, calm: 150000, limit: 150000 }]);
    expect(possible(months(d))).toBe(50000);
  });
  it("never asks for more than a quarter less at once", () =>
    expect(suggestLimits(months(data([20000, 20000, 380000, 380000])))[0]).toMatchObject({ average: 200000, calm: 20000, limit: 150000 }));
  it("suggests nothing for a category that is not used every month, or with two months", () => {
    expect(suggestLimits(months(data([0, 300000, 300000, 300000])))).toEqual([]);
    expect(suggestLimits(months(data([200000, 300000])))).toEqual([]);
  });
  it("compares the last complete month with the limit", () =>
    expect(budgetLines({ ...d, budgets: { restaurants: { limit: 180000, since: "2025-01" } } }, months(d))).toEqual({
      month: "2025-04", lines: [{ category: "restaurants", limit: 180000, spent: 200000, kept: 1, of: 4, judged: true }],
    }));
  it("leaves instalments and fixed expenses out: they cannot be cut this month", () => {
    const fixed = { ...d, commitments: [{ id: "c", kind: "expense" as const, name: "Cena", amount: 200000, approximate: false, category: "restaurants" as const, every: "month" as const, next: "2025-04-10", end: null, via: "debit" as const }] };
    expect(spentOn(months(fixed)[3]!, "restaurants")).toBe(0);
  });
});

describe("tips", () => {
  it("says nothing until there are two complete months", () => expect(tips(data([200000]), months(data([200000])), TODAY)).toEqual([]));
  it("puts spending more than income first, with a place to start", () => {
    const d = data([100000, 200000, 300000, 200000], [], 900000);
    expect(tips(d, months(d), TODAY)[0]).toMatchObject({ kind: "short", missing: 100000, start: { category: "restaurants" } });
  });
  it("notices a category that grew, and the shop behind it", () => {
    const d = data([100000, 100000, 100000, 200000]);
    expect(find(d, "up")).toMatchObject({ category: "restaurants", more: 100000, usual: 100000, shop: "TACOS UNO" });
    expect(find(d, "room")).toBeUndefined();
  });
  it("tells a loan's interest from other charges", () => {
    const cost: Extra[] = [[["INTERESES EFI", 20000]], [], [], []];
    expect(find(data([1, 1, 1, 1], cost), "fees")).toMatchObject({ amount: 20000, loan: true, card: false });
    expect(find(data([1, 1, 1, 1], [[["COMISION POR PAGO TARDIO", 20000]], [], [], []]), "fees")).toMatchObject({ loan: false, card: true });
  });
  it("lists subscriptions that repeat", () => {
    const subs: Extra = [["NETFLIX", 20000], ["SPOTIFY", 10000]];
    expect(find(data([1, 1, 1, 1], [subs, subs, subs, [...subs, ["DISNEY", 5000]]]), "subscriptions")).toMatchObject({ names: ["NETFLIX", "SPOTIFY"], amount: 30000 });
  });
  it("suggests setting aside half of what is left while the balance is low", () => {
    const tip = find(data([200000, 200000, 200000, 200000]), "buffer")!;
    expect(tip.aside).toBe(500000);
    expect(tip.months).toBeCloseTo(0.5);
  });
  it("respects a limit the person chose, and warns when it is passed", () => {
    const d = data([100000, 200000, 300000, 200000]);
    expect(find({ ...d, budgets: { restaurants: { limit: 250000, since: "2025-01" } } }, "room")).toBeUndefined();
    expect(find({ ...d, budgets: { restaurants: { limit: 150000, since: "2025-04" } } }, "over")).toMatchObject({ spent: 200000, limit: 150000 });
    // Set after that month: it cannot have been broken yet.
    expect(find({ ...d, budgets: { restaurants: { limit: 150000, since: "2025-05" } } }, "over")).toBeUndefined();
  });
});

it("finds highlights and how income is divided", () => {
  const d = data([100000, 200000, 300000, 200000]);
  expect(highlights(months(d))).toMatchObject({
    months: 4, kept: 4000000, cheapest: { month: "2025-01", spent: 900000 }, shop: { name: "RENTA", amount: 3200000 }, quietDays: { days: 28, of: 30 },
  });
  const split = incomeSplit(months(d))!;
  expect([split.needs, split.wants, split.left].map((v) => Math.round(v * 100))).toEqual([40, 10, 50]);
});

it("keeps limits and hidden tips in a backup, and rejects bad ones", () => {
  const good = { app: "bank-statement-digest", version: 2, statements: [], overrides: {}, budgets: { restaurants: { limit: 100000, since: "2025-01" } }, hidden: ["a"] };
  expect(parseBackup(JSON.stringify(good))).toMatchObject({ budgets: good.budgets, hidden: ["a"], yearHidden: false });
  expect(parseBackup(JSON.stringify({ ...good, yearHidden: true }))).toMatchObject({ yearHidden: true });
  for (const bad of [{ budgets: { nope: { limit: 1, since: "2025-01" } } }, { budgets: { restaurants: { limit: -1, since: "2025-01" } } }, { budgets: { restaurants: 5 } }, { hidden: [1] }, { yearHidden: "yes" }]) expect(parseBackup(JSON.stringify({ ...good, ...bad }))).toBeNull();
});

import { endingWithin, endMonth, remaining } from "./analyze";
import type { Category } from "./categories";
import { daysIn, monthIndex, monthOf } from "./dates";
import type { Budget, Data, Entry } from "./ledger";
import { averages, balanceNow, completeMonths, latestStatements, type MonthTotals } from "./trends";

/**
 * Suggestions come only from the person's own complete months, and every one
 * carries the numbers behind it. Nothing here is about investing.
 */

/** Categories a person can really change from one month to the next. */
export const FLEXIBLE: Category[] = [
  "restaurants", "groceries", "shopping", "entertainment", "subscriptions", "transport", "fuel", "travel", "home", "family", "cash",
];
const NEEDS: Category[] = ["groceries", "fuel", "transport", "utilities", "health", "education", "home", "housing", "taxes", "loans", "cards", "fees", "deferred"];
const WANTS: Category[] = ["restaurants", "subscriptions", "shopping", "travel", "entertainment"];

const RECENT = 6;
const PESO = 100;
export const recent = (months: MonthTotals[]): MonthTotals[] => completeMonths(months).slice(-RECENT);
const mean = (v: number[]) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0);
const total = (list: Entry[]) => list.reduce((a, e) => a + e.amount, 0);
const upTo100 = (v: number) => Math.ceil(v / (100 * PESO)) * 100 * PESO;

/** Spending decided this month: no instalments, loans or fixed expenses. */
const decided = (m: MonthTotals): Entry[] =>
  m.entries.filter((e) => e.counts === "out" && !e.commitment && (e.kind === "spend" || e.kind === "refund"));
export const spentOn = (m: MonthTotals, c: Category): number => Math.max(0, total(decided(m).filter((e) => e.category === c)));

// ------------------------------------------------------------------- budget

export interface Suggestion { category: Category; average: number; calm: number; limit: number }

/** A first step has to be reachable: never cut more than a quarter at once. */
const LARGEST_CUT = 0.25;

/**
 * Aim for what the person already managed, the average of the cheaper half of
 * their months, one step at a time. Only for categories they use every month.
 */
export function suggestLimits(months: MonthTotals[]): Suggestion[] {
  const used = recent(months);
  if (used.length < 3) return [];
  return FLEXIBLE.flatMap((category) => {
    const values = used.map((m) => spentOn(m, category)).sort((a, b) => a - b);
    const average = mean(values);
    if (values[0]! <= 0 || average < 300 * PESO) return [];
    const calm = mean(values.slice(0, Math.ceil(values.length / 2)));
    return [{ category, average, calm, limit: upTo100(Math.max(calm, average * (1 - LARGEST_CUT))) }];
  }).sort((a, b) => room(b) - room(a) || b.average - a.average);
}

/** What keeping the limit would free each month. */
export const room = (s: Suggestion): number => Math.max(0, s.average - s.limit);
const worthIt = (s: Suggestion) => room(s) >= 200 * PESO;
/** The limits worth starting a budget with. */
export const starterLimits = (months: MonthTotals[]): Suggestion[] => suggestLimits(months).filter(worthIt);
export const possible = (months: MonthTotals[]): number => starterLimits(months).reduce((a, s) => a + room(s), 0);

export interface BudgetLine { category: Category; limit: number; spent: number; kept: number; of: number; judged: boolean }

/** How each limit went in the last complete month, and how often it was kept. */
export function budgetLines(data: Data, months: MonthTotals[]): { month: string; lines: BudgetLine[] } | null {
  const used = recent(months);
  const last = used.at(-1);
  if (!last) return null;
  const lines = (Object.entries(data.budgets) as [Category, Budget][]).map(([category, { limit, since }]) => ({
    category, limit, judged: last.month >= since, spent: spentOn(last, category), kept: used.filter((m) => spentOn(m, category) <= limit).length, of: used.length,
  }));
  return { month: last.month, lines: lines.sort((a, b) => b.spent / b.limit - a.spent / a.limit) };
}

export interface Split { needs: number; wants: number; unsorted: number; left: number }

/** Shares of average income, to compare with the common 50/30/20 guide. */
export function incomeSplit(months: MonthTotals[]): Split | null {
  const used = recent(months);
  const income = mean(used.map((m) => m.income));
  if (used.length < 2 || income <= 0) return null;
  const share = (list: Category[]) => mean(used.map((m) => m.categories.filter((g) => list.includes(g.key)).reduce((a, g) => a + g.amount, 0))) / income;
  const needs = share(NEEDS), wants = share(WANTS);
  const spent = mean(used.map((m) => m.spent)) / income;
  return { needs, wants, unsorted: Math.max(0, spent - needs - wants), left: 1 - spent };
}

// --------------------------------------------------------------------- tips

export type Tip = { id: string } & (
  | { kind: "short"; missing: number; start: Suggestion | null }
  | { kind: "fees"; amount: number; months: number; card: boolean; loan: boolean }
  | { kind: "over"; category: Category; spent: number; limit: number }
  | { kind: "up"; category: Category; more: number; usual: number; shop: string | null }
  | { kind: "debt"; share: number }
  | { kind: "room"; suggestion: Suggestion }
  | { kind: "small"; count: number; amount: number; shop: string }
  | { kind: "subscriptions"; names: string[]; amount: number }
  | { kind: "buffer"; months: number; aside: number }
  | { kind: "ending"; amount: number; month: string; count: number }
);

/** The shop that weighs most in a list, if any. */
function mainShop(list: Entry[]): string | null {
  const sums = new Map<string, number>();
  for (const e of list) sums.set(e.name, (sums.get(e.name) ?? 0) + e.amount);
  return [...sums].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** The steps worth taking now, most important first. */
export function tips(data: Data, months: MonthTotals[], today: string): Tip[] {
  const used = recent(months);
  const last = used.at(-1);
  const a = averages(months);
  if (!last || !a) return [];
  const out: Tip[] = [];
  const add = (tip: Tip) => out.push({ ...tip, id: `${last.month}|${tip.id}` });
  const suggestions = starterLimits(months);

  if (a.income > 0 && a.spent > a.income) add({ id: "short", kind: "short", missing: a.spent - a.income, start: suggestions[0] ?? null });

  const fees = used.flatMap((m) => m.entries.filter((e) => e.counts === "out" && e.category === "fees"));
  if (total(fees) >= 100 * PESO) {
    const loan = fees.filter((e) => /\bEFI\b|EFECTIVO|PRESTAMO/i.test(e.note));
    add({ id: "fees", kind: "fees", amount: total(fees), months: used.length, card: loan.length < fees.length, loan: loan.length > 0 });
  }

  const told = new Set<Category>();
  for (const l of (budgetLines(data, months)?.lines ?? []).filter((x) => x.judged && x.spent > x.limit).slice(0, 3)) {
    told.add(l.category);
    add({ id: `over-${l.category}`, kind: "over", category: l.category, spent: l.spent, limit: l.limit });
  }

  if (used.length >= 3) {
    const up = FLEXIBLE.filter((c) => !told.has(c)).map((category) => {
      const usual = mean(used.slice(0, -1).map((m) => spentOn(m, category)));
      return { category, usual, more: spentOn(last, category) - usual };
    }).filter((x) => x.usual > 0 && x.more >= 300 * PESO && x.more >= x.usual * 0.2).sort((x, y) => y.more - x.more).slice(0, 2);
    for (const x of up) {
      told.add(x.category);
      add({ id: `up-${x.category}`, kind: "up", ...x, shop: mainShop(decided(last).filter((e) => e.category === x.category)) });
    }
  }

  if (a.income > 0 && a.debt / a.income > 0.3) add({ id: "debt", kind: "debt", share: a.debt / a.income });

  // A limit already chosen by the person is theirs: do not suggest another.
  for (const s of suggestions.filter((x) => !told.has(x.category) && !data.budgets[x.category]).slice(0, 2)) {
    add({ id: `room-${s.category}`, kind: "room", suggestion: s });
  }

  const small = used.flatMap((m) => decided(m).filter((e) => e.amount > 0 && e.amount < 200 * PESO));
  const count = Math.round(small.length / used.length);
  const smallAmount = Math.round(total(small) / used.length);
  if (count >= 12 && smallAmount >= 1000 * PESO) add({ id: "small", kind: "small", count, amount: smallAmount, shop: mainShop(small)! });

  const subs = new Map<string, number>();
  for (const e of decided(last)) if (e.category === "subscriptions" && e.amount > 0) subs.set(e.name, (subs.get(e.name) ?? 0) + e.amount);
  const repeated = [...subs].filter(([name]) => used.slice(0, -1).some((m) => m.entries.some((e) => e.name === name)));
  if (repeated.length >= 2) add({ id: "subscriptions", kind: "subscriptions", names: repeated.map(([n]) => n), amount: repeated.reduce((x, [, v]) => x + v, 0) });

  const now = balanceNow(data);
  const covers = now && a.spent > 0 ? Math.max(0, now.balance + now.setAside) / a.spent : null;
  const spare = a.income - a.spent;
  if (covers !== null && covers < 3 && spare >= 200 * PESO) {
    add({ id: "buffer", kind: "buffer", months: covers, aside: Math.floor(spare / 2 / (100 * PESO)) * 100 * PESO });
  }

  const ending = latestStatements(data).flatMap((s) => endingWithin(s, 2).filter((p) => remaining(p) > 0)
    .map((p) => ({ month: endMonth(s, p), amount: p.payment }))).filter((p) => p.month >= monthOf(today));
  const freed = ending.reduce((x, p) => x + p.amount, 0);
  if (freed >= 100 * PESO) add({ id: "ending", kind: "ending", amount: freed, count: ending.length, month: ending.map((p) => p.month).sort().at(-1)! });

  return out;
}

// --------------------------------------------------------------- highlights

export interface Highlights {
  months: number;
  /** Kept over all the months together. */
  kept: number | null;
  cheapest: { month: string; spent: number } | null;
  down: { category: Category; less: number } | null;
  shop: { name: string; amount: number; count: number } | null;
  quietDays: { month: string; days: number; of: number };
  weekday: { weekday: number; share: number } | null;
}

export function highlights(months: MonthTotals[]): Highlights | null {
  const used = recent(months);
  const last = used.at(-1);
  if (!last || used.length < 2) return null;
  const purchases = used.flatMap((m) => decided(m).filter((e) => e.kind === "spend" && e.amount > 0 && e.key?.startsWith("shop:")));
  const shops = new Map<string, { name: string; amount: number; count: number }>();
  const days = Array<number>(7).fill(0);
  for (const e of purchases) {
    const s = shops.get(e.name) ?? { name: e.name, amount: 0, count: 0 };
    s.amount += e.amount;
    s.count += 1;
    shops.set(e.name, s);
    days[new Date(`${e.date}T00:00:00Z`).getUTCDay()]! += 1;
  }
  const kept = used.reduce((a, m) => a + m.income - m.spent, 0);
  const down = FLEXIBLE.map((category) => ({ category, less: mean(used.slice(0, -1).map((m) => spentOn(m, category))) - spentOn(last, category) }))
    .sort((a, b) => b.less - a.less)[0]!;
  const busy = days.indexOf(Math.max(...days));
  const of = daysIn(monthIndex(last.month));
  return {
    months: used.length,
    kept: used.every((m) => m.income > 0) && kept > 0 ? kept : null,
    cheapest: used.length >= 3 ? used.map((m) => ({ month: m.month, spent: m.spent })).sort((a, b) => a.spent - b.spent)[0]! : null,
    down: down.less >= 200 * PESO ? down : null,
    shop: [...shops.values()].sort((a, b) => b.amount - a.amount)[0] ?? null,
    quietDays: { month: last.month, of, days: of - new Set(decided(last).filter((e) => e.amount > 0).map((e) => e.date)).size },
    weekday: purchases.length >= 20 && days[busy]! / purchases.length >= 0.2 ? { weekday: busy, share: days[busy]! / purchases.length } : null,
  };
}

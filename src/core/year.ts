import { isDeferred, isLoan, type Group } from "./analyze";
import { guessCategory, merchantName, type Category } from "./categories";
import { fromDay, monthOf, toDay } from "./dates";
import type { Data, Entry } from "./ledger";
import { completeMonths, type MonthTotals } from "./trends";

/**
 * The story of one calendar year: the single moments that averages hide.
 * Months with missing days still add to the year, but they never compete for
 * "highest" or "lowest", because they would win or lose for the wrong reason.
 */
export interface YearReview {
  year: string;
  /** January to December; null where no statement reaches. */
  months: { month: string; spent: number; kept: number | null; complete: boolean }[];
  complete: number;
  movements: number;
  spent: number;
  highest: { month: string; spent: number; usual: number; because: { category: Category; more: number } | null } | null;
  lowest: { month: string; spent: number } | null;
  /** Over the complete months with income. */
  saved: { total: number; months: number; positive: number; best: { month: string; kept: number }; worst: { month: string; kept: number } } | null;
  purchases: Purchase[];
  categories: Group<Category>[];
  often: { name: string; count: number; amount: number } | null;
  most: { name: string; count: number; amount: number } | null;
  places: { all: number; once: number };
  day: { date: string; amount: number; count: number; top: string } | null;
  quiet: { from: string; to: string; days: number } | null;
  /** Small things that only show once they are added up. */
  piles: { kind: "small" | "subscriptions" | "fees" | "cash"; amount: number; count: number }[];
}

export interface Purchase {
  name: string; date: string; amount: number; category: Category;
  /** Number of monthly payments, when it was bought that way. */
  over: number | null;
  /** Someone is paying it back. */
  returned: boolean;
}

const PESO = 100;
const SMALL = 200 * PESO;
const TOP = 5;
const total = (list: Entry[]) => list.reduce((a, e) => a + e.amount, 0);
const max = <T>(list: T[], by: (x: T) => number): T | null => list.reduce<T | null>((a, x) => (a === null || by(x) > by(a) ? x : a), null);

/** Years worth telling, newest first: at least two complete months. */
export function yearsToTell(months: MonthTotals[]): string[] {
  const count = new Map<string, number>();
  for (const m of completeMonths(months)) count.set(m.month.slice(0, 4), (count.get(m.month.slice(0, 4)) ?? 0) + 1);
  return [...count].filter(([, n]) => n >= 2).map(([y]) => y).sort().reverse();
}

/** The year to offer on the first screen: only as it ends, and during the next January. */
export function yearInSeason(months: MonthTotals[], today: string): string | null {
  const y = Number(today.slice(0, 4));
  const year = today.slice(5, 7) === "12" ? String(y) : today.slice(5, 7) === "01" ? String(y - 1) : null;
  return year && yearsToTell(months).includes(year) ? year : null;
}

export function yearReview(data: Data, months: MonthTotals[], year: string): YearReview {
  const mine = months.filter((m) => m.month.startsWith(year));
  const complete = completeMonths(mine);
  const entries = mine.flatMap((m) => m.entries);
  const out = entries.filter((e) => e.counts === "out");
  const bought = withoutReturned(entries).filter((e) => !e.commitment && e.category !== "cash");
  const monthly = boughtMonthly(data, year);
  const single = [...bought.filter((e) => !isRegular(e, bought)).map((e): Purchase => ({ name: e.name, date: e.date, amount: e.amount, category: e.category, over: null, returned: false })), ...monthly];
  const visits: Visit[] = [...bought.filter((e) => e.key?.startsWith("shop:")), ...monthly];
  const shops = byShop(visits);
  const fees = out.filter((e) => e.category === "fees");
  const cash = out.filter((e) => e.category === "cash" && e.amount > 0);
  const subscriptions = out.filter((e) => e.category === "subscriptions");
  const small = bought.filter((e) => e.amount < SMALL && e.category !== "subscriptions");
  const pile = (kind: YearReview["piles"][number]["kind"], list: Entry[]) => ({ kind, amount: total(list), count: list.length });

  return {
    year,
    months: Array.from({ length: 12 }, (_, i) => {
      const month = `${year}-${String(i + 1).padStart(2, "0")}`;
      const m = mine.find((x) => x.month === month);
      const whole = m !== undefined && !m.gaps.length;
      return { month, spent: Math.max(0, m?.spent ?? 0), kept: whole && m.income > 0 ? m.income - m.spent : null, complete: whole };
    }),
    complete: complete.length,
    movements: entries.length,
    spent: total(out),
    ...extremes(complete),
    saved: savings(complete),
    purchases: [...single].sort((a, b) => b.amount - a.amount).slice(0, TOP),
    categories: categories(out),
    often: max(shops.filter((s) => s.count >= 3), (s) => s.count),
    // A rent paid by card is not a favourite shop.
    most: max(byShop(visits.filter((e) => e.category !== "housing")), (s) => s.amount),
    places: { all: shops.length, once: shops.filter((s) => s.count === 1).length },
    day: biggestDay(single),
    quiet: quietDays(complete),
    piles: [pile("small", small), pile("subscriptions", subscriptions), pile("fees", fees), pile("cash", cash)]
      .filter((p) => p.amount >= 100 * PESO).sort((a, b) => b.amount - a.amount),
  };
}

function extremes(complete: MonthTotals[]): Pick<YearReview, "highest" | "lowest"> {
  if (complete.length < 2) return { highest: null, lowest: null };
  const high = max(complete, (m) => m.spent)!;
  const low = max(complete, (m) => -m.spent)!;
  const others = complete.filter((m) => m !== high);
  const usually = (c: Category) => others.reduce((a, m) => a + (m.categories.find((g) => g.key === c)?.amount ?? 0), 0) / others.length;
  const because = max(high.categories.map((g) => ({ category: g.key, more: Math.round(g.amount - usually(g.key)) })), (x) => x.more);
  return {
    highest: {
      month: high.month, spent: high.spent, usual: Math.round(others.reduce((a, m) => a + m.spent, 0) / others.length),
      because: because && because.more >= 100 * PESO ? because : null,
    },
    lowest: { month: low.month, spent: low.spent },
  };
}

function savings(complete: MonthTotals[]): YearReview["saved"] {
  const known = complete.filter((m) => m.income > 0).map((m) => ({ month: m.month, kept: m.income - m.spent }));
  if (known.length < 2) return null;
  return {
    total: known.reduce((a, m) => a + m.kept, 0), months: known.length, positive: known.filter((m) => m.kept > 0).length,
    best: max(known, (m) => m.kept)!, worst: max(known, (m) => -m.kept)!,
  };
}

/** Purchases, except the ones refunded in full by the same shop. */
function withoutReturned(entries: Entry[]): Entry[] {
  const spent = entries.filter((e) => e.kind === "spend" && e.amount > 0);
  for (const r of entries.filter((e) => e.kind === "refund" && !e.commitment)) {
    const i = spent.findIndex((e) => e.key !== null && e.key === r.key && e.amount === -r.amount && e.date <= r.date);
    if (i >= 0) spent.splice(i, 1);
  }
  return spent;
}

type Visit = Pick<Purchase, "name" | "amount" | "category">;

function byShop(visits: Visit[]): { name: string; count: number; amount: number }[] {
  const shops = new Map<string, { name: string; count: number; amount: number }>();
  for (const e of visits) {
    const s = shops.get(e.name) ?? { name: e.name, count: 0, amount: 0 };
    s.count += 1;
    s.amount += e.amount;
    shops.set(e.name, s);
  }
  return [...shops.values()];
}

/** Rent or a school fee nobody registered: about the same amount in three months or more. */
function isRegular(e: Entry, bought: Entry[]): boolean {
  if (e.key === null) return false;
  const alike = bought.filter((x) => x.key === e.key && Math.abs(x.amount - e.amount) <= e.amount * 0.15);
  return new Set(alike.map((x) => monthOf(x.date))).size >= 3;
}

/** Purchases paid monthly: each counts once, whole, on the day it was bought. */
function boughtMonthly(data: Data, year: string): Purchase[] {
  const plans = new Map<string, Purchase>();
  for (const p of data.statements.flatMap((s) => s.plans)) {
    // Cash loans and balances moved to monthly payments are not purchases.
    if (!p.date.startsWith(year) || isLoan(p) || isDeferred(p)) continue;
    const name = merchantName(p.description);
    plans.set(`${p.date}|${name}|${p.original}`, {
      name, date: p.date, amount: p.original, category: data.overrides[name] ?? guessCategory(name), over: p.total,
      returned: data.incomes.some((i) => i.kind === "payback" && i.currency === "MXN" && i.amount === p.payment),
    });
  }
  return [...plans.values()];
}

function categories(out: Entry[]): Group<Category>[] {
  const groups = new Map<Category, Group<Category>>();
  for (const e of out) {
    const g = groups.get(e.category) ?? { key: e.category, amount: 0, count: 0 };
    g.amount += e.amount;
    g.count += 1;
    groups.set(e.category, g);
  }
  return [...groups.values()].filter((g) => g.amount > 0 && g.key !== "uncategorised").sort((a, b) => b.amount - a.amount).slice(0, TOP);
}

function biggestDay(purchases: Purchase[]): YearReview["day"] {
  const amount = (list: Purchase[]) => list.reduce((a, p) => a + p.amount, 0);
  const days = new Map<string, Purchase[]>();
  for (const e of purchases) days.set(e.date, [...(days.get(e.date) ?? []), e]);
  const best = max([...days], ([, list]) => amount(list));
  return best && { date: best[0], amount: amount(best[1]), count: best[1].length, top: max(best[1], (e) => e.amount)!.name };
}

/** The longest run of days without buying anything, only where every day is known. */
function quietDays(complete: MonthTotals[]): YearReview["quiet"] {
  let best: YearReview["quiet"] = null;
  let run = 0;
  let previous = 0;
  for (const m of complete) {
    const busy = new Set(m.entries.filter((e) => e.kind === "spend" && e.amount > 0 && !e.commitment).map((e) => e.date));
    for (let d = toDay(`${m.month}-01`); monthOf(fromDay(d)) === m.month; d += 1) {
      // A missing month between two complete ones ends the run.
      if (busy.has(fromDay(d))) run = 0;
      else run = d === previous + 1 ? run + 1 : 1;
      previous = d;
      if (run > (best?.days ?? 1)) best = { from: fromDay(d - run + 1), to: fromDay(d), days: run };
    }
  }
  return best;
}

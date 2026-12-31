import { schedule, type Group } from "./analyze";
import type { Category } from "./categories";
import { occurrences, perMonth, type Commitment } from "./commitments";
import { dateIn, daysIn, fromDay, monthFrom, monthIndex, monthOf, toDay } from "./dates";
import { EVERYDAY } from "./insights";
import { received } from "./income";
import { isDebt, type Data, type Entry } from "./ledger";

export interface Gap { account: string; from: string; to: string }

export interface MonthTotals {
  month: string;
  income: number;
  /** Money in that nobody has confirmed as income. */
  unconfirmed: number;
  spent: number;
  debt: number;
  /** Paid to cards whose purchases are already counted. */
  cardPayments: number;
  categories: Group<Category>[];
  entries: Entry[];
  /** Days no statement covers. A month with gaps is never used in an average. */
  gaps: Gap[];
}

interface Account { name: string; periods: { from: number; to: number }[] }

function accounts(data: Data): Account[] {
  const map = new Map<string, Account>();
  const add = (key: string, name: string, s: { periodStart: string; periodEnd: string }) => {
    const a = map.get(key) ?? { name, periods: [] };
    a.periods.push({ from: toDay(s.periodStart), to: toDay(s.periodEnd) });
    map.set(key, a);
  };
  for (const s of data.statements) add(`card|${s.card}`, s.card, s);
  for (const d of data.debits) add(`debit|${d.account}|${d.own ?? ""}`, d.account, d);
  const all = [...map.values()];
  for (const a of all) a.periods.sort((x, y) => x.from - y.from);
  return all;
}

const lastDay = (a: Account) => Math.max(...a.periods.map((p) => p.to));

function gapsIn(month: number, list: Account[]): Gap[] {
  const newest = Math.max(...list.map(lastDay));
  const first = toDay(dateIn(month, 1));
  const last = toDay(dateIn(month, 31));
  return list.flatMap((a) => {
    // An account without statements for over two months is taken as closed.
    if (lastDay(a) < first && newest - lastDay(a) > 75) return [];
    const gaps: Gap[] = [];
    let day = first;
    for (const p of a.periods) {
      if (p.to < day || p.from > last) continue;
      if (p.from > day) gaps.push({ account: a.name, from: fromDay(day), to: fromDay(p.from - 1) });
      day = Math.max(day, p.to + 1);
    }
    if (day <= last) gaps.push({ account: a.name, from: fromDay(day), to: fromDay(last) });
    return gaps;
  });
}

const sum = (entries: Entry[]) => entries.reduce((a, e) => a + e.amount, 0);
const mean = (values: number[]) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0);

/** Every calendar month touched by a statement, oldest first. */
export function monthlyTotals(data: Data, entries: Entry[]): MonthTotals[] {
  const list = accounts(data);
  if (!list.length) return [];
  const first = monthIndex(fromDay(Math.min(...list.flatMap((a) => a.periods.map((p) => p.from)))));
  const last = monthIndex(fromDay(Math.max(...list.map(lastDay))));
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const month = monthFrom(first + i);
    const mine = entries.filter((e) => monthOf(e.date) === month);
    const out = mine.filter((e) => e.counts === "out");
    const groups = new Map<Category, Group<Category>>();
    for (const e of out) {
      const g = groups.get(e.category) ?? { key: e.category, amount: 0, count: 0 };
      g.amount += e.amount;
      g.count += 1;
      groups.set(e.category, g);
    }
    return {
      month, entries: mine, spent: sum(out), income: -sum(mine.filter((e) => e.counts === "in")),
      unconfirmed: -sum(mine.filter((e) => e.kind === "deposit")),
      debt: sum(out.filter(isDebt)), cardPayments: sum(mine.filter((e) => e.kind === "card")),
      categories: [...groups.values()].sort((a, b) => b.amount - a.amount), gaps: gapsIn(first + i, list),
    };
  });
}

export const completeMonths = (months: MonthTotals[]): MonthTotals[] => months.filter((m) => !m.gaps.length);

/** The month to open first: the last complete one, or the one with the fewest missing days. */
export function bestMonth(months: MonthTotals[]): string {
  const complete = completeMonths(months);
  if (complete.length) return complete[complete.length - 1]!.month;
  const missing = (m: MonthTotals) => m.gaps.reduce((a, g) => a + toDay(g.to) - toDay(g.from) + 1, 0);
  return [...months].sort((a, b) => missing(a) - missing(b))[0]?.month ?? "";
}

// ----------------------------------------------------------- averages, trends

const RECENT = 6;
export const AVERAGE_FROM = 2;
export const TREND_FROM = 3;

export interface Averages { months: number; income: number; spent: number; debt: number }

export function averages(months: MonthTotals[]): Averages | null {
  const used = completeMonths(months).slice(-RECENT);
  if (used.length < AVERAGE_FROM) return null;
  return {
    months: used.length, income: mean(used.map((m) => m.income)), spent: mean(used.map((m) => m.spent)), debt: mean(used.map((m) => m.debt)),
  };
}

export interface Change { category: Category; latest: number; usual: number; history: number[] }

/** How the last complete month differs from the ones before it, biggest change first. */
export function changes(months: MonthTotals[]): { month: string; list: Change[] } | null {
  const used = completeMonths(months).slice(-RECENT);
  if (used.length < TREND_FROM) return null;
  const amount = (m: MonthTotals, c: Category) => m.categories.find((g) => g.key === c)?.amount ?? 0;
  const all = new Set(used.flatMap((m) => m.categories.map((g) => g.key)));
  const list = [...all].map((category) => {
    const history = used.map((m) => amount(m, category));
    return { category, history, latest: history[history.length - 1]!, usual: mean(history.slice(0, -1)) };
  });
  const size = (c: Change) => Math.abs(c.latest - c.usual);
  return { month: used[used.length - 1]!.month, list: list.filter((c) => size(c) >= 10_000).sort((a, b) => size(b) - size(a)) };
}

// ----------------------------------------------------------------- prediction

export interface Prediction {
  month: string;
  months: number;
  /** Known: card instalments, fixed expenses and loans. */
  instalments: number;
  fixed: number;
  /** What others will pay back, which lowers spending. */
  payback: number;
  /** Everything else, from the cheapest to the most expensive recent month. */
  usual: { low: number; middle: number; high: number };
  income: number;
  oneOffs: Entry[];
  /** Fixed expenses never seen in the statements, which may be inside "usual". */
  unseen: Commitment[];
}

export function latestStatements(data: Data): Data["statements"] {
  const latest = new Map<string, Data["statements"][number]>();
  for (const s of data.statements) if (s.periodEnd > (latest.get(s.card)?.periodEnd ?? "")) latest.set(s.card, s);
  return [...latest.values()];
}

/** Card instalments already known for a month. */
export const instalmentsIn = (data: Data, month: string): number =>
  latestStatements(data).reduce((a, s) => a + (schedule(s).find((x) => x.month === month)?.amount ?? 0), 0);

export function predict(data: Data, months: MonthTotals[], month: string): Prediction | null {
  const used = completeMonths(months).slice(-RECENT);
  if (used.length < TREND_FROM) return null;

  const seenIn = new Map<string, Set<string>>();
  for (const m of used) for (const e of m.entries) if (e.key) seenIn.set(e.key, (seenIn.get(e.key) ?? new Set()).add(m.month));
  const oneOffs: Entry[] = [];
  const usual = used.map((m) => {
    // Card instalments and linked payments are counted from their own plans.
    const rest = m.entries.filter((e) => e.counts === "out" && !e.commitment && !["instalment", "deferred"].includes(e.kind) &&
      !(e.kind === "loan" && e.source === "card"));
    const total = sum(rest);
    const rare = rest.filter((e) => e.kind === "spend" && !EVERYDAY.includes(e.category) && e.amount >= 200_000 &&
      e.amount > total * 0.05 && (seenIn.get(e.key ?? "")?.size ?? 1) < 2);
    oneOffs.push(...rare);
    return total - sum(rare);
  });

  const instalments = instalmentsIn(data, month);
  const index = monthIndex(month);
  const payback = data.incomes.filter((i) => i.kind === "payback")
    .reduce((a, i) => a + (received(i, data.rate).mxn ?? 0) * occurrences(i, dateIn(index, 1), dateIn(index, daysIn(index))).length, 0);
  const due = data.commitments.map((c) => ({ c, times: occurrences(c, dateIn(index, 1), dateIn(index, daysIn(index))).length }))
    .filter((x) => x.times > 0);
  const linked = new Set(used.flatMap((m) => m.entries.flatMap((e) => (e.commitment ? [e.commitment] : []))));
  return {
    month, months: used.length, instalments, payback, fixed: due.reduce((a, x) => a + x.c.amount * x.times, 0),
    usual: { low: Math.max(0, Math.min(...usual)), middle: Math.max(0, mean(usual)), high: Math.max(0, ...usual) },
    income: mean(used.map((m) => m.income)),
    oneOffs: oneOffs.sort((a, b) => b.amount - a.amount),
    unseen: due.map((x) => x.c).filter((c) => !linked.has(c.id)),
  };
}

// ------------------------------------------------------------------- health

export interface Health {
  months: number;
  /** Shares of average income; null when no income was read. */
  kept: number | null;
  debt: number | null;
  fixed: number | null;
  runway: { months: number; balance: number; date: string } | null;
}

export function balanceNow(data: Data): { balance: number; setAside: number; date: string } | null {
  const latest = new Map<string, Data["debits"][number]>();
  for (const d of data.debits) {
    const key = `${d.account}|${d.own ?? ""}`;
    if (d.periodEnd > (latest.get(key)?.periodEnd ?? "")) latest.set(key, d);
  }
  const list = [...latest.values()];
  if (!list.length) return null;
  return {
    balance: list.reduce((a, d) => a + d.closing, 0), setAside: list.reduce((a, d) => a + d.setAside, 0),
    date: list.map((d) => d.periodEnd).sort()[0]!,
  };
}

export function health(data: Data, months: MonthTotals[], today: string): Health | null {
  const a = averages(months);
  if (!a) return null;
  const share = (part: number) => (a.income > 0 ? part / a.income : null);
  const now = balanceNow(data);
  const fixed = data.commitments.filter((c) => c.kind === "expense" && (c.end === null || c.end >= today));
  return {
    months: a.months, kept: share(a.income - a.spent), debt: share(a.debt),
    fixed: fixed.length ? share(fixed.reduce((x, c) => x + perMonth(c), 0)) : null,
    runway: now && a.spent > 0 ? { months: Math.max(0, now.balance) / a.spent, balance: now.balance, date: now.date } : null,
  };
}

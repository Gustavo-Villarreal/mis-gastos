import { digest, schedule, type Digest, type Line, type Overrides } from "./analyze";
import type { Category } from "./categories";
import type { Statement } from "./types";

const DAY_MS = 86_400_000;

/** Seven plain groups that make the total easy to read. The order never changes. */
export const GROUPS = {
  food: ["groceries", "restaurants"],
  travel: ["fuel", "transport", "travel"],
  leisure: ["shopping", "entertainment", "subscriptions"],
  home: ["housing", "utilities", "home"],
  care: ["health", "education"],
  debt: ["loans", "cards", "deferred", "fees"],
  rest: ["family", "taxes", "cash", "other", "uncategorised"],
} satisfies Record<string, Category[]>;
export type GroupKey = keyof typeof GROUPS;

export interface GroupTotal {
  key: GroupKey;
  amount: number;
  categories: Digest["categories"];
}

export function groupTotals(d: Pick<Digest, "categories">): GroupTotal[] {
  return (Object.keys(GROUPS) as GroupKey[])
    .map((key) => {
      const categories = d.categories.filter((c) => (GROUPS[key] as Category[]).includes(c.key));
      return { key, categories, amount: categories.reduce((a, c) => a + c.amount, 0) };
    })
    .filter((g) => g.categories.length > 0);
}

/** The statement right before this one, if it was imported. */
export function previousStatement(st: Statement, all: Statement[]): Statement | undefined {
  return all.find((s) => {
    const gap = Date.parse(st.periodStart) - Date.parse(s.periodEnd);
    return s.card === st.card && gap >= 0 && gap <= 5 * DAY_MS;
  });
}

/** This statement and the ones right before it, newest first, without gaps. */
export function recentStatements(st: Statement, all: Statement[], limit: number): Statement[] {
  const chain = [st];
  for (let s = previousStatement(st, all); s && chain.length < limit; s = previousStatement(s, all)) chain.push(s);
  return chain;
}

const sum = (lines: Line[]) => lines.reduce((a, l) => a + l.amount, 0);

// ---------------------------------------------------------------- day by day

export interface DayPoint { date: string; amount: number; running: number; biggest: Line | null }

/** Purchases made each day. Instalments are left out: they all post on the last day. */
export function dailyPurchases(st: Statement, d: Digest): DayPoint[] {
  const first = Date.parse(st.periodStart);
  const days = Math.round((Date.parse(st.periodEnd) - first) / DAY_MS) + 1;
  const points: DayPoint[] = Array.from({ length: days }, (_, i) => ({
    date: new Date(first + i * DAY_MS).toISOString().slice(0, 10), amount: 0, running: 0, biggest: null,
  }));
  for (const l of d.lines) {
    if (l.kind !== "purchase" && l.kind !== "refund") continue;
    // A purchase can post late, with a date before the period starts.
    const i = Math.min(days - 1, Math.max(0, Math.round((Date.parse(l.date) - first) / DAY_MS)));
    const p = points[i]!;
    p.amount += l.amount;
    if (l.amount > (p.biggest?.amount ?? 0)) p.biggest = l;
  }
  let running = 0;
  for (const p of points) p.running = running += p.amount;
  return points;
}

// --------------------------------------------------------------- quick stats

export interface Stats {
  perDay: number;
  biggest: Line | null;
  mostVisited: { merchant: string; count: number } | null;
  /** 0 = Sunday, as in Date.getUTCDay. */
  topWeekday: { weekday: number; amount: number } | null;
  creditUsed: { ratio: number; owed: number; limit: number } | null;
  fees: number;
}

export function quickStats(st: Statement, d: Digest): Stats {
  const purchases = d.lines.filter((l) => l.kind === "purchase");
  const visits = new Map<string, number>();
  const weekdays = new Map<number, number>();
  const spent = sum(purchases);
  for (const l of purchases) {
    visits.set(l.merchant, (visits.get(l.merchant) ?? 0) + 1);
    // One exceptional purchase would otherwise decide the weekday.
    if (isOneOff(l, spent)) continue;
    const w = new Date(l.date).getUTCDay();
    weekdays.set(w, (weekdays.get(w) ?? 0) + l.amount);
  }
  const top = <K>(m: Map<K, number>) => [...m].sort((a, b) => b[1] - a[1])[0];
  const visited = top(visits);
  const weekday = top(weekdays);
  const owed = st.summary.payToAvoidInterest + st.plans.reduce((a, p) => a + p.pending, 0);
  const points = dailyPurchases(st, d);
  return {
    perDay: Math.round((points[points.length - 1]?.running ?? 0) / Math.max(1, points.length)),
    biggest: purchases.reduce<Line | null>((a, l) => (!a || l.amount > a.amount ? l : a), null),
    mostVisited: visited && visited[1] > 1 ? { merchant: visited[0], count: visited[1] } : null,
    topWeekday: weekday ? { weekday: weekday[0], amount: weekday[1] } : null,
    creditUsed: st.creditLimit ? { ratio: owed / st.creditLimit, owed, limit: st.creditLimit } : null,
    fees: d.fees,
  };
}

// ------------------------------------------------------------ next statement

const RECURRING: Category[] = ["utilities", "subscriptions"];
/** Everyday spending is expected to repeat however large a single purchase is. */
export const EVERYDAY: Category[] = [...RECURRING, "groceries", "restaurants", "fuel"];

export interface Forecast {
  /** Known: instalments and loan payments already agreed. */
  committed: number;
  /** Estimates: averages of the periods used. */
  recurring: number;
  usual: number;
  total: number;
  periods: number;
  /** Large single purchases in this period that were not assumed to repeat. */
  oneOffs: Line[];
}

function isOneOff(l: Line, purchasesTotal: number): boolean {
  return l.kind === "purchase" && !EVERYDAY.includes(l.category) && l.amount >= 200_000 && l.amount > purchasesTotal * 0.05;
}

export function forecast(st: Statement, all: Statement[], overrides: Overrides): Forecast {
  const periods = recentStatements(st, all, 3).map((s) => {
    const lines = digest(s, overrides).lines.filter((l) => l.kind === "purchase" || l.kind === "refund");
    const total = sum(lines);
    const oneOffs = lines.filter((l) => isOneOff(l, total));
    const recurring = sum(lines.filter((l) => RECURRING.includes(l.category)));
    return { oneOffs, recurring, usual: total - recurring - sum(oneOffs) };
  });
  const average = (pick: (p: (typeof periods)[number]) => number) =>
    Math.max(0, Math.round(periods.reduce((a, p) => a + pick(p), 0) / periods.length));
  const committed = schedule(st)[0]?.amount ?? 0;
  const recurring = average((p) => p.recurring);
  const usual = average((p) => p.usual);
  return {
    committed, recurring, usual,
    total: committed + recurring + usual,
    periods: periods.length,
    oneOffs: periods[0]!.oneOffs.sort((a, b) => b.amount - a.amount),
  };
}

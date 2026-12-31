import { guessCategory, merchantName, type Category } from "./categories";
import type { Movement, Plan, Statement } from "./types";

export type Kind =
  | "purchase"
  | "instalment" // this month's share of an instalment purchase
  | "loan" // repayment of an "Efectivo Inmediato" cash loan
  | "deferred" // existing charges the bank moved into instalments
  | "fee"
  | "refund"
  | "payment" // paying the card itself: not spending
  | "full-price"; // full price of a purchase that is billed monthly: not spending

const INSTALMENT = /^(\d{2}) DE (\d{2}) /i;
const LOAN = /EFECTIVO INMEDIATO/i;
const DEFERRED = /ABONO POR TRASP/i;
const FEE = /^\*? ?(INTERES|IVA\b|COMISION|ANUALIDAD|GASTOS? DE COBRANZA)/i;
const CARD_PAYMENT = /^(SU |BMOVIL\.? ?|BNET\.? ?)?PAGO\b|PAGO (TDC|TARJETA|INTERBANCARIO)|^SPEI\b/i;

export function classify(m: Movement): Kind {
  if (m.proven) return m.proven;
  const text = m.description;
  if (DEFERRED.test(text)) return "deferred";
  if (m.amount < 0) return CARD_PAYMENT.test(text) ? "payment" : "refund";
  if (INSTALMENT.test(text)) return LOAN.test(text) ? "loan" : "instalment";
  if (/ A \d{1,2} MESES\b/i.test(text)) return "full-price";
  if (FEE.test(text)) return "fee";
  return "purchase";
}

/**
 * Recognise charges that only look like purchases. When BBVA moves a balance to
 * monthly payments it lists the full amount again, plus a fee, under names that
 * vary. They are accepted only if they explain the printed total exactly.
 */
export function settle(st: Statement): Statement {
  const movements: Movement[] = st.movements.map(({ proven: _, ...m }) => m);
  const day = (iso: string) => Date.parse(iso) / 86_400_000;
  const purchases = movements.filter((m) => classify(m) === "purchase");
  const excess = purchases.reduce((a, m) => a + m.amount, 0) - st.summary.regularCharges;
  if (excess > 0) {
    const plans = [...st.plans];
    const candidates: { m: Movement; as: "full-price" | "fee" }[] = [];
    for (const m of purchases) {
      const plan = plans.findIndex((p) => p.original === m.amount && Math.abs(day(p.date) - day(m.date)) <= 7);
      if (plan >= 0) {
        plans.splice(plan, 1);
        candidates.push({ m, as: "full-price" });
      } else if (m.amount === st.summary.fees) candidates.push({ m, as: "fee" });
    }
    for (const c of addingTo(candidates, excess) ?? []) c.m.proven = c.as;
  }
  const regular = movements.filter((m) => classify(m) === "purchase").reduce((a, m) => a + m.amount, 0);
  return {
    ...st, movements,
    mismatches: st.mismatches.filter((x) =>
      x.check === "regular" ? regular !== x.printed
      // BBVA leaves that fee out of "Total cargos".
      : x.check === "charges" ? !(st.summary.fees > 0 && x.computed - x.printed === st.summary.fees) : true),
  };
}

/** The first group of items whose amounts add up to the target. */
function addingTo<T extends { m: Movement }>(items: T[], target: number): T[] | null {
  if (target === 0) return [];
  if (target < 0 || !items.length) return null;
  const [first, ...rest] = items as [T, ...T[]];
  const others = addingTo(rest.slice(0, 12), target - first.m.amount);
  return others ? [first, ...others] : addingTo(rest.slice(0, 12), target);
}

export interface Line extends Movement {
  kind: Kind;
  merchant: string;
  category: Category;
  counts: boolean;
}

export type Overrides = Record<string, Category>;

function categoryFor(kind: Kind, merchant: string, overrides: Overrides): Category {
  if (kind === "loan") return "loans";
  if (kind === "deferred") return "deferred";
  if (kind === "fee") return "fees";
  return overrides[merchant] ?? guessCategory(merchant);
}

export function statementLines(st: Statement, overrides: Overrides): Line[] {
  const movements = [...st.movements];
  // BBVA adds IVA on interest to the balance without listing it as a movement.
  if (st.summary.tax > 0 && !movements.some((m) => /^\*? ?IVA\b/i.test(m.description))) {
    movements.push({
      date: st.periodEnd, description: "IVA DE INTERESES Y COMISIONES", amount: st.summary.tax, digitalCard: false,
    });
  }
  return movements.map((m) => {
    const kind = classify(m);
    const merchant = merchantName(m.description);
    return {
      ...m, kind, merchant,
      category: categoryFor(kind, merchant, overrides),
      counts: kind !== "payment" && kind !== "full-price",
    };
  });
}

export interface Group<K> { key: K; amount: number; count: number }

function groupBy<K>(lines: Line[], key: (l: Line) => K): Group<K>[] {
  const groups = new Map<K, Group<K>>();
  for (const line of lines) {
    const k = key(line);
    const g = groups.get(k) ?? { key: k, amount: 0, count: 0 };
    g.amount += line.amount;
    g.count += 1;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.amount - a.amount);
}

export interface Digest {
  lines: Line[];
  total: number;
  categories: Group<Category>[];
  merchants: Group<string>[];
  fees: number;
}

export function digest(st: Statement, overrides: Overrides): Digest {
  const lines = statementLines(st, overrides);
  const spent = lines.filter((l) => l.counts);
  const shops = spent.filter((l) => l.kind === "purchase" || l.kind === "instalment" || l.kind === "refund");
  return {
    lines,
    total: spent.reduce((a, l) => a + l.amount, 0),
    categories: groupBy(spent, (l) => l.category),
    merchants: groupBy(shops, (l) => l.merchant).filter((g) => g.amount > 0),
    fees: spent.filter((l) => l.kind === "fee").reduce((a, l) => a + l.amount, 0),
  };
}

// --------------------------------------------------------------- instalments

export const remaining = (p: Plan): number => Math.max(0, p.total - p.paid);

/** Adds months to the month of an ISO date, returning yyyy-mm. */
export function addMonths(date: string, months: number): string {
  const [y = 0, m = 1] = date.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export const endMonth = (st: Statement, p: Plan): string => addMonths(st.periodEnd, remaining(p));

export const isLoan = (p: Plan): boolean => LOAN.test(p.description);

export const isDeferred = (p: Plan): boolean => DEFERRED.test(p.description);

export interface MonthDue { month: string; amount: number; ending: Plan[]; endingAmount: number }

/** What the current plans will charge in each coming statement. */
export function schedule(st: Statement): MonthDue[] {
  const length = Math.max(0, ...st.plans.map(remaining));
  return Array.from({ length }, (_, i) => {
    const k = i + 1;
    const active = st.plans.filter((p) => remaining(p) >= k);
    const ending = active.filter((p) => remaining(p) === k);
    return {
      month: addMonths(st.periodEnd, k),
      amount: active.reduce((a, p) => a + dueIn(p, k), 0),
      ending,
      endingAmount: ending.reduce((a, p) => a + dueIn(p, k), 0),
    };
  });
}

/** The last payment of an interest-free plan is whatever is left. */
function dueIn(p: Plan, k: number): number {
  if (p.rate > 0 || k < remaining(p)) return p.payment;
  return Math.max(0, p.pending - p.payment * (k - 1));
}

export const endingWithin = (st: Statement, months: number): Plan[] =>
  st.plans
    .filter((p) => remaining(p) >= 1 && remaining(p) <= months)
    .sort((a, b) => remaining(a) - remaining(b) || b.payment - a.payment);

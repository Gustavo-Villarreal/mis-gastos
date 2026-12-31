import type { Category } from "./categories";
import { occurrences, paymentsLeft, perMonth, type Repeat } from "./commitments";
import { toDay } from "./dates";
import type { Entry } from "./ledger";

export const INCOME_KINDS = ["salary", "payback", "other"] as const;
export type IncomeKind = (typeof INCOME_KINDS)[number];
export const CURRENCIES = ["USD", "MXN"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Money the person expects to receive again and again. */
export interface Income extends Repeat {
  id: string;
  /** A payback is someone returning what the person paid for them: it lowers spending. */
  kind: IncomeKind;
  name: string;
  currency: Currency;
  /** What each transfer costs, in the same currency as the amount. */
  feeFixed: number;
  /** Part of the amount kept on the way, such as the bank's margin on the exchange. */
  feePercent: number;
  /** For a payback, the category of the purchase it pays for. */
  category: Category | null;
}

/** Pesos for one dollar. */
export interface Rate { value: number; date: string; source: "auto" | "manual" }

export interface Received { fixed: number; percent: number; arrives: number; mxn: number | null }

/** Follow one payment from what is sent to what arrives. Null pesos means there is no rate yet. */
export function received(i: Pick<Income, "amount" | "currency" | "feeFixed" | "feePercent">, rate: Rate | null): Received {
  const percent = Math.round((i.amount * i.feePercent) / 100);
  const arrives = Math.max(0, i.amount - i.feeFixed - percent);
  const mxn = i.currency === "MXN" ? arrives : rate ? Math.round(arrives * rate.value) : null;
  return { fixed: i.feeFixed, percent, arrives, mxn };
}

export const isActive = (i: Income, today: string): boolean => i.end === null || (paymentsLeft(i, today) ?? 0) > 0;

export interface MonthlyIncome { earned: number; payback: number; needsRate: boolean }

/** A usual month: what is earned, and apart, what others pay back. */
export function monthlyIncome(incomes: Income[], rate: Rate | null, today: string): MonthlyIncome {
  const out: MonthlyIncome = { earned: 0, payback: 0, needsRate: false };
  for (const i of incomes) {
    if (!isActive(i, today)) continue;
    const { mxn } = received(i, rate);
    if (mxn === null) out.needsRate = true;
    else out[i.kind === "payback" ? "payback" : "earned"] += perMonth({ amount: mxn, every: i.every });
  }
  return out;
}

/** Everything expected between two dates; dollars without a rate are left out. */
export const expected = (incomes: Income[], rate: Rate | null, from: string, to: string): number =>
  incomes.reduce((a, i) => a + (received(i, rate).mxn ?? 0) * occurrences(i, from, to).length, 0);

export interface RealDeposit { date: string; amount: number; perDollar: number }

/** The newest deposit that looks like this dollar salary, and the rate it really got. */
export function lastDeposit(i: Income, rate: Rate | null, entries: Entry[]): RealDeposit | null {
  const { mxn } = received(i, rate);
  if (i.currency !== "USD" || mxn === null || i.amount <= 0) return null;
  const found = entries.filter((e) => e.source === "debit" && e.amount < 0 && ["income", "deposit"].includes(e.kind) &&
    Math.abs(-e.amount - mxn) <= mxn * 0.15 &&
    occurrences({ ...i, end: null }, shift(e.date, -5), shift(e.date, 5)).length > 0);
  const last = found.sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return last ? { date: last.date, amount: -last.amount, perDollar: -last.amount / i.amount } : null;
}

const shift = (iso: string, days: number) => new Date((toDay(iso) + days) * 86_400_000).toISOString().slice(0, 10);

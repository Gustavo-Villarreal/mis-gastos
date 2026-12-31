import type { Category } from "./categories";
import { dateIn, fromDay, monthIndex, toDay } from "./dates";

export const EVERY = ["week", "fortnight", "month", "two-months", "quarter", "half-year", "year"] as const;
export type Every = (typeof EVERY)[number];
export const VIA = ["debit", "card", "cash", "other"] as const;
export type Via = (typeof VIA)[number];

/** Something that happens again and again, for an amount in cents. */
export interface Repeat {
  amount: number;
  every: Every;
  /** Any one date; the others are worked out from it. */
  next: string;
  end: string | null;
}

/** A payment the person knows is coming: a fixed expense or a loan. */
export interface Commitment extends Repeat {
  id: string;
  kind: "expense" | "loan";
  name: string;
  /** The amount changes a little each time, like electricity. */
  approximate: boolean;
  category: Category;
  via: Via;
}

const MONTHS_APART: Record<Exclude<Every, "week" | "fortnight">, number> = {
  month: 1, "two-months": 2, quarter: 3, "half-year": 6, year: 12,
};
const PER_MONTH: Record<Every, number> = {
  week: 52 / 12, fortnight: 2, month: 1, "two-months": 1 / 2, quarter: 1 / 3, "half-year": 1 / 6, year: 1 / 12,
};

export const perMonth = (c: Pick<Repeat, "amount" | "every">): number => Math.round(c.amount * PER_MONTH[c.every]);

/** Payment dates between two dates, both included. */
export function occurrences(c: Omit<Repeat, "amount">, from: string, to: string): string[] {
  const last = c.end !== null && c.end < to ? c.end : to;
  const out: string[] = [];
  if (c.every === "week") {
    const anchor = toDay(c.next);
    const first = anchor + Math.ceil((toDay(from) - anchor) / 7) * 7;
    for (let d = first; d <= toDay(last); d += 7) out.push(fromDay(d));
    return out;
  }
  const day = Number(c.next.slice(8));
  // "Quincenal" is twice a month, 15 days apart, not every 14 days.
  const days = c.every !== "fortnight" ? [day] : day <= 15 ? [day, day + 15] : [day - 15, day];
  const step = c.every === "fortnight" ? 1 : MONTHS_APART[c.every];
  for (let m = monthIndex(from); m <= monthIndex(last); m++) {
    if ((m - monthIndex(c.next)) % step !== 0) continue;
    for (const d of days) {
      const date = dateIn(m, d);
      if (date >= from && date <= last && !out.includes(date)) out.push(date);
    }
  }
  return out;
}

/** The date of payment number n, counting `next` as the first. */
export function endAfter(c: Omit<Repeat, "amount">, payments: number): string {
  const far = dateIn(monthIndex(c.next) + Math.ceil((payments / PER_MONTH[c.every])) + 2, 28);
  return occurrences({ ...c, end: null }, c.next, far)[payments - 1] ?? c.next;
}

export const paymentsLeft = (c: Omit<Repeat, "amount">, today: string): number | null =>
  c.end === null ? null : occurrences(c, today, c.end).length;

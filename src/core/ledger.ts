import { statementLines, type Kind, type Overrides } from "./analyze";
import { guessCategory, merchantName, type Category } from "./categories";
import { occurrences, type Commitment, type Repeat } from "./commitments";
import { fromDay, toDay } from "./dates";
import type { Income, Rate } from "./income";
import type { DebitMovement, DebitStatement, Statement } from "./types";

export const RULE_KINDS = ["spend", "card", "other-card", "own", "income", "refund", "borrowed", "deposit"] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

/** What the person said about a movement, or about every movement with the same account. */
export interface Rule { kind: RuleKind; category?: Category; commitment?: string }

/** A monthly limit in cents, and the month it was set: earlier months are not judged by it. */
export interface Budget { limit: number; since: string }
export type Budgets = Partial<Record<Category, Budget>>;

export interface Data {
  statements: Statement[];
  debits: DebitStatement[];
  overrides: Overrides;
  rules: Record<string, Rule>;
  commitments: Commitment[];
  incomes: Income[];
  rate: Rate | null;
  budgets: Budgets;
  /** Tips the person closed. */
  hidden: string[];
  /** The year in review is folded away in the trends. */
  yearHidden: boolean;
}

export type EntryKind = RuleKind | "loan" | "fee" | "instalment" | "deferred" | "payment" | "full-price";

/** One movement of any account, ready to add up. */
export interface Entry {
  id: string;
  source: "card" | "debit";
  account: string;
  date: string;
  name: string;
  note: string;
  /** Positive for money out, negative for money in. */
  amount: number;
  kind: EntryKind;
  category: Category;
  counts: "out" | "in" | "none";
  /** Shared by every movement with the same shop or account. */
  key: string | null;
  /** Its fixed expense, loan or expected income. */
  commitment: string | null;
  /** The link above, or a possible one, that the person has not confirmed. */
  suggested: string | null;
  foreign?: { currency: string; amount: number };
  /** A card payment the app assumed, because that card statement is missing. */
  assumed: boolean;
}

const OWN = /CUENTAS? PROPIA|ENTRE CUENTAS|APARTADO/;
const CARD_PAYMENT = /(TARJETA|TDC)( DE)? CREDITO|PAGO( DE)? (TDC|TARJETA)(?! DE DEBITO)|\bTDC\b/;
const TRANSFER = /^SPEI|TERCERO|TRANSF|TRASPASO/;
const DEBT: EntryKind[] = ["loan", "fee", "instalment", "deferred", "other-card"];

export const isDebt = (e: Entry): boolean => DEBT.includes(e.kind);

function defaultKind(m: DebitMovement, own: Set<string>): EntryKind {
  const d = m.description;
  if (OWN.test(d) || (m.who !== null && own.has(m.who))) return "own";
  if (m.amount < 0) {
    // The word can be glued to the bank's name, as in "SPEI RECIBIDOBANORTE".
    if (/DEVUE|DEVOL|REVERS|BONIFIC/.test(d)) return "refund";
    return /PRESTAMO|EFECTIVO INMEDIATO|CREDITO (NOMINA|SIMPLE|PERSONAL)/.test(d) ? "borrowed" : "income";
  }
  if (CARD_PAYMENT.test(d)) return "card";
  if (TRANSFER.test(d)) return "spend";
  if (/PRESTAMO|HIPOTEC|CREDITO/.test(d)) return "loan";
  return /^(COMISION|IVA\b|INTERES)/.test(d) ? "fee" : "spend";
}

export function counting(kind: EntryKind): Entry["counts"] {
  if (kind === "income") return "in";
  return ["own", "card", "borrowed", "payment", "full-price", "deposit"].includes(kind) ? "none" : "out";
}

function fixedCategory(kind: EntryKind): Category | null {
  if (kind === "loan") return "loans";
  if (kind === "other-card") return "cards";
  if (kind === "fee") return "fees";
  return kind === "deferred" ? "deferred" : null;
}

const near = (a: string, b: string, days: number) => Math.abs(toDay(a) - toDay(b)) <= days;

/** Decide whether a payment went to a card whose purchases are already counted. */
function matchCard(m: DebitMovement, statements: Statement[], used: Set<string>): { kind: EntryKind; assumed: boolean } {
  for (const s of statements) {
    for (const [i, p] of s.movements.entries()) {
      const id = `${s.id}#${i}`;
      if (p.amount !== -m.amount || used.has(id) || !near(p.date, m.date, 5)) continue;
      used.add(id);
      return { kind: "card", assumed: false };
    }
  }
  const billed = statements.some((s) => s.dueDate !== null && m.date > s.periodEnd && toDay(m.date) <= toDay(s.dueDate) + 3 &&
    (s.summary.payToAvoidInterest === m.amount || s.minimumPayment === m.amount));
  if (billed) return { kind: "card", assumed: false };
  // Without the card statement for that date there is nothing to compare with.
  const covered = statements.some((s) => toDay(m.date) >= toDay(s.periodStart) + 3 && toDay(m.date) <= toDay(s.periodEnd) - 3);
  return statements.length > 0 && !covered ? { kind: "card", assumed: true } : { kind: "other-card", assumed: false };
}

const CARD_KINDS: Record<Kind, EntryKind> = {
  purchase: "spend", instalment: "instalment", loan: "loan", deferred: "deferred", fee: "fee", refund: "refund",
  payment: "payment", "full-price": "full-price",
};

export function buildLedger(data: Data): Entry[] {
  const entries: Entry[] = [];
  const base = { commitment: null, suggested: null, assumed: false };
  for (const s of data.statements) {
    statementLines(s, data.overrides).forEach((l, i) => {
      const kind = CARD_KINDS[l.kind];
      entries.push({
        ...base, id: `${s.id}#${i}`, source: "card", account: s.card, date: l.date, name: l.merchant, note: l.description,
        amount: l.amount, kind, category: l.category, counts: counting(kind), key: `shop:${l.merchant}`, foreign: l.foreign,
      });
    });
  }
  const own = new Set(data.debits.flatMap((d) => (d.own ? [d.own] : [])));
  const used = new Set<string>();
  for (const d of data.debits) {
    d.movements.forEach((m, i) => {
      const id = `${d.id}#${i}`;
      const transfer = TRANSFER.test(m.description);
      const shop = merchantName(m.description);
      const key = m.who ? `who:${m.who}` : transfer ? (m.concept ? `text:${m.concept.toUpperCase()}` : null) : `shop:${shop}`;
      const rule = ruleFor(data, id, key, m.amount);
      let kind: EntryKind = rule?.kind ?? defaultKind(m, own);
      let assumed = false;
      // Always look for the match, so another payment cannot claim it.
      const match = CARD_PAYMENT.test(m.description) && m.amount > 0 ? matchCard(m, data.statements, used) : null;
      if (match && !rule) ({ kind, assumed } = match);
      const guess = /RETIRO|CAJERO|EFECTIVO/.test(m.description) ? "cash" : guessCategory(transfer ? m.concept.toUpperCase() : shop);
      entries.push({
        ...base, id, source: "debit", account: d.account, date: m.date, name: m.concept || shop, note: m.description,
        amount: m.amount, kind, assumed, key, counts: counting(kind),
        category: fixedCategory(kind) ?? rule?.category ?? (transfer ? undefined : data.overrides[shop]) ?? guess,
      });
    });
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));
  linkIncomes(entries, data);
  setAsideDeposits(entries, data);
  linkCommitments(entries, data);
  return entries;
}

/**
 * Small senders are not income until the person says so: they are often friends
 * paying back, or the person's own money coming from another bank.
 */
function setAsideDeposits(entries: Entry[], data: Data): void {
  const income = entries.filter((e) => e.kind === "income");
  const totals = new Map<string, number>();
  const sender = (e: Entry) => e.key ?? e.id;
  for (const e of income) totals.set(sender(e), (totals.get(sender(e)) ?? 0) - e.amount);
  const main = Math.max(0, ...totals.values());
  for (const e of income) {
    const said = e.commitment !== null || ruleFor(data, e.id, e.key, e.amount) !== undefined || /NOMINA/.test(e.note);
    if (said || totals.get(sender(e))! >= main * 0.2) continue;
    e.kind = "deposit";
    e.counts = "none";
  }
}

/** The same statement can be added twice, as the original and as a scrubbed copy. */
export function withoutCopies(debits: DebitStatement[]): DebitStatement[] {
  const kept = new Map<string, DebitStatement>();
  for (const d of debits) {
    const key = [d.account, d.periodStart, d.periodEnd, d.opening, d.closing].join("|");
    if (!kept.has(key) || (d.own && !kept.get(key)!.own)) kept.set(key, d);
  }
  return [...kept.values()];
}

function ruleFor(data: Data, id: string, key: string | null, amount: number): Rule | undefined {
  const one = data.rules[`one:${id}`];
  if (one) return one;
  const shared = key === null ? undefined : data.rules[key];
  // Someone who pays back an instalment can also send their share of a dinner.
  const income = shared?.commitment ? data.incomes.find((i) => i.id === shared.commitment) : undefined;
  if (income?.currency === "MXN" && Math.abs(-amount - income.amount) > income.amount * 0.3) return undefined;
  // The same account can both send and receive money.
  const incoming = shared && ["income", "refund", "borrowed", "deposit"].includes(shared.kind);
  return shared && (shared.kind === "own" || incoming === amount < 0) ? shared : undefined;
}

/** Deposits that belong to an expected income: by what the person said, or an exact amount on the right day. */
function linkIncomes(entries: Entry[], data: Data): void {
  const byId = new Map(data.incomes.map((i) => [i.id, i]));
  const taken = new Set<string>();
  const link = (e: Entry, i: Income) => {
    e.commitment = i.id;
    e.kind = i.kind === "payback" ? "refund" : "income";
    e.counts = counting(e.kind);
    if (i.category) e.category = i.category;
  };
  const open: Entry[] = [];
  for (const e of entries) {
    if (e.source !== "debit" || e.amount >= 0) continue;
    const rule = ruleFor(data, e.id, e.key, e.amount);
    const i = rule?.commitment ? byId.get(rule.commitment) : undefined;
    if (i) {
      link(e, i);
      const slot = occurrenceNear(i, e.date);
      if (slot) taken.add(`${i.id}|${slot}`);
    } else if (!rule && e.kind === "income") open.push(e);
  }
  for (const e of open) {
    // Dollars arrive at a different value each time, so they are never matched by amount.
    const candidates = data.incomes.flatMap((i) => {
      if (i.currency !== "MXN" || Math.abs(-e.amount - (i.amount - i.feeFixed - Math.round((i.amount * i.feePercent) / 100))) > 100) return [];
      const slot = occurrenceNear(i, e.date);
      return slot && !taken.has(`${i.id}|${slot}`) ? [{ i, slot }] : [];
    });
    if (candidates.length !== 1) continue;
    const { i, slot } = candidates[0]!;
    taken.add(`${i.id}|${slot}`);
    e.suggested = i.id;
    link(e, i);
  }
}

const TOLERANCE = { week: 2, fortnight: 4 } as Record<string, number>;

function linkCommitments(entries: Entry[], data: Data): void {
  const byId = new Map(data.commitments.map((c) => [c.id, c]));
  const taken = new Set<string>();
  const link = (e: Entry, c: Commitment) => {
    e.commitment = c.id;
    e.category = c.category;
    if (c.kind === "loan") e.kind = "loan";
  };
  const open: Entry[] = [];
  for (const e of entries) {
    if (e.counts !== "out" || e.amount <= 0 || !["spend", "loan", "other-card"].includes(e.kind)) continue;
    const one = data.rules[`one:${e.id}`];
    const rule = one ?? (e.key ? data.rules[e.key] : undefined);
    const c = rule?.commitment ? byId.get(rule.commitment) : undefined;
    // A person can receive the rent and, another day, their share of a dinner.
    if (c && (one || Math.abs(e.amount - c.amount) <= c.amount * 0.3)) {
      link(e, c);
      const slot = occurrenceNear(c, e.date);
      if (slot) taken.add(`${c.id}|${slot}`);
    } else if (!one) open.push(e);
  }
  for (const e of open) {
    const candidates = data.commitments.flatMap((c) => {
      if (c.via !== e.source || Math.abs(e.amount - c.amount) > (c.approximate ? c.amount * 0.15 : 100)) return [];
      const slot = occurrenceNear(c, e.date);
      return slot && !taken.has(`${c.id}|${slot}`) ? [{ c, slot }] : [];
    });
    if (candidates.length !== 1) continue;
    const { c, slot } = candidates[0]!;
    taken.add(`${c.id}|${slot}`);
    e.suggested = c.id;
    // An exact amount on the right day is counted as that payment until told otherwise.
    if (!c.approximate) link(e, c);
  }
}

function occurrenceNear(c: Repeat, date: string): string | undefined {
  const days = TOLERANCE[c.every] ?? 7;
  const around = occurrences(c, fromDay(toDay(date) - days), fromDay(toDay(date) + days));
  return around.sort((a, b) => Math.abs(toDay(a) - toDay(date)) - Math.abs(toDay(b) - toDay(date)))[0];
}

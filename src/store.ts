import { CATEGORIES, type Category } from "./core/categories";
import { settle } from "./core/analyze";
import { EVERY, VIA, type Commitment } from "./core/commitments";
import { CURRENCIES, INCOME_KINDS, type Income, type Rate } from "./core/income";
import { RULE_KINDS, withoutCopies, type Data, type Rule } from "./core/ledger";
import { isRateValue } from "./core/rate";
import type { DebitStatement, Statement } from "./core/types";

/** Everything lives in this browser's IndexedDB. There is no server. */
export const NAME = "bank-statement-digest";
const STORES = ["statements", "overrides", "debits", "rules", "commitments", "incomes", "settings"] as const;
type Store = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function open(): Promise<IDBDatabase> {
  opening ??= (() => {
    const request = indexedDB.open(NAME, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (db.objectStoreNames.contains(name)) continue;
        db.createObjectStore(name, ["overrides", "rules", "settings"].includes(name) ? {} : { keyPath: "id" });
      }
    };
    return done(request).then((db) => {
      // Let a newer version of the app, open in another tab, upgrade the database.
      db.onversionchange = () => { db.close(); opening = null; };
      return db;
    });
  })();
  return opening;
}

async function write(stores: Store[], work: (tx: IDBTransaction) => void): Promise<void> {
  const tx = (await open()).transaction(stores, "readwrite");
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
    work(tx);
  });
}

export async function loadAll(): Promise<Data> {
  const tx = (await open()).transaction(STORES);
  const all = <T>(name: Store) => done(tx.objectStore(name).getAll() as IDBRequest<T[]>);
  const record = async <T>(name: Store): Promise<Record<string, T>> => {
    const [keys, values] = await Promise.all([done(tx.objectStore(name).getAllKeys()), all<T>(name)]);
    return Object.fromEntries(keys.map((k, i) => [String(k), values[i]!]));
  };
  const [statements, debits, commitments, incomes, overrides, rules, settings] = await Promise.all([
    all<Statement>("statements"), all<DebitStatement>("debits"), all<Commitment>("commitments"), all<Income>("incomes"),
    record<Category>("overrides"), record<Rule>("rules"), record<unknown>("settings"),
  ]);
  statements.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  debits.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  // Statements read by an older version benefit from newer rules too.
  return { statements: statements.map(settle), debits: withoutCopies(debits), commitments, incomes, overrides, rules, rate: (settings.rate as Rate | undefined) ?? null,
    budgets: (settings.budgets as Data["budgets"] | undefined) ?? {}, hidden: (settings.hidden as string[] | undefined) ?? [], yearHidden: settings.yearHidden === true };
}

const put = (name: Store) => (value: unknown, key?: string) => write([name], (tx) => void tx.objectStore(name).put(value, key));
const remove = (name: Store) => (key: string) => write([name], (tx) => void tx.objectStore(name).delete(key));

export const saveStatement = (s: Statement) => put("statements")(s);
export const deleteStatement = remove("statements");
export const saveDebit = (d: DebitStatement) => put("debits")(d);
export const deleteDebit = remove("debits");
export const saveOverride = (merchant: string, category: Category) => put("overrides")(category, merchant);
export const saveRule = (key: string, rule: Rule) => put("rules")(rule, key);
export const deleteRule = remove("rules");
export const saveCommitment = (c: Commitment) => put("commitments")(c);
export const saveIncome = (i: Income) => put("incomes")(i);
export const saveRate = (r: Rate) => put("settings")(r, "rate");
export const saveBudgets = (b: Data["budgets"]) => put("settings")(b, "budgets");
export const saveHidden = (ids: string[]) => put("settings")(ids, "hidden");
export const saveYearHidden = (v: boolean) => put("settings")(v, "yearHidden");

/** Remove a fixed expense or expected income and everything that pointed to it. */
export async function deletePlanned(from: "commitments" | "incomes", id: string): Promise<void> {
  const { rules } = await loadAll();
  await write([from, "rules"], (tx) => {
    tx.objectStore(from).delete(id);
    for (const [key, rule] of Object.entries(rules)) if (rule.commitment === id) tx.objectStore("rules").delete(key);
  });
}

export const deleteEverything = () =>
  write([...STORES], (tx) => { for (const name of STORES) tx.objectStore(name).clear(); });

export interface Backup extends Data { app: typeof NAME; version: 2 }

export async function makeBackup(): Promise<Backup> {
  return { app: NAME, version: 2, ...(await loadAll()) };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const numbers = (o: Record<string, unknown>, keys: string[]) => keys.every((k) => Number.isFinite(o[k]));

function isStatement(v: unknown): v is Statement {
  return (
    isObject(v) && typeof v.id === "string" && typeof v.card === "string" &&
    isDate(v.periodStart) && isDate(v.periodEnd) && (v.dueDate === null || isDate(v.dueDate)) &&
    isObject(v.summary) &&
    numbers(v.summary, ["previousBalance", "regularCharges", "instalmentCapital", "interest", "fees", "tax", "credits", "payToAvoidInterest"]) &&
    Array.isArray(v.mismatches) &&
    Array.isArray(v.movements) &&
    v.movements.every((m) => isObject(m) && isDate(m.date) && typeof m.description === "string" && numbers(m, ["amount"])) &&
    Array.isArray(v.plans) &&
    v.plans.every((p) => isObject(p) && isDate(p.date) && typeof p.description === "string" &&
      numbers(p, ["original", "pending", "payment", "paid", "total", "rate"]) && (p.total as number) <= 600)
  );
}

const isOneOf = (list: readonly unknown[], v: unknown) => list.includes(v);

function isDebitStatement(v: unknown): v is DebitStatement {
  return (
    isObject(v) && typeof v.id === "string" && typeof v.account === "string" && (v.own === null || typeof v.own === "string") &&
    isDate(v.periodStart) && isDate(v.periodEnd) && numbers(v, ["opening", "closing", "setAside"]) && Array.isArray(v.mismatches) &&
    (v.doubtful === undefined || (Array.isArray(v.doubtful) && v.doubtful.every(isDate))) && Array.isArray(v.movements) &&
    v.movements.every((m) => isObject(m) && isDate(m.date) && typeof m.description === "string" && typeof m.concept === "string" &&
      (m.who === null || typeof m.who === "string") && numbers(m, ["amount"]))
  );
}

const isCommitment = (v: unknown): v is Commitment =>
  isObject(v) && typeof v.id === "string" && typeof v.name === "string" && typeof v.approximate === "boolean" &&
  isOneOf(["expense", "loan"], v.kind) && isOneOf(CATEGORIES, v.category) && isOneOf(EVERY, v.every) && isOneOf(VIA, v.via) &&
  isDate(v.next) && (v.end === null || isDate(v.end)) && numbers(v, ["amount"]) && (v.amount as number) > 0;

const isIncome = (v: unknown): v is Income =>
  isObject(v) && typeof v.id === "string" && typeof v.name === "string" && isOneOf(INCOME_KINDS, v.kind) && isOneOf(CURRENCIES, v.currency) &&
  isOneOf(EVERY, v.every) && isDate(v.next) && (v.end === null || isDate(v.end)) && (v.category === null || isOneOf(CATEGORIES, v.category)) &&
  numbers(v, ["amount", "feeFixed", "feePercent"]) && (v.amount as number) > 0 && (v.feeFixed as number) >= 0 &&
  (v.feePercent as number) >= 0 && (v.feePercent as number) < 100;

const isRate = (v: unknown): v is Rate => isObject(v) && isRateValue(v.value) && isDate(v.date) && isOneOf(["auto", "manual"], v.source);

const isBudgets = (v: unknown): v is Data["budgets"] =>
  isObject(v) && Object.entries(v).every(([c, b]) => isOneOf(CATEGORIES, c) && isObject(b) && numbers(b, ["limit"]) && (b.limit as number) > 0 &&
    typeof b.since === "string" && /^\d{4}-\d{2}$/.test(b.since));

const isRule = (v: unknown): v is Rule =>
  isObject(v) && isOneOf(RULE_KINDS, v.kind) && (v.category === undefined || isOneOf(CATEGORIES, v.category)) &&
  (v.commitment === undefined || typeof v.commitment === "string");

/** Checks a backup file completely before anything is saved. */
export function parseBackup(text: string): Backup | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(data) || data.app !== NAME || (data.version !== 1 && data.version !== 2)) return null;
  if (!Array.isArray(data.statements) || !data.statements.every(isStatement)) return null;
  if (!isObject(data.overrides)) return null;
  if (!Object.values(data.overrides).every((c) => (CATEGORIES as readonly unknown[]).includes(c))) return null;
  // Backups made before debit accounts existed do not have these.
  const { debits = [], commitments = [], rules = {}, incomes = [], rate = null, budgets = {}, hidden = [], yearHidden = false } = data;
  if (!Array.isArray(debits) || !debits.every(isDebitStatement)) return null;
  if (!Array.isArray(commitments) || !commitments.every(isCommitment)) return null;
  if (!Array.isArray(incomes) || !incomes.every(isIncome) || (rate !== null && !isRate(rate))) return null;
  if (typeof yearHidden !== "boolean" || !isBudgets(budgets) || !Array.isArray(hidden) || !hidden.every((x) => typeof x === "string")) return null;
  if (!isObject(rules) || !Object.values(rules).every(isRule)) return null;
  return { app: NAME, version: 2, statements: data.statements, overrides: data.overrides as Data["overrides"], debits, commitments, incomes, rate, budgets, hidden, yearHidden, rules: rules as Data["rules"] };
}

export const restoreBackup = (b: Backup) =>
  write([...STORES], (tx) => {
    for (const name of ["statements", "debits", "commitments", "incomes"] as const) for (const v of b[name]) tx.objectStore(name).put(v);
    if (b.rate) tx.objectStore("settings").put(b.rate, "rate");
    tx.objectStore("settings").put(b.budgets, "budgets");
    tx.objectStore("settings").put(b.hidden, "hidden");
    tx.objectStore("settings").put(b.yearHidden, "yearHidden");
    for (const name of ["overrides", "rules"] as const) for (const [k, v] of Object.entries(b[name])) tx.objectStore(name).put(v, k);
  });

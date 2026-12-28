import { CATEGORIES } from "./core/categories";
import type { Overrides } from "./core/analyze";
import type { Statement } from "./core/types";

/** Everything lives in this browser's IndexedDB. There is no server. */
const NAME = "bank-statement-digest";
type Store = "statements" | "overrides";

let opening: Promise<IDBDatabase> | null = null;

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function open(): Promise<IDBDatabase> {
  opening ??= (() => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("statements", { keyPath: "id" });
      request.result.createObjectStore("overrides");
    };
    return done(request);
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

export async function loadAll(): Promise<{ statements: Statement[]; overrides: Overrides }> {
  const tx = (await open()).transaction(["statements", "overrides"]);
  const store = tx.objectStore("overrides");
  const [statements, keys, values] = await Promise.all([
    done(tx.objectStore("statements").getAll() as IDBRequest<Statement[]>),
    done(store.getAllKeys()),
    done(store.getAll()),
  ]);
  statements.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  return { statements, overrides: Object.fromEntries(keys.map((k, i) => [String(k), values[i]])) };
}

export const saveStatement = (s: Statement) =>
  write(["statements"], (tx) => void tx.objectStore("statements").put(s));

export const deleteStatement = (id: string) =>
  write(["statements"], (tx) => void tx.objectStore("statements").delete(id));

export const saveOverride = (merchant: string, category: string) =>
  write(["overrides"], (tx) => void tx.objectStore("overrides").put(category, merchant));

export const deleteEverything = () =>
  write(["statements", "overrides"], (tx) => {
    tx.objectStore("statements").clear();
    tx.objectStore("overrides").clear();
  });

export interface Backup { app: typeof NAME; version: 1; statements: Statement[]; overrides: Overrides }

export async function makeBackup(): Promise<Backup> {
  return { app: NAME, version: 1, ...(await loadAll()) };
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

/** Checks a backup file completely before anything is saved. */
export function parseBackup(text: string): Backup | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(data) || data.app !== NAME || data.version !== 1) return null;
  if (!Array.isArray(data.statements) || !data.statements.every(isStatement)) return null;
  if (!isObject(data.overrides)) return null;
  if (!Object.values(data.overrides).every((c) => (CATEGORIES as readonly unknown[]).includes(c))) return null;
  return data as unknown as Backup;
}

export const restoreBackup = (b: Backup) =>
  write(["statements", "overrides"], (tx) => {
    for (const s of b.statements) tx.objectStore("statements").put(s);
    for (const [m, c] of Object.entries(b.overrides)) tx.objectStore("overrides").put(c, m);
  });

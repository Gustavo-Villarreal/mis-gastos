import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { endAfter, occurrences, paymentsLeft, perMonth, type Commitment } from "../src/core/commitments";
import { isDebit, parseDebit, shortCode } from "../src/core/debit";
import { buildLedger, withoutCopies, type Data } from "../src/core/ledger";
import { parseStatement } from "../src/core/parse";
import { readPdf } from "../src/core/pdf";
import { averages, changes, health, monthlyTotals, predict } from "../src/core/trends";
import type { DebitMovement, DebitStatement } from "../src/core/types";
import { lock, readLocked, unlock } from "../src/core/vault";
import { parseBackup } from "../src/store";
import { fakeDebit } from "./debit-fixture";
import { fakeRows } from "./fixture";

const debit = parseDebit(fakeDebit());
const card = parseStatement(fakeRows());
const empty: Data = { statements: [], debits: [], overrides: {}, rules: {}, commitments: [], incomes: [], rate: null, budgets: {}, hidden: [], yearHidden: false };
const rent: Commitment = {
  id: "rent", kind: "expense", name: "Renta", amount: 500000, approximate: false, category: "housing", every: "month",
  next: "2025-01-05", end: null, via: "debit",
};

describe("parseDebit", () => {
  it("reads the period, balances and totals", () => {
    expect(isDebit(fakeDebit())).toBe(true);
    expect(isDebit(fakeRows())).toBe(false);
    expect(debit).toMatchObject({
      account: "Libretón Inventado", periodStart: "2024-12-05", periodEnd: "2025-01-04",
      opening: 100000, closing: 925000, setAside: 50000, mismatches: [], own: shortCode("0123456789"),
    });
  });
  it("gives each date its year and each amount its direction", () =>
    expect(debit.movements.map((m) => [m.date, m.amount])).toEqual([
      ["2024-12-05", -2000000], ["2024-12-06", 500000], ["2024-12-10", 25000], ["2024-12-20", 600000], ["2025-01-02", 50000],
    ]));
  it("keeps the concept, even after a page break, and no names or numbers", () => {
    expect(debit.movements.map((m) => m.concept)).toEqual(["sueldo", "renta depa", "tacos", "", ""]);
    const saved = JSON.stringify(debit);
    for (const secret of ["MARIA", "EMPRESA", "0123456789", "9876543210", "99988877", "5512345678", "MBAN", "RFC"]) expect(saved).not.toContain(secret);
  });
  it("reports a movement it could not read", () => {
    const rows = fakeDebit().filter((r) => !r.text.includes("OXXO"));
    expect(parseDebit(rows).mismatches.map((m) => m.check)).toEqual(["charges", "final"]);
  });
});

describe("running balance", () => {
  // Same statement, with the balance the bank prints after each movement.
  const balances = ["21,000.00", "16,000.00", "15,750.00", "9,750.00", "9,250.00"];
  const rows = () => {
    let n = 0;
    return fakeDebit().map((r) => (/^\d\d\/[A-Z]{3} \d/.test(r.text) ? { ...r, cells: [...r.cells, { x: 475, end: 513, text: balances[n++]! }] } : r));
  };
  const without = (texts: string[]) => rows().map((r) => (texts.some((x) => r.text.includes(x)) ? { ...r, cells: r.cells.filter((c) => c.x < 380 || c.x > 470) } : r));
  it("agrees with a statement read well", () => expect(parseDebit(rows())).toMatchObject({ mismatches: [], doubtful: [] }));
  it("recovers an unreadable amount in either direction", () => {
    for (const name of ["RECIBIDOBANCO", "TERCERO"]) {
      const d = parseDebit(without([name]));
      expect(d.movements).toEqual(debit.movements);
      expect(d.mismatches).toEqual([]);
    }
  });
  it("says where a movement is missing", () => {
    const d = parseDebit(rows().filter((r) => !r.text.includes("TERCERO")));
    expect(d.doubtful).toEqual(["2024-12-20"]);
    expect(d.mismatches.length).toBeGreaterThan(0);
  });
});

describe("income", () => {
  const with2 = { ...debit, movements: [...debit.movements, { date: "2024-12-12", description: "SPEI RECIBIDO", concept: "cena", who: "friend", amount: -90000 }] };
  const friend = (rules: Data["rules"]) => buildLedger({ ...empty, debits: [with2], rules }).find((e) => e.name === "cena")!;
  it("does not count a small sender until confirmed", () => {
    expect(friend({})).toMatchObject({ kind: "deposit", counts: "none" });
    expect(friend({ "who:friend": { kind: "income" } })).toMatchObject({ kind: "income", counts: "in" });
    expect(friend({ "who:friend": { kind: "own" } })).toMatchObject({ kind: "own", counts: "none" });
  });
  it("counts a statement added twice only once", () => {
    const copy = { ...debit, id: "copy", own: null };
    expect(withoutCopies([copy, debit]).map((d) => d.id)).toEqual([debit.id]);
    expect(withoutCopies([debit, { ...debit, id: "other", closing: 5 }])).toHaveLength(2);
  });
});

describe("commitments", () => {
  const dates = (c: Partial<Commitment>, from: string, to: string) => occurrences({ ...rent, ...c }, from, to);
  it("handles short months and both directions", () => {
    expect(dates({ next: "2025-01-31" }, "2025-02-01", "2025-03-31")).toEqual(["2025-02-28", "2025-03-31"]);
    expect(dates({}, "2024-11-01", "2024-12-31")).toEqual(["2024-11-05", "2024-12-05"]);
    expect(dates({ every: "two-months" }, "2024-10-01", "2025-04-01")).toEqual(["2024-11-05", "2025-01-05", "2025-03-05"]);
  });
  it("pays twice a month or weekly", () => {
    expect(dates({ every: "fortnight", next: "2025-01-15" }, "2025-02-01", "2025-02-28")).toEqual(["2025-02-15", "2025-02-28"]);
    expect(dates({ every: "week", next: "2025-01-08" }, "2024-12-30", "2025-01-15")).toEqual(["2025-01-01", "2025-01-08", "2025-01-15"]);
    expect(perMonth({ ...rent, every: "year", amount: 1200 })).toBe(100);
  });
  it("counts the payments of a loan", () => {
    const loan = { ...rent, end: endAfter(rent, 12) };
    expect(loan.end).toBe("2025-12-05");
    expect(paymentsLeft(loan, "2025-01-05")).toBe(12);
    expect(paymentsLeft(loan, "2025-11-06")).toBe(1);
    expect(endAfter({ ...rent, every: "week" }, 60)).toBe("2026-02-22");
  });
});

/** Card statement of the fixture moved so that it covers the debit card payment. */
const paidCard = {
  ...card, periodStart: "2024-12-10", periodEnd: "2025-01-09",
  movements: card.movements.map((m) => ({ ...m, date: "2024-12-21", amount: m.amount === -100000 ? -600000 : m.amount })),
};
const at = (data: Partial<Data>) => buildLedger({ ...empty, debits: [debit], ...data }).filter((e) => e.source === "debit");

describe("ledger", () => {
  it("does not count a card payment twice", () => {
    const pay = (d: Partial<Data>) => at(d).find((e) => e.note.includes("TARJETA"))!;
    expect(pay({ statements: [paidCard] })).toMatchObject({ kind: "card", counts: "none", assumed: false });
    expect(pay({})).toMatchObject({ kind: "other-card", counts: "out", category: "cards" });
    expect(pay({ statements: [card] })).toMatchObject({ kind: "card", assumed: true });
    expect(pay({ statements: [{ ...paidCard, movements: [] }] })).toMatchObject({ kind: "other-card" });
  });
  it("uses the concept, not the bank's name, to guess", () =>
    expect(at({}).map((e) => [e.kind, e.category])).toEqual([
      ["income", "uncategorised"], ["spend", "housing"], ["spend", "restaurants"], ["other-card", "cards"], ["spend", "groceries"],
    ]));
  it("suggests a fixed expense once, then remembers it", () => {
    const [, first] = at({ commitments: [rent] });
    expect(first).toMatchObject({ commitment: "rent", suggested: "rent" });
    const [, known] = at({ commitments: [rent], rules: { [first!.key!]: { kind: "spend", commitment: "rent" } } });
    expect(known).toMatchObject({ commitment: "rent", suggested: null });
    const [, no] = at({ commitments: [rent], rules: { [`one:${first!.id}`]: { kind: "spend" } } });
    expect(no).toMatchObject({ commitment: null, suggested: null });
    const [, about] = at({ commitments: [{ ...rent, approximate: true, amount: 480000 }] });
    expect(about).toMatchObject({ commitment: null, suggested: "rent" });
  });
  it("counts a loan payment as debt", () =>
    expect(at({ commitments: [{ ...rent, kind: "loan", category: "loans" }] })[1]).toMatchObject({ kind: "loan", category: "loans", counts: "out" }));
  it("remembers an account without mixing directions", () => {
    const key = at({})[0]!.key!;
    expect(at({ rules: { [key]: { kind: "own" } } })[0]).toMatchObject({ kind: "own", counts: "none" });
    expect(at({ rules: { [key]: { kind: "spend" } } })[0]!.kind).toBe("income");
  });
});

// Four whole months: income 10,000; rent 5,000; food 1,000 to 4,000; one trip.
const mv = (date: string, description: string, amount: number, who: string | null = null): DebitMovement => ({ date, description, concept: "", who, amount });
const months: DebitStatement[] = [1, 2, 3, 4].map((n) => {
  const m = `2025-0${n}`;
  return {
    ...debit, id: m, periodStart: `${m}-01`, periodEnd: `${m}-${[31, 28, 31, 30][n - 1]}`, closing: 1600000,
    movements: [mv(`${m}-01`, "SPEI RECIBIDO", -1000000, "aa"), mv(`${m}-05`, "SPEI ENVIADO", 500000, "bb"), mv(`${m}-10`, "SORIANA", n * 100000),
      ...(n === 2 ? [mv(`${m}-12`, "VOLARIS", 900000)] : [])],
  };
});
const history: Data = { ...empty, debits: months, commitments: [rent] };
const totals = (d: Data) => monthlyTotals(d, buildLedger(d));

describe("trends", () => {
  it("averages complete months only", () => {
    expect(averages(totals(history))).toEqual({ months: 4, income: 1000000, spent: 975000, debt: 0 });
    const partial = totals({ ...history, debits: [...months.slice(0, 3), { ...months[3]!, periodStart: "2025-04-03" }] });
    expect(partial[3]!.gaps).toEqual([{ account: debit.account, from: "2025-04-01", to: "2025-04-02" }]);
    expect(averages(partial)!.months).toBe(3);
  });
  it("needs every account to cover the month", () => {
    const m = totals({ ...history, statements: [{ ...card, periodStart: "2025-03-06", periodEnd: "2025-04-05" }] });
    expect(m.map((x) => x.gaps.length > 0)).toEqual([true, true, true, true]);
  });
  it("compares the last month with the ones before", () => {
    const c = changes(totals(history))!;
    expect(c.month).toBe("2025-04");
    expect(c.list[0]).toMatchObject({ category: "travel", latest: 0, usual: 300000 });
    expect(c.list[1]).toMatchObject({ category: "groceries", latest: 400000, usual: 200000 });
    expect(changes(totals({ ...history, debits: months.slice(0, 2) }))).toBeNull();
  });
  it("predicts from known payments plus the usual range", () => {
    const p = predict(history, totals(history), "2025-05")!;
    expect(p).toMatchObject({ fixed: 500000, instalments: 0, usual: { low: 100000, middle: 250000, high: 400000 }, unseen: [] });
    expect(p.oneOffs.map((e) => e.name)).toEqual(["VOLARIS"]);
    const unseen = { ...history, commitments: [{ ...rent, id: "x", name: "Gym", amount: 70000 }] };
    const q = predict(unseen, totals(unseen), "2025-05")!;
    expect(q.unseen.map((c) => c.name)).toEqual(["Gym"]);
    // The same account every month is a habit, not a one-off.
    expect(q.usual.low).toBe(600000);
  });
  it("states health as shares of income", () => {
    const h = health(history, totals(history), "2025-05-01")!;
    expect(h.kept).toBeCloseTo(0.025);
    expect(h.fixed).toBeCloseTo(0.5);
    expect(h.runway!.months).toBeCloseTo(1600000 / 975000);
  });
});

describe("protected backup", () => {
  const full = { app: "bank-statement-digest", version: 2, ...history, rules: { "who:aa": { kind: "own" } } };
  it("opens only with its password", async () => {
    const file = await lock(full.app, JSON.stringify(full), "correcta-123");
    expect(file).not.toContain("SORIANA");
    const locked = readLocked(full.app, file)!;
    expect(await unlock(locked, "otra-clave")).toBeNull();
    expect(parseBackup((await unlock(locked, "correcta-123"))!)).toEqual(full);
  });
  it.each([
    ["rule", { rules: { a: { kind: "nope" } } }], ["fixed expense", { commitments: [{ ...rent, amount: -5 }] }],
    ["debit statement", { debits: [{ ...debit, closing: "9" }] }],
  ])("rejects a broken %s", (_, bad) => expect(parseBackup(JSON.stringify({ ...full, ...bad }))).toBeNull());
});

const sample = "samples/sample-debit-1.pdf";
it.runIf(existsSync(sample))("reads the real scrubbed statements together", async () => {
  const read = (f: string) => readPdf(new Uint8Array(readFileSync(f)));
  const real = parseDebit(await read(sample));
  expect(real.mismatches).toEqual([]);
  expect(real.doubtful).toEqual([]);
  expect(real.movements).toHaveLength(34);
  const data = { ...empty, debits: [real], statements: [parseStatement(await read("samples/sample-credit-1.pdf"))] };
  const paid = buildLedger(data).filter((e) => e.source === "debit" && e.kind === "card");
  expect(paid).toHaveLength(1);
  expect(paid[0]!.assumed).toBe(false);
  // Only the salary-sized deposit counts before the person confirms the rest.
  expect(buildLedger(data).filter((e) => e.counts === "in")).toHaveLength(1);
});

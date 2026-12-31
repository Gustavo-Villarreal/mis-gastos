import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classify, digest, endingWithin, endMonth, schedule, settle } from "../src/core/analyze";
import { guessCategory, merchantName } from "../src/core/categories";
import { ParseError, parseStatement } from "../src/core/parse";
import { readPdf } from "../src/core/pdf";
import { fakeRows } from "./fixture";

const st = parseStatement(fakeRows());

describe("parseStatement", () => {
  it("reads the header without the neighbouring table", () => {
    expect(st).toMatchObject({
      card: "ORO", periodStart: "2025-03-06", periodEnd: "2025-04-05", dueDate: "2025-04-25",
      minimumPayment: 25000, creditLimit: 4000000, mismatches: [],
    });
    expect(st.summary).toMatchObject({ previousBalance: 100000, interest: 5000, tax: 1200, payToAvoidInterest: 196200 });
  });

  it("reads plans with and without interest", () => {
    expect(st.plans.map((p) => [p.paid, p.total, p.pending, p.payment, p.rate])).toEqual([
      [2, 3, 9900, 10000, 0], [1, 6, 100000, 20000, 0], [11, 24, 400000, 55000, 12],
    ]);
  });

  it("drops long numbers and keeps foreign currency", () => {
    const netflix = st.movements.find((m) => m.description.includes("NETFLIX"))!;
    expect(netflix.description).toBe("PAYPAL *NETFLIX");
    expect(netflix.digitalCard).toBe(true);
    expect(netflix.foreign).toEqual({ currency: "USD", amount: 500 });
  });

  it("reports a movement it could not read", () => {
    const rows = fakeRows().filter((r) => !r.text.includes("TACOS"));
    expect(parseStatement(rows).mismatches.map((m) => m.check)).toEqual(["charges", "regular"]);
  });

  it("rejects other documents", () => {
    expect(() => parseStatement([])).toThrow(ParseError);
  });
});

describe("spending", () => {
  const d = digest(st, {});

  it("counts instalments monthly and ignores card payments", () => {
    expect(d.total).toBe(st.summary.payToAvoidInterest);
    expect(d.lines.filter((l) => !l.counts).map((l) => l.kind)).toEqual(["payment", "full-price"]);
    expect(d.fees).toBe(6200);
  });

  it("groups loans and fees on their own", () => {
    const amounts = Object.fromEntries(d.categories.map((c) => [c.key, c.amount]));
    expect(amounts).toEqual({ restaurants: 100000, loans: 50000, uncategorised: 30000, subscriptions: 10000, fees: 6200 });
  });

  it("applies remembered corrections", () => {
    const fixed = digest(st, { "TIENDA A": "home" });
    expect(fixed.categories.find((c) => c.key === "home")?.amount).toBe(10000);
    expect(fixed.total).toBe(d.total);
  });

  it("subtracts refunds and charges moved into instalments", () => {
    const m = (description: string, amount: number) => ({ date: "2025-03-07", description, amount, digitalCard: false });
    expect(classify(m("ABONO POR TRASP. A PROMOC.", -100))).toBe("deferred");
    expect(classify(m("MERCADO PAGO", -100))).toBe("refund");
    expect(classify(m("SU PAGO GRACIAS", -100))).toBe("payment");
    const extra = { ...st, movements: [...st.movements, m("MERCADO PAGO", -700), m("ABONO POR TRASP.", -300)] };
    expect(digest(extra, {}).total).toBe(d.total - 1000);
  });
});

describe("a balance moved to monthly payments", () => {
  // 1,500.00 moved to three payments, with a 45.00 fee, under unknown names.
  const swap: [string, string][] = [
    ["+ $800.00", "+ $1,300.00"], ["+ $0.00", "+ $45.00"], ["- $1,000.00", "- $2,500.00"], ["$1,962.00", "$1,007.00"],
    ["$5,099.00", "$6,099.00"], ["$3,150.00", "$5,150.00"], ["-$1,000.00", "-$2,500.00"],
  ];
  const row = (...texts: string[]) => ({ cells: texts.map((text, i) => ({ x: 35 + i * 90, text })), text: texts.join(" ") });
  const rows = (fee = "$45.00") => [
    ...fakeRows().map((r) => {
      // The payment to the card itself keeps its amount.
      const found = /PAGO TDC/.test(r.text) ? undefined : swap.find(([old]) => r.cells.some((c) => c.text === old));
      return found ? row(...r.cells.map((c) => (c.text === found[0] ? found[1] : c.text))) : r;
    }),
    row("01-abr-2025", "ABONO POR TRASP. A PROMOC.", "$1,500.00", "$1,000.00", "$500.00", "1 de 3", "0.00%"),
    row("01-abr-2025", "02-abr-2025", "ABONO POR TRASP. A PROMOC.", "- $1,500.00"),
    row("01-abr-2025", "02-abr-2025", "TRASPASO RARO", "+ $1,500.00"),
    row("01-abr-2025", "02-abr-2025", "CARGO RARO", "+ " + fee),
    row("05-abr-2025", "06-abr-2025", "01 DE 03 ABONO POR TRASP.", "+ $500.00"),
  ].map((r) => ({ ...r, cells: r.cells.map((c, k) => ({ ...c, x: fixedX(r.text, k, c.x) })) }));
  // Summary amounts must stay inside the left-hand table.
  const fixedX = (text: string, k: number, x: number) => (/^(Adeudo|Cargos|Monto|IVA|Pagos|PAGO PARA)/.test(text) ? (k === 0 ? 24 : k === 1 ? 199 : 321) : x);
  const kind = (s: typeof st, name: string) => classify(s.movements.find((m) => m.description === name)!);

  it("counts the monthly payment and the fee, not the full amount again", () => {
    const moved = parseStatement(rows());
    expect(moved.mismatches).toEqual([]);
    expect([kind(moved, "TRASPASO RARO"), kind(moved, "CARGO RARO")]).toEqual(["full-price", "fee"]);
    expect(digest(moved, {}).total).toBe(st.summary.payToAvoidInterest - 150000 + 50000 + 4500);
  });
  it("corrects a statement saved by an older version", () => {
    const moved = parseStatement(rows());
    const old = {
      ...moved, movements: moved.movements.map(({ proven: _, ...m }) => m),
      mismatches: [{ check: "charges" as const, printed: 515000, computed: 519500 }, { check: "regular" as const, printed: 110000, computed: 264500 }],
    };
    expect(settle(old)).toEqual(moved);
  });
  it("changes nothing when the totals are not explained exactly", () => {
    const odd = parseStatement(rows("$46.00"));
    expect(kind(odd, "TRASPASO RARO")).toBe("purchase");
    expect(odd.mismatches.map((m) => m.check)).toEqual(["charges", "regular"]);
  });
});

describe("instalments", () => {
  it("finds plans about to end", () => {
    expect(endingWithin(st, 2).map((p) => p.description)).toEqual(["TIENDA A"]);
    expect(endMonth(st, st.plans[0]!)).toBe("2025-05");
    expect(endMonth(st, st.plans[2]!)).toBe("2026-05");
  });

  it("projects what is still to pay", () => {
    const s = schedule(st);
    expect(s).toHaveLength(13);
    expect(s[0]).toMatchObject({ month: "2025-05", amount: 9900 + 20000 + 55000 });
    expect(s[1]!.amount).toBe(75000);
    expect(s[5]).toMatchObject({ month: "2025-10", amount: 55000 });
  });
});

describe("categories", () => {
  it.each([
    ["OXXO GAS CENTRO", "fuel"], ["OXXO CENTRO", "groceries"], ["STRIPE *AMAZONPRIMESUB", "subscriptions"],
    ["PAYPAL *RAPPI", "restaurants"], ["AMAZON A MESES", "shopping"], ["CFE SUMINISTRO", "utilities"],
    ["ZZZ DESCONOCIDO", "uncategorised"],
  ])("%s is %s", (text, category) => expect(guessCategory(merchantName(text))).toBe(category));

  it("names the merchant the same way in every form", () => {
    for (const t of ["AMAZON", "AMAZON A MESES", "05 DE 10 AMAZON A MESES", "AMAZON A MESES A 03 MESES S/I"])
      expect(merchantName(t)).toBe("AMAZON");
  });
});

// Private samples are never committed, so only general facts are checked here.
const samples = existsSync("samples") ? readdirSync("samples").filter((f) => f.endsWith(".pdf") && !f.includes("debit")) : [];
describe.skipIf(!samples.length)("scrubbed samples", () => {
  it.each(samples)("%s reconciles with the bank's own totals", async (file) => {
    const real = parseStatement(await readPdf(new Uint8Array(readFileSync(`samples/${file}`))));
    expect(real.mismatches).toEqual([]);
    expect(real.movements.length).toBeGreaterThan(10);
    expect(real.plans.length).toBeGreaterThan(0);
    expect(real.dueDate).not.toBeNull();
    expect(real.minimumPayment).not.toBeNull();
    expect(digest(real, {}).total).toBe(
      real.summary.regularCharges + real.summary.instalmentCapital + real.summary.interest + real.summary.fees + real.summary.tax,
    );
  });
});

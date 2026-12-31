import type { Mismatch, Movement, Plan, Row, Statement, Summary } from "./types";
import { classify, settle } from "./analyze";

export type ParseErrorCode = "not-bbva-card" | "unreadable";

export class ParseError extends Error {
  constructor(readonly code: ParseErrorCode) {
    super(code);
  }
}

export const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DATE = String.raw`\d{2}-[a-z]{3}-\d{4}`;
const MONEY = String.raw`\$ ?[\d,]+\.\d{2}`;

const MOVEMENT = new RegExp(`^(${DATE}) (${DATE}) (.+?) ?([+-]) ?(${MONEY})$`, "i");
const PLAN = new RegExp(`^(${DATE}) (.+?) (${MONEY}(?: ${MONEY}){2,4}) (\\d+) de (\\d+) ([\\d.]+) ?%$`, "i");
const FOREIGN = new RegExp(`^([A-Z]{3}) (${MONEY}) TIPO DE CAMBIO`, "i");
/** The summary table shares its lines with an unrelated table to its right. */
const SUMMARY_RIGHT_EDGE = 310;

export function parseDate(text: string): string {
  const [day = "", month = "", year = ""] = text.toLowerCase().split("-");
  const index = MONTHS.indexOf(month);
  if (index < 0) throw new ParseError("unreadable");
  return `${year}-${String(index + 1).padStart(2, "0")}-${day}`;
}

export function parseMoney(text: string): number {
  return Math.round(Number(text.replace(/[^\d.]/g, "")) * 100);
}

/** Drop the card marker and any long number, which could identify an account. */
function cleanDescription(raw: string): { description: string; digitalCard: boolean } {
  const digitalCard = /;\s*Tarjeta Digital/i.test(raw);
  const description = raw
    .replace(/;\s*Tarjeta Digital.*$/i, "")
    .replace(/\d{6,}/g, "")
    .replace(/\s+/g, " ")
    .replace(/[\s;]+$/, "")
    .trim();
  return { description: description || "SIN DESCRIPCION", digitalCard };
}

function lastMoney(text: string): number | null {
  const all = text.match(new RegExp(MONEY, "g"));
  return all ? parseMoney(all[all.length - 1]!) : null;
}

function find(rows: Row[], label: RegExp): number | null {
  for (const row of rows) if (label.test(row.text)) return lastMoney(row.text);
  return null;
}

function parseSummary(rows: Row[]): Summary {
  const start = rows.findIndex((r) => /RESUMEN DE CARGOS Y ABONOS DEL PERIODO/.test(r.text));
  if (start < 0) throw new ParseError("not-bbva-card");
  const values: Partial<Summary> = {};
  const labels: [keyof Summary, RegExp][] = [
    ["previousBalance", /^Adeudo del periodo anterior/i],
    ["regularCharges", /^Cargos regulares/i],
    ["instalmentCapital", /^Cargos compras a meses/i],
    ["fees", /^Monto de comisiones/i],
    ["interest", /^Monto de/i],
    ["tax", /^IVA de/i],
    ["credits", /^Pagos y abonos/i],
    ["payToAvoidInterest", /^PAGO PARA NO GENERAR/i],
  ];
  for (const row of rows.slice(start + 1, start + 45)) {
    const left = row.cells
      .filter((c) => c.x < SUMMARY_RIGHT_EDGE)
      .map((c) => c.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const money = lastMoney(left);
    const label = labels.find(([, pattern]) => pattern.test(left));
    if (money !== null && label && values[label[0]] === undefined) values[label[0]] = money;
  }
  for (const [key] of labels) if (values[key] === undefined) throw new ParseError("unreadable");
  return values as Summary;
}

export function parseStatement(rows: Row[]): Statement {
  if (!rows.some((r) => /DESGLOSE DE MOVIMIENTOS/.test(r.text))) throw new ParseError("not-bbva-card");

  const summary = parseSummary(rows);
  const period = rows
    .map((r) => r.text.match(new RegExp(`(${DATE}) al (${DATE})`, "i")))
    .find((m) => m !== null);
  if (!period) throw new ParseError("unreadable");
  const periodEnd = parseDate(period[2]!);

  const movements: Movement[] = [];
  const plans: Plan[] = [];
  for (const { text } of rows) {
    const movement = text.match(MOVEMENT);
    if (movement) {
      const [, date, , raw, sign, money] = movement;
      movements.push({
        date: parseDate(date!),
        ...cleanDescription(raw!),
        amount: parseMoney(money!) * (sign === "-" ? -1 : 1),
      });
      continue;
    }
    const plan = text.match(PLAN);
    if (plan) {
      const amounts = plan[3]!.match(new RegExp(MONEY, "g"))!.map(parseMoney);
      plans.push({
        date: parseDate(plan[1]!),
        description: cleanDescription(plan[2]!).description,
        original: amounts[0]!,
        pending: amounts[1]!,
        payment: amounts[amounts.length - 1]!,
        paid: Number(plan[4]),
        total: Number(plan[5]),
        rate: Number(plan[6]),
      });
      continue;
    }
    const foreign = text.match(FOREIGN);
    const last = movements[movements.length - 1];
    if (foreign && last && !/^MX[PN]$/i.test(foreign[1]!)) {
      last.foreign = { currency: foreign[1]!.toUpperCase(), amount: parseMoney(foreign[2]!) };
    }
  }
  if (!movements.length && summary.regularCharges > 0) throw new ParseError("unreadable");

  const due = rows
    .map((r) => r.text.match(new RegExp(`(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo),? (${DATE})`, "i")))
    .find((m) => m !== null);
  const card = rows.map((r) => r.text.match(/^TARJETA ([A-ZÁÉÍÓÚÑ ]+?)(?: BBVA)?(?: \(|$| \$)/)).find((m) => m !== null);
  const cardName = card?.[1]?.trim() ?? "BBVA";

  return settle({
    id: `${cardName}|${periodEnd}`,
    card: cardName,
    periodStart: parseDate(period[1]!),
    periodEnd,
    dueDate: due ? parseDate(due[1]!) : null,
    minimumPayment: find(rows, /Pago mínimo:/i),
    creditLimit: find(rows, /Límite de crédito:/i),
    summary,
    movements,
    plans,
    mismatches: reconcile(rows, summary, movements, plans),
  });
}

/** Compare what was read with the totals the bank prints on the statement. */
function reconcile(rows: Row[], summary: Summary, movements: Movement[], plans: Plan[]): Mismatch[] {
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const out: Mismatch[] = [];
  const compare = (check: Mismatch["check"], printed: number | null, computed: number) => {
    if (printed === null || printed !== computed) out.push({ check, printed: printed ?? 0, computed });
  };
  compare("charges", find(rows, /Total cargos/i), sum(movements.filter((m) => m.amount > 0).map((m) => m.amount)));
  compare("credits", find(rows, /Total abonos/i), -sum(movements.filter((m) => m.amount < 0).map((m) => m.amount)));
  compare("plans", find(rows, /Saldo cargo a meses:/i), sum(plans.map((p) => p.pending)));
  compare("regular", summary.regularCharges, sum(movements.filter((m) => classify(m) === "purchase").map((m) => m.amount)));
  const s = summary;
  compare(
    "balance",
    s.payToAvoidInterest,
    s.previousBalance + s.regularCharges + s.instalmentCapital + s.interest + s.fees + s.tax - s.credits,
  );
  return out;
}

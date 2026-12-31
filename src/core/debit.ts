import { MONTHS, ParseError, parseMoney } from "./parse";
import type { DebitMovement, DebitStatement, Mismatch, Row } from "./types";

const ROW = /^(\d{2})\/([A-Z]{3}) \d{2}\/[A-Z]{3}\b/i;
const MONEY = /^\$?[\d,]*\d\.\d{2}$/;
/** Column edges of the movements table, in PDF points. */
const DETAIL_LEFT = 98, DETAIL_INDENT = 140, REFERENCE_LEFT = 310, CHARGE_RIGHT = 425, CREDIT_RIGHT = 470, BALANCE_RIGHT = 525;
const TRANSFER = /^SPEI|TERCERO|TRANSF|TRASPASO/i;

export const isDebit = (rows: Row[]): boolean => rows.some((r) => /Detalle de Movimientos Realizados/i.test(r.text));

/**
 * A 24-bit code of an account number. It recognises the same account again, but
 * hundreds or more account numbers share each code, so it does not identify one.
 */
export function shortCode(digits: string): string {
  let hash = 0x811c9dc5;
  for (const c of digits) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return ((hash >>> 24) ^ (hash & 0xffffff)).toString(16).padStart(6, "0");
}

const end = (c: Row["cells"][number]): number => c.end ?? c.x + c.text.length * 4.6;
const isoDate = (dmy: string): string => dmy.split("/").reverse().join("-");

function amountAfter(rows: Row[], label: RegExp): number | null {
  for (const { text } of rows) {
    const from = text.search(label);
    const found = from >= 0 && text.slice(from).match(/[\d,]*\d\.\d{2}/);
    if (found) return parseMoney(found[0]);
  }
  return null;
}

/** The lines under a movement: what was written on it and which account it went to. */
function readDetail(m: DebitMovement, details: string[]): void {
  if (!TRANSFER.test(m.description)) return;
  // The first line starts with a 7-digit code, or with BNET and the account.
  const first = details[0] ?? "";
  const own = first.match(/^BNET ?(\d{10})/i);
  const account = own?.[1] ?? details.slice(1).map((d) => d.replace(/\s/g, "")).find((d) => /^\d{16,20}$/.test(d));
  if (account) m.who = shortCode(account);
  // Long numbers go before the 7-digit code, so no part of an account can stay.
  m.concept = first.replace(/^BNET ?\d*/i, "").replace(/^\d{7}(?!\d)/, "").replace(/\d{5,}/g, "").replace(/\s+/g, " ").trim();
}

export function parseDebit(rows: Row[]): DebitStatement {
  const period = rows.map((r) => r.text.match(/DEL (\d{2}\/\d{2}\/\d{4}) AL (\d{2}\/\d{2}\/\d{4})/i)).find((m) => m);
  const opening = amountAfter(rows, /Saldo Anterior/i);
  const closing = amountAfter(rows, /Saldo Final/i);
  if (!period || opening === null || closing === null) throw new ParseError("unreadable");
  const periodStart = isoDate(period[1]!);
  const periodEnd = isoDate(period[2]!);

  const movements: DebitMovement[] = [];
  let details: string[] = [];
  // The bank prints its balance after most movements. It shows where something
  // was misread, and gives the amount when a single movement had none readable.
  const doubtful: string[] = [];
  let expected = opening;
  let unread: DebitMovement[] = [];
  const checkBalance = (row: Row, date: string) => {
    const cell = row.cells.find((c) => MONEY.test(c.text) && end(c) > CREDIT_RIGHT && end(c) <= BALANCE_RIGHT);
    if (!cell) return;
    const printed = parseMoney(cell.text);
    if (unread.length === 1) unread[0]!.amount = expected - printed;
    else if (unread.length || printed !== expected) doubtful.push(date);
    unread = [];
    expected = printed;
  };
  const finish = () => {
    const last = movements[movements.length - 1];
    if (last) readDetail(last, details);
    details = [];
  };
  const start = rows.findIndex((r) => /Detalle de Movimientos Realizados/i.test(r.text));
  for (const row of rows.slice(start + 1)) {
    if (/^Total de Movimientos/i.test(row.text)) break;
    const date = row.text.match(ROW);
    const month = date ? MONTHS.indexOf(date[2]!.toLowerCase()) : -1;
    if (!date || month < 0) {
      const cells = row.cells.filter((c) => c.x < REFERENCE_LEFT);
      if (cells[0] && cells[0].x >= DETAIL_LEFT && cells[0].x < DETAIL_INDENT) details.push(cells.map((c) => c.text).join(" "));
      continue;
    }
    finish();
    const money = row.cells.filter((c) => MONEY.test(c.text) && end(c) <= CREDIT_RIGHT && c.x >= REFERENCE_LEFT);
    // Movements have no year: use the latest one that does not pass the period.
    const monthDay = `${String(month + 1).padStart(2, "0")}-${date[1]}`;
    const year = Number(periodEnd.slice(0, 4));
    const movement: DebitMovement = {
      date: `${year}-${monthDay}` <= periodEnd ? `${year}-${monthDay}` : `${year - 1}-${monthDay}`,
      description: row.cells.filter((c) => c.x >= DETAIL_LEFT && c.x < REFERENCE_LEFT).map((c) => c.text).join(" ")
        .replace(/^[A-Z]\d{2} /, "").replace(/\d{6,}/g, "").replace(/\s+/g, " ").trim().toUpperCase() || "SIN DESCRIPCION",
      concept: "", who: null,
      amount: money.length === 1 ? parseMoney(money[0]!.text) * (end(money[0]!) <= CHARGE_RIGHT ? 1 : -1) : 0,
    };
    movements.push(movement);
    if (money.length !== 1) unread.push(movement);
    expected -= movement.amount;
    checkBalance(row, movement.date);
  }
  finish();

  const out = movements.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0);
  const into = -movements.filter((m) => m.amount < 0).reduce((a, m) => a + m.amount, 0);
  const mismatches: Mismatch[] = [];
  const compare = (check: Mismatch["check"], printed: number | null, computed: number) => {
    if (printed !== computed) mismatches.push({ check, printed: printed ?? 0, computed });
  };
  compare("charges", amountAfter(rows, /TOTAL IMPORTE CARGOS/i), out);
  compare("credits", amountAfter(rows, /TOTAL IMPORTE ABONOS/i), into);
  compare("final", closing, opening + into - out);

  const account = rows.slice(0, 8).map((r) => r.text)
    .find((x) => /Cuenta|Libret|N[oó]mina|Ahorro|Maestra/i.test(x) && !/Estado de Cuenta|No\.|\d/i.test(x)) ?? "Débito";
  const number = rows.map((r) => r.text.match(/No\. de Cuenta (\d{10})\b/i)).find((m) => m)?.[1];
  const own = number ? shortCode(number) : null;
  return {
    id: `debit|${account}|${own ?? ""}|${periodEnd}`, account, own, periodStart, periodEnd, opening, closing,
    setAside: amountAfter(rows, /Saldo Global/i) ?? 0, movements: movements.filter((m) => m.amount !== 0), mismatches,
    doubtful: [...doubtful, ...unread.map((m) => m.date)],
  };
}

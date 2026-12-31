import type { Row } from "../src/core/types";

type Cell = [x: number, end: number, text: string];
const row = (...cells: Cell[]): Row => ({ cells: cells.map(([x, end, text]) => ({ x, end, text })), text: cells.map((c) => c[2]).join(" ") });
const out = (amount: string): Cell => [385, 417, amount];
const into = (amount: string): Cell => [425, 458, amount];
const move = (date: string, text: string, amount: Cell): Row => row([15, 50, date], [59, 95, date], [107, 240, text], amount);
const under = (...lines: string[]): Row[] => lines.map((l, i) => row([106, 200, l], ...(i ? [] : [[319, 420, "Referencia 0099887766"] as Cell])));

/** An invented debit statement that follows BBVA's layout. */
export function fakeDebit(): Row[] {
  return [
    row([511, 598, "Estado de Cuenta"]),
    row([460, 598, "Libretón Inventado"]),
    row([319, 347, "Periodo"], [481, 596, "DEL 05/12/2024 AL 04/01/2025"]),
    row([318, 371, "No. de Cuenta"], [540, 596, "0123456789"]),
    row([11, 77, "Saldo Promedio"], [256, 296, "999.00"], [308, 368, "Saldo Anterior"], [542, 582, "1,000.00"]),
    row([11, 117, "Saldo Promedio Gravable"], [278, 296, "0.00"], [308, 354, "Saldo Final"], [542, 582, "9,250.00"]),
    row([320, 372, "Saldo Global"], [510, 515, "$"], [531, 569, "500.00"]),
    row([9, 183, "Detalle de Movimientos Realizados"]),
    row([21, 44, "OPER"], [70, 84, "LIQ"], [105, 162, "DESCRIPCION"]),
    move("05/DIC", "SPEI RECIBIDOBANCO X", into("20,000.00")),
    ...under("0051224sueldo", "00014180001112223334", "MBAN01002412050012345678", "EMPRESA INVENTADA SA"),
    move("06/DIC", "SPEI ENVIADO BANCO X", out("5,000.00")),
    row([15, 39, "BBVA MEXICO, S.A."]),
    row([345, 381, "No. de Cuenta"], [533, 587, "0123456789"]),
    ...under("0061224renta depa 5512345678", "00072180009998887776", "MBAN01002412060012345678", "MARIA INVENTADA"),
    move("10/DIC", "PAGO CUENTA DE TERCERO", out("250.00")),
    ...under("BNET 9876543210 tacos"),
    move("20/DIC", "PAGO TARJETA DE CREDITO", out("6,000.00")),
    move("02/ENE", "OXXO REFORMA", out("500.00")),
    ...under("RFC: CCO 8605231N4 AUT: 123456"),
    row([9, 117, "Total de Movimientos"]),
    row([26, 129, "TOTAL IMPORTE CARGOS"], [238, 279, "11,750.00"], [316, 441, "TOTAL MOVIMIENTOS CARGOS"], [581, 590, "4"]),
    row([26, 130, "TOTAL IMPORTE ABONOS"], [239, 280, "20,000.00"], [317, 441, "TOTAL MOVIMIENTOS ABONOS"], [585, 589, "1"]),
  ];
}

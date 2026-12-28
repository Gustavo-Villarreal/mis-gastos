import type { Row } from "../src/core/types";

const row = (...cells: [number, string][]): Row => ({
  cells: cells.map(([x, text]) => ({ x, text })),
  text: cells.map(([, text]) => text).join(" "),
});

/** An invented statement that follows BBVA's layout. */
export function fakeRows(): Row[] {
  return [
    row([309, "Periodo:"], [480, "06-mar-2025 al 05-abr-2025"]),
    row([309, "Fecha límite de pago:1"], [498, "viernes, 25-abr-2025"]),
    row([17, "TARJETA ORO BBVA (ORO)"], [539, "$1,962.00"]),
    row([309, "Pago mínimo + compras y cargo diferidos a meses:3"], [545, "$900.00"]),
    row([309, "Pago mínimo:4"], [550, "$250.00"]),
    row([60, "RESUMEN DE CARGOS Y ABONOS DEL PERIODO"], [326, "INDICADORES"]),
    row([24, "Adeudo del periodo anterior"], [199, "$1,000.00"], [321, "Monto de intereses pagados"], [544, "$9,999.99"]),
    row([24, "Cargos regulares (no a meses)"], [199, "+ $1,100.00"]),
    row([24, "Cargos compras a meses (capital)7"], [199, "+ $800.00"]),
    row([24, "Monto de"], [199, "+ $50.00"]),
    row([24, "Monto de comisiones"], [199, "+ $0.00"], [321, "administración"]),
    row([24, "IVA de intereses y comisiones"], [199, "+ $12.00"]),
    row([24, "Pagos y abonos"], [246, "- $1,000.00"]),
    row([24, "PAGO PARA NO GENERAR"], [199, "$1,962.00"]),
    row([321, "Saldo cargo a meses:"], [521, "$5,099.00"]),
    row([321, "Límite de crédito:"], [540, "$40,000.00"]),
    row([241, "DESGLOSE DE MOVIMIENTOS"]),
    row([19, "10-ene-2025"], [81, "TIENDA A ; Tarjeta Digital"], [313, "$300.00"], [371, "$99.00"], [432, "$100.00"], [495, "2 de 3"], [555, "0.00%"]),
    row([19, "01-mar-2025"], [81, "TIENDA B ; Tarjeta Digital"], [313, "$1,200.00"], [371, "$1,000.00"], [432, "$200.00"], [495, "1 de 6"], [555, "0.00%"]),
    row([21, "02-may-2024"], [84, "EFECTIVO INMEDIATO"], [194, "$6,000.00"], [255, "$4,000.00"], [319, "$50.00"], [380, "$12.00"], [432, "$550.00"], [492, "11 de 24"], [552, "12.00%"]),
    row([35, "07-mar-2025"], [122, "08-mar-2025"], [203, "TACOS EL EJEMPLO"], [516, "+ $1,000.00"]),
    row([35, "08-mar-2025"], [122, "09-mar-2025"], [203, "PAYPAL *NETFLIX 12345678 ; Tarjeta Digital"], [516, "+ $100.00"]),
    row([203, "USD $5.00 TIPO DE CAMBIO $20.00"]),
    row([35, "09-mar-2025"], [122, "10-mar-2025"], [203, "BMOVIL.PAGO TDC"], [540, "- $1,000.00"]),
    row([35, "10-mar-2025"], [122, "11-mar-2025"], [203, "TIENDA B A 06 MESES S/I ; Tarjeta Digital"], [516, "+ $1,200.00"]),
    row([35, "05-abr-2025"], [122, "06-abr-2025"], [203, "02 DE 03 TIENDA A ; Tarjeta Digital"], [516, "+ $100.00"]),
    row([35, "05-abr-2025"], [122, "06-abr-2025"], [203, "01 DE 06 TIENDA B ; Tarjeta Digital"], [516, "+ $200.00"]),
    row([35, "05-abr-2025"], [122, "06-abr-2025"], [203, "11 DE 24 EFECTIVO INMEDIATO 24"], [516, "+ $500.00"]),
    row([35, "05-abr-2025"], [122, "06-abr-2025"], [203, "* INTERESES EFI *"], [516, "+ $50.00"]),
    row([453, "Total cargos"], [516, "$3,150.00"]),
    row([451, "Total abonos"], [540, "-$1,000.00"]),
  ];
}

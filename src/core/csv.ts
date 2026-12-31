export interface CsvLine { date: string; description: string; amount: number; counts: boolean }

const cell = (value: string): string => {
  // A leading = + - or @ would run as a formula when opened in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function toCsv<L extends CsvLine>(header: string[], lines: L[], categoryName: (l: L) => string, yes: string, no: string): string {
  const rows = lines.map((l) =>
    [cell(l.date), cell(l.description), cell(categoryName(l)), (l.amount / 100).toFixed(2), cell(l.counts ? yes : no)].join(","),
  );
  return "\ufeff" + [header.map(cell).join(","), ...rows].join("\r\n");
}

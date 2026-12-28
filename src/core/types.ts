/** All money is in integer cents; all dates are ISO yyyy-mm-dd strings. */

/** One visual line of the PDF: text fragments with their horizontal position. */
export interface Row {
  cells: { x: number; text: string }[];
  text: string;
}

export interface Movement {
  date: string;
  description: string;
  /** Positive for charges, negative for payments and credits. */
  amount: number;
  digitalCard: boolean;
  foreign?: { currency: string; amount: number };
}

export interface Plan {
  date: string;
  description: string;
  original: number;
  pending: number;
  payment: number;
  paid: number;
  total: number;
  /** Annual rate in percent; 0 for "meses sin intereses". */
  rate: number;
}

export interface Summary {
  previousBalance: number;
  regularCharges: number;
  instalmentCapital: number;
  interest: number;
  fees: number;
  tax: number;
  credits: number;
  payToAvoidInterest: number;
}

export interface Statement {
  id: string;
  card: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string | null;
  minimumPayment: number | null;
  creditLimit: number | null;
  summary: Summary;
  movements: Movement[];
  plans: Plan[];
  /** Totals that did not match the ones the bank printed. */
  mismatches: Mismatch[];
}

export interface Mismatch {
  check: "charges" | "credits" | "plans" | "regular" | "balance";
  printed: number;
  computed: number;
}

/** Calendar helpers on ISO dates. Everything is UTC, so no time zone can shift a day. */
const DAY_MS = 86_400_000;

export const toDay = (iso: string): number => Math.round(Date.parse(iso) / DAY_MS);
export const fromDay = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const monthOf = (iso: string): string => iso.slice(0, 7);
export const monthIndex = (iso: string): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
export const monthFrom = (index: number): string =>
  `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
export const daysIn = (index: number): number => new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
/** A day of a month; day 31 becomes the last day of shorter months. */
export const dateIn = (index: number, day: number): string =>
  `${monthFrom(index)}-${String(Math.min(day, daysIn(index))).padStart(2, "0")}`;

/** Today on the phone's own calendar. */
export function today(): string {
  const d = new Date();
  return dateIn(d.getFullYear() * 12 + d.getMonth(), d.getDate());
}

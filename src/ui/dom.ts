import { t } from "./es";

type Child = Node | string | null | false;
type Props = Record<string, unknown>;

/** Create an element. Text is always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value as EventListener);
    else if (key.startsWith("--")) el.style.setProperty(key, String(value));
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const c of children) if (c !== null && c !== false) el.append(c);
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
export function svg(tag: string, props: Record<string, string | number>, ...children: (Node | string | null | false)[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(props)) el.setAttribute(key, String(value));
  for (const c of children) if (c) el.append(c);
  return el;
}

const currency = new Intl.NumberFormat(t.locale, { style: "currency", currency: "MXN" });
export const money = (cents: number): string => currency.format(cents / 100);

const dollars = new Intl.NumberFormat(t.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Always says USD, so it is never mistaken for pesos. */
export const usd = (cents: number): string => `USD ${dollars.format(cents / 100)}`;
export const pesosPerDollar = (value: number): string => `$${value.toFixed(2)}`;

/** The one big figure of a screen: smaller cents make the pesos quicker to read. */
export function bigMoney(cents: number): HTMLElement {
  const [pesos, rest] = money(cents).split(".");
  return h("p", { class: "total" }, pesos!, rest !== undefined && h("span", { class: "cents" }, `.${rest}`));
}

const INITIALS = new Set(["ADO", "ATT", "BBVA", "CFE", "HEB", "IMSS", "SAT", "TDC", "USA"]);
const SMALL = new Set(["DE", "DEL", "EL", "LA", "LAS", "LOS", "Y", "EN"]);
/** Bank names arrive in capitals. Only what is shown changes; the stored name stays. */
export function pretty(name: string): string {
  if (name !== name.toUpperCase()) return name;
  return name.replace(/\p{L}+/gu, (word, at: number) => {
    // The end of an address, as in "NETFLIX.COM".
    if (at > 0 && name[at - 1] === "." && word.length <= 3) return word.toLowerCase();
    if (at > 0 && SMALL.has(word)) return word.toLowerCase();
    if (INITIALS.has(word) || !/[AEIOUÁÉÍÓÚ]/.test(word)) return word;
    return word.charAt(0) + word.slice(1).toLowerCase();
  });
}

const whole = new Intl.NumberFormat(t.locale, { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
/** For estimates: false precision would suggest more certainty than there is. */
export const rounded = (cents: number): string => whole.format(Math.round(cents / 10_000) * 100);
/** Short axis labels such as $40k. */
export const compact = (cents: number): string =>
  cents >= 100_000 ? `$${Number((cents / 100_000).toFixed(cents >= 1_000_000 ? 0 : 1))}k` : `$${Math.round(cents / 100)}`;

const utc = (iso: string) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00Z`);
const formatter = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(t.locale, { timeZone: "UTC", ...o });
const DAY = formatter({ day: "numeric", month: "short" });
const FULL = formatter({ day: "numeric", month: "long", year: "numeric" });
const MONTH = formatter({ month: "long", year: "numeric" });
const TICK = formatter({ month: "short" });
const SHORT_MONTH = formatter({ month: "short", year: "numeric" });
export const shortMonth = (iso: string) => SHORT_MONTH.format(utc(iso));
const LONG_DAY = formatter({ weekday: "long", day: "numeric", month: "long" });
const WEEKDAY = formatter({ weekday: "long" });
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const longDay = (iso: string) => upperFirst(LONG_DAY.format(utc(iso)));
/** 4 January 1970 was a Sunday. */
export const weekdayName = (n: number) => upperFirst(WEEKDAY.format(new Date(Date.UTC(1970, 0, 4 + n))));
export const day = (iso: string) => DAY.format(utc(iso));
export const fullDate = (iso: string) => FULL.format(utc(iso));
export const dayNumber = (iso: string) => String(Number(iso.slice(8)));
export const month = (iso: string) => MONTH.format(utc(iso));
export const monthTick = (iso: string) => TICK.format(utc(iso)).replace(".", "").slice(0, 3);

export function download(name: string, type: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

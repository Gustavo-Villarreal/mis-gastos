import type { MonthDue } from "../core/analyze";
import type { DayPoint, GroupTotal } from "../core/insights";
import type { MonthTotals } from "../core/trends";
import type { Plan } from "../core/types";
import { compact, day, h, money, month, monthTick, svg } from "./dom";
import { t } from "./es";

/** The total split into groups. The list under it carries names and amounts. */
export function splitBar(groups: GroupTotal[]): Node {
  const shown = groups.filter((g) => g.amount > 0);
  return h("div", { class: "split", "aria-hidden": true },
    ...shown.map((g) => h("span", { class: `g-${g.key}`, "--g": g.amount })));
}

const W = 340, H = 170, LEFT = 38, TOP = 10, BOTTOM = 22;

/** Running total of purchases, with the previous period behind it. */
export function dayChart(points: DayPoint[], before: DayPoint[] | null): Node {
  const max = niceMax(Math.max(1, ...points.map((p) => p.running), ...(before ?? []).map((p) => p.running)));
  const last = points.length - 1;
  const x = (i: number) => LEFT + (Math.min(i, last) / Math.max(1, last)) * (W - LEFT - 6);
  const y = (v: number) => TOP + (1 - Math.max(0, v) / max) * (H - TOP - BOTTOM);
  const line = (ps: DayPoint[]) => ps.slice(0, last + 1).map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.running).toFixed(1)}`).join("");

  const guide = svg("line", { class: "guide", y1: TOP, y2: H - BOTTOM });
  const dot = svg("circle", { class: "dot", r: 5 });
  const middle = Math.round(last / 2);
  const plot = svg("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" },
    ...[0, 0.5, 1].flatMap((f) => [
      svg("line", { class: "grid", x1: LEFT, x2: W, y1: y(max * f), y2: y(max * f) }),
      svg("text", { class: "tick", x: LEFT - 6, y: y(max * f) + 3.5, "text-anchor": "end" }, compact(max * f)),
    ]),
    ...([[0, "start"], [middle, "middle"], [last, "end"]] as const).map(([i, anchor]) =>
      svg("text", { class: "tick", x: x(i), y: H - 5, "text-anchor": anchor }, day(points[i]!.date))),
    before && svg("path", { class: "line before", d: line(before) }),
    svg("path", { class: "area", d: `${line(points)}L${x(last)} ${y(0)}L${x(0)} ${y(0)}Z` }),
    svg("path", { class: "line", d: line(points) }),
    guide, dot);

  const readout = h("div", { class: "readout" });
  // A real slider on top of the plot gives touch, mouse and keyboard control.
  const slider = h("input", { type: "range", min: 0, max: last, step: 1, "aria-label": t.daySlider });
  const show = (i: number) => {
    const p = points[i]!;
    for (const [k, v] of [["x1", x(i)], ["x2", x(i)]] as const) guide.setAttribute(k, String(v));
    dot.setAttribute("cx", String(x(i)));
    dot.setAttribute("cy", String(y(p.running)));
    const detail = p.amount === 0 ? t.dayNothing : t.dayDetail(money(p.amount), p.biggest?.merchant ?? "");
    slider.setAttribute("aria-valuetext", `${day(p.date)}. ${detail} ${t.dayRunning(money(p.running))}`);
    readout.replaceChildren(
      h("strong", {}, `${day(p.date)}: ${detail}`),
      h("span", { class: "muted" }, t.dayRunning(money(p.running)), before?.[i] ? `. ${t.dayBefore(money(before[i]!.running))}` : ""));
  };
  // Start on the most expensive day: it explains the steepest part of the line.
  const peak = points.reduce((a, p, i) => (p.amount > points[a]!.amount ? i : a), 0);
  slider.value = String(peak);
  slider.addEventListener("input", () => show(Number(slider.value)));
  show(peak);
  return h("figure", { class: "card" },
    before && h("div", { class: "legend" }, h("span", { class: "key" }, t.thisPeriod), h("span", { class: "key before" }, t.previousPeriod)),
    h("div", { class: "plot" }, plot, slider),
    readout);
}

function niceMax(value: number): number {
  const unit = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 4, 5, 8, 10].find((m) => m * unit >= value) ?? 10) * unit;
}

/** One column per imported statement; tapping one opens it. */
export function historyChart(items: { id: string; month: string; total: number }[], current: string, onPick: (id: string) => void): Node {
  const max = Math.max(1, ...items.map((i) => i.total));
  return h("figure", { class: "card" },
    h("div", { class: "stairs history" }, ...items.map((i) =>
      h("button", { type: "button", class: "stair", "aria-pressed": i.id === current, "aria-label": `${month(i.month)}: ${money(i.total)}`, onclick: () => onPick(i.id) },
        h("span", { class: "cap" }, compact(i.total)),
        h("span", { class: "stair-bar", "--h": `${(i.total / max) * 82}%` }, h("span", { class: `seg${i.id === current ? "" : " context"}`, "--g": 1 })),
        h("span", { class: "stair-tick" }, monthTick(i.month))))));
}

/** Committed payments stepping down as each plan ends. */
export function staircase(all: MonthDue[], planName: (p: Plan) => string): Node | null {
  const months = all.slice(0, 18);
  if (!months.length) return null;
  const max = Math.max(...months.map((m) => m.amount));
  const detail = h("div", { class: "readout", "aria-live": "polite" });
  const buttons: HTMLButtonElement[] = [];
  const select = (m: MonthDue, index: number) => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    detail.replaceChildren(
      h("strong", {}, `${month(m.month)}: ${money(m.amount)}`),
      h("span", { class: "muted" }, m.ending.length ? t.endingThen(m.ending.map(planName).join(", ")) : t.nothingEnds));
  };
  months.forEach((m, i) => {
    const stays = m.amount - m.endingAmount;
    const label = `${month(m.month)}: ${money(m.amount)}. ${m.ending.length ? `${t.endsThen}: ${money(m.endingAmount)}` : t.nothingEnds}`;
    buttons.push(h("button", { type: "button", class: "stair", "aria-label": label, onclick: () => select(m, i) },
      h("span", { class: "stair-bar", "--h": `${(m.amount / max) * 100}%` },
        m.endingAmount > 0 && h("span", { class: "seg ends", "--g": m.endingAmount }),
        stays > 0 && h("span", { class: "seg", "--g": stays })),
      h("span", { class: "stair-tick" }, months.length > 12 && i % 2 ? "" : monthTick(m.month))));
  });
  select(months[0]!, 0);
  return h("figure", { class: "card" },
    h("div", { class: "legend" }, h("span", { class: "key" }, t.continues), h("span", { class: "key ends" }, t.endsThen)),
    h("div", { class: "stairs" }, ...buttons),
    detail);
}

/** Money in (wide, pale) behind money out (narrow, strong), month by month. */
export function flowChart(all: MonthTotals[], open: string): Node {
  const months = all.slice(-12);
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.spent]));
  const detail = h("div", { class: "readout", "aria-live": "polite" });
  const describe = (m: MonthTotals) => {
    const kept = m.income - m.spent;
    const result = m.income > 0 && !m.gaps.length ? `, ${kept >= 0 ? t.trends.kept(money(kept)) : t.trends.short(money(-kept))}` : "";
    return `${t.trends.detail(money(m.income), money(m.spent))}${result}`;
  };
  const buttons = months.map((m, i) =>
    h("button", { type: "button", class: `stair${m.gaps.length ? " partial" : ""}`, "aria-label": `${month(m.month)}: ${describe(m)}. ${m.gaps.length ? t.trends.partial : ""}`, onclick: () => select(i) },
      h("span", { class: "flow-bars" },
        h("span", { class: "flow-in", "--h": `${(m.income / max) * 100}%` }),
        h("span", { class: "flow-out", "--h": `${(Math.max(0, m.spent) / max) * 100}%` })),
      h("span", { class: "stair-tick" }, monthTick(m.month))));
  const select = (index: number) => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === index)));
    const m = months[index]!;
    detail.replaceChildren(h("strong", {}, month(m.month)), h("span", {}, describe(m)), m.gaps.length ? h("span", { class: "muted" }, t.trends.partial) : "");
  };
  select(Math.max(0, months.findIndex((m) => m.month === open)));
  return h("figure", { class: "card" },
    h("div", { class: "legend" }, h("span", { class: "key before" }, t.trends.income), h("span", { class: "key" }, t.trends.spent)),
    h("div", { class: "stairs" }, ...buttons), detail);
}

/** Tiny columns that show one category over the months; the text beside it has the numbers. */
export function miniBars(values: number[]): Node {
  const max = Math.max(1, ...values);
  return h("span", { class: "mini", "aria-hidden": true },
    ...values.map((v) => h("i", { "--h": `${Math.max(4, (Math.max(0, v) / max) * 100)}%` })));
}

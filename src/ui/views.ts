import { digest, endingWithin, endMonth, isDeferred, isLoan, remaining, schedule, type Digest, type Line, type Overrides } from "../core/analyze";
import { merchantName, type Category } from "../core/categories";
import { dailyPurchases, forecast, groupTotals, previousStatement, quickStats } from "../core/insights";
import type { Plan, Statement } from "../core/types";
import { dayChart, historyChart, splitBar, staircase } from "./charts";
import { fullDate, h, longDay, money, month, rounded, shortMonth, weekdayName } from "./dom";
import { t } from "./es";
import { categoryIcon, icon, statIcon } from "./icons";

type Child = Node | string | null | false;

export interface MovementFilter { category: Category | "all"; query: string }

export interface Actions {
  openCategory(category: Category): void;
  openPlans(): void;
  openStatement(id: string): void;
  editLine(line: Line): void;
}

const section = (title: string, ...children: Child[]) => h("section", {}, h("h2", {}, title), ...children);
const planName = (p: Plan): string => (isDeferred(p) ? t.categories.deferred : merchantName(p.description));

// ------------------------------------------------------------------ summary

function mismatchNotice(st: Statement): Node | null {
  if (!st.mismatches.length) return null;
  return h("div", { class: "notice", role: "alert" },
    h("strong", {}, t.mismatchTitle),
    h("p", {}, t.mismatchBody),
    h("ul", {}, ...st.mismatches.map((m) =>
      h("li", {}, `${t.mismatch[m.check]}. ${t.mismatchRow(money(m.printed), money(m.computed))}`))));
}

function comparison(d: Digest, before: Digest | null): string {
  if (!before) return t.noPrevious;
  const diff = d.total - before.total;
  if (diff === 0) return t.same;
  return diff > 0 ? t.more(money(diff)) : t.less(money(-diff));
}

/** The total, how it splits, and a list that opens into detail. */
function totalSection(d: Digest, before: Digest | null, actions: Actions): Node {
  const groups = groupTotals(d);
  // Unsorted purchases go last: they are a task, not an insight.
  const sorted = [...groups].sort((a, b) => Number(a.key === "rest") - Number(b.key === "rest") || b.amount - a.amount);
  const unsorted = d.categories.find((c) => c.key === "uncategorised")?.count ?? 0;
  return h("section", { class: "hero" },
    h("h2", { class: "lead" }, t.spent),
    h("p", { class: "total" }, money(d.total)),
    h("p", { class: "muted" }, comparison(d, before)),
    splitBar(groups),
    h("ul", { class: "groups" }, ...sorted.map((g) => h("li", {},
      h("details", {},
        h("summary", {},
          h("span", { class: `swatch g-${g.key}` }),
          h("span", { class: "name" }, t.groups[g.key]),
          h("span", { class: "share muted" }, share(g.amount, d.total)),
          h("span", { class: "amount" }, money(g.amount))),
        h("ul", {}, ...g.categories.map((c) => h("li", {},
          h("button", { type: "button", class: "sub", onclick: () => actions.openCategory(c.key) },
            icon(categoryIcon[c.key]),
            h("span", { class: "name" }, t.categories[c.key]),
            h("span", { class: "amount" }, money(c.amount)))))))))),
    unsorted > 0 && h("button", { type: "button", class: "nudge", onclick: () => actions.openCategory("uncategorised") }, t.sortOut(unsorted)));
}

function share(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return "";
  const percent = Math.round((part / whole) * 100);
  return percent < 1 ? "<1%" : `${percent}%`;
}

function statsSection(st: Statement, d: Digest): Node {
  const s = quickStats(st, d);
  const tile = (i: keyof typeof statIcon, label: string, value: string, note: string, extra: Child = null) =>
    h("div", { class: "stat" },
      h("dt", {}, icon(statIcon[i]), label),
      h("dd", {}, h("span", { class: "value" }, value), extra, h("span", { class: "muted block name" }, note)));
  return section(t.stats.title, h("dl", { class: "stats" },
    tile("day", t.stats.perDay, money(s.perDay), t.stats.perDayNote),
    s.biggest && tile("biggest", t.stats.biggest, money(s.biggest.amount), s.biggest.merchant),
    s.mostVisited && tile("visited", t.stats.visited, s.mostVisited.merchant, t.times(s.mostVisited.count)),
    s.topWeekday && tile("weekday", t.stats.weekday, weekdayName(s.topWeekday.weekday), t.stats.weekdayNote(money(s.topWeekday.amount))),
    s.creditUsed && tile("credit", t.stats.credit, `${Math.round(s.creditUsed.ratio * 100)}%`, t.stats.creditNote(rounded(s.creditUsed.owed), rounded(s.creditUsed.limit)),
      h("span", { class: "meter", "aria-hidden": true, "--p": `${Math.min(100, s.creditUsed.ratio * 100)}%` })),
    tile("fees", t.stats.fees, money(s.fees), s.fees > 0 ? t.stats.feesNote : t.stats.feesNone)));
}

function nextSection(st: Statement, all: Statement[], overrides: Overrides): Node {
  const f = forecast(st, all, overrides);
  const next = schedule(st)[0]?.month ?? shiftMonth(st.periodEnd);
  const part = (kind: string, label: string, note: string, amount: string) => h("li", {},
    h("span", { class: `swatch ${kind}` }),
    h("span", {}, label, h("span", { class: "muted block" }, note)),
    h("span", { class: "amount" }, amount));
  return section(t.next.title,
    st.dueDate && h("div", { class: "due" },
      h("span", {}, t.next.due(fullDate(st.dueDate)), h("span", { class: "muted block" }, t.next.dueNote)),
      h("span", { class: "amount" }, money(st.summary.payToAvoidInterest))),
    h("div", { class: "card forecast" },
      h("p", {}, t.next.estimate(month(next))),
      h("p", { class: "figure" }, t.next.about(rounded(f.total))),
      h("div", { class: "split", "aria-hidden": true },
        f.committed > 0 && h("span", { class: "f-known", "--g": f.committed }),
        f.recurring > 0 && h("span", { class: "f-recurring", "--g": f.recurring }),
        f.usual > 0 && h("span", { class: "f-usual", "--g": f.usual })),
      h("ul", { class: "parts" },
        part("f-known", t.next.committed, t.next.committedNote, money(f.committed)),
        part("f-recurring", t.next.recurring, t.next.recurringNote, rounded(f.recurring)),
        part("f-usual", t.next.usual, t.next.usualNote(f.periods), rounded(f.usual))),
      f.oneOffs.length > 0 && h("p", { class: "muted" }, t.next.oneOffs(f.oneOffs.map((l) => `${l.merchant} (${rounded(l.amount)})`).join(", ")))));
}

function shiftMonth(iso: string): string {
  const [y = 0, m = 1] = iso.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function summaryView(st: Statement, all: Statement[], overrides: Overrides, actions: Actions): Child[] {
  const d = digest(st, overrides);
  const before = previousStatement(st, all);
  const beforeDigest = before ? digest(before, overrides) : null;
  const history = all.filter((s) => s.card === st.card).slice(0, 8).reverse();
  const stairs = staircase(schedule(st), planName);
  return [
    mismatchNotice(st),
    totalSection(d, beforeDigest, actions),
    history.length > 1 && section(t.history, historyChart(
      history.map((s) => ({ id: s.id, month: s.periodEnd, total: digest(s, overrides).total })), st.id, actions.openStatement)),
    statsSection(st, d),
    nextSection(st, all, overrides),
    section(t.dayByDay, h("p", { class: "muted" }, t.dayByDayNote),
      dayChart(dailyPurchases(st, d), before && beforeDigest ? dailyPurchases(before, beforeDigest) : null)),
    section(t.topMerchants, h("ol", { class: "list" }, ...d.merchants.slice(0, 5).map((m) =>
      h("li", { class: "row" },
        h("span", {}, h("span", { class: "name" }, m.key), h("span", { class: "muted block" }, t.times(m.count))),
        h("span", { class: "amount" }, money(m.amount)))))),
    section(t.endingSoon, endingSoon(st)),
    stairs && section(t.staircase, h("p", { class: "muted" }, t.staircaseHint), stairs,
      h("button", { type: "button", onclick: actions.openPlans }, t.seePlans)),
  ];
}

// -------------------------------------------------------------- instalments

function planRow(st: Statement, p: Plan): Node {
  const left = remaining(p);
  const meta = [t.planProgress(p.paid, p.total), t.planOwed(money(p.pending))];
  if (p.rate > 0) meta.push(t.rate(p.rate));
  return h("li", { class: "plan" },
    h("div", { class: "row" }, h("span", { class: "name" }, planName(p)), h("span", { class: "amount" }, t.perMonth(money(p.payment)))),
    h("div", { class: `track${left <= 2 && !isLoan(p) ? " soon" : ""}`, "aria-hidden": true, "--p": `${(p.paid / p.total) * 100}%` }),
    h("div", { class: "row muted" }, h("span", {}, meta.join(", ")), h("span", {}, left ? t.lastPayment(shortMonth(endMonth(st, p))) : "")));
}

function endingSoon(st: Statement): Node {
  const plans = endingWithin(st, 2);
  if (!plans.length) return h("p", { class: "muted" }, t.endingNone);
  return h("div", { class: "stackless" },
    h("p", {}, t.freesUp(money(plans.reduce((a, p) => a + p.payment, 0)))),
    h("ul", { class: "list" }, ...plans.map((p) => planRow(st, p))));
}

export function plansView(st: Statement): Child[] {
  if (!st.plans.length) return [h("p", { class: "muted" }, t.noPlans)];
  const months = schedule(st);
  const soon = endingWithin(st, 2);
  const later = st.plans.filter((p) => !soon.includes(p)).sort((a, b) => remaining(a) - remaining(b) || b.payment - a.payment);
  const stairs = staircase(months, planName);
  return [
    h("dl", { class: "pair" },
      h("div", {}, h("dt", {}, t.monthlyNow), h("dd", {}, money(months[0]?.amount ?? 0))),
      h("div", {}, h("dt", {}, t.stillOwed), h("dd", {}, money(st.plans.reduce((a, p) => a + p.pending, 0))))),
    stairs && section(t.staircase, stairs),
    section(t.endingSoon, endingSoon(st)),
    later.length > 0 && section(t.laterPlans, h("ul", { class: "list" }, ...later.map((p) => planRow(st, p)))),
  ];
}

// ---------------------------------------------------------------- movements

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function movementsView(st: Statement, overrides: Overrides, filter: MovementFilter, actions: Actions): Child[] {
  const d = digest(st, overrides);
  if (filter.category !== "all" && !d.categories.some((c) => c.key === filter.category)) filter.category = "all";
  const results = h("div", { class: "days" });
  const count = h("p", { class: "muted", role: "status" });

  const update = () => {
    const query = plain(filter.query.trim());
    const lines = d.lines
      .filter((l) => filter.category === "all" || (l.counts && l.category === filter.category))
      .filter((l) => !query || plain(`${l.description} ${l.merchant}`).includes(query))
      .sort((a, b) => b.date.localeCompare(a.date));
    const days = new Map<string, Line[]>();
    for (const l of lines) days.set(l.date, [...(days.get(l.date) ?? []), l]);
    const total = lines.filter((l) => l.counts).reduce((a, l) => a + l.amount, 0);
    count.textContent = lines.length ? t.found(lines.length, money(total)) : t.noMovements;
    results.replaceChildren(...[...days].map(([date, group]) =>
      h("section", { class: "day" },
        h("h3", { class: "row" }, longDay(date),
          h("span", { class: "amount muted" }, money(group.filter((l) => l.counts).reduce((a, l) => a + l.amount, 0)))),
        h("ul", {}, ...group.map((l) => movementRow(l, actions))))));
  };

  const search = h("input", { type: "search", id: "search", value: filter.query, autocomplete: "off", enterkeyhint: "search" });
  search.addEventListener("input", () => { filter.query = search.value; update(); });
  const select = h("select", { id: "filter" },
    h("option", { value: "all" }, t.allCategories),
    ...d.categories.map((c) => h("option", { value: c.key, selected: c.key === filter.category }, t.categories[c.key])));
  select.addEventListener("change", () => { filter.category = select.value as Category | "all"; update(); });
  update();
  return [
    h("div", { class: "filters" },
      h("label", { class: "field", for: "search" }, t.search, search),
      h("label", { class: "field", for: "filter" }, t.filter, select),
      count),
    results,
  ];
}

const instalmentOf = (l: Line) => l.description.match(/^(\d{2}) DE (\d{2}) /i);

function movementRow(l: Line, actions: Actions): Node {
  const part = instalmentOf(l);
  const note = l.kind === "payment" || l.kind === "full-price" ? t.notCounted[l.kind]
    : l.kind === "refund" ? t.refund
    : part ? t.instalmentNote(Number(part[1]), Number(part[2]), t.categories[l.category])
    : t.categories[l.category];
  const name = l.kind === "payment" ? t.notCounted.payment : l.kind === "deferred" ? t.categories.deferred : l.merchant;
  const content = [
    h("span", { class: "badge" }, icon(l.kind === "payment" ? statIcon.credit : categoryIcon[l.category])),
    h("span", { class: "grow" }, h("span", { class: "name" }, name),
      l.kind !== "payment" && h("span", { class: "muted block" }, note),
      l.foreign ? h("span", { class: "muted block" }, `${l.foreign.currency} ${(l.foreign.amount / 100).toFixed(2)}`) : null),
    h("span", { class: `amount${l.counts ? "" : " muted"}` }, money(l.amount)),
  ];
  const editable = l.kind === "purchase" || l.kind === "instalment" || l.kind === "refund";
  return h("li", {}, editable
    ? h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editLine(l) }, ...content)
    : h("div", { class: "move" }, ...content));
}

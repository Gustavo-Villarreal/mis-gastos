import { digest, endingWithin, endMonth, isDeferred, isLoan, remaining, schedule, type Digest, type Overrides } from "../core/analyze";
import { CATEGORIES, merchantName, type Category } from "../core/categories";
import type { Entry } from "../core/ledger";
import { dailyPurchases, forecast, groupTotals, previousStatement, quickStats } from "../core/insights";
import type { Mismatch, Plan, Statement } from "../core/types";
import { dayChart, historyChart, staircase } from "./charts";
import { bigMoney, day, fullDate, h, longDay, money, month, pretty, rounded, shortMonth, weekdayName } from "./dom";
import { t } from "./es";
import { categoryBadge, categoryIcon, flowIcon, groupBadge, icon, plainBadge, uiIcon } from "./icons";

export type Child = Node | string | null | false;

export interface MovementFilter { category: Category | "all" | "income"; query: string }

export interface Actions {
  openCategory(category: Category): void;
  openPlans(): void;
  openStatement(id: string): void;
  editEntry(entry: Entry): void;
}

export const section = (title: string, ...children: Child[]) => h("section", {}, h("h2", {}, title), ...children);
const planName = (p: Plan): string => (isDeferred(p) ? t.categories.deferred : pretty(merchantName(p.description)));

// ------------------------------------------------------------------ summary

export function mismatchNotice(st: { periodStart: string; periodEnd: string; mismatches: Mismatch[]; doubtful?: string[]; opening?: number }): Node | null {
  if (!st.mismatches.length) return null;
  return h("div", { class: "notice", role: "alert" },
    h("strong", {}, t.mismatchTitle),
    h("p", {}, t.mismatchPeriod(`${day(st.periodStart)} al ${fullDate(st.periodEnd)}`)),
    h("p", {}, t.mismatchBody),
    h("ul", {}, ...st.mismatches.map((m) =>
      h("li", {}, `${t.mismatch[m.check]}. ${t.mismatchRow(money(m.printed), money(m.computed))}`))),
    // Debit statements saved by an older version never looked for the place.
    st.opening !== undefined && !st.doubtful && h("p", {}, t.mismatchAgain),
    !!st.doubtful?.length && h("p", {}, t.mismatchNear([...new Set(st.doubtful)].slice(0, 5).map(day).join(", "))));
}

function comparison(d: Digest, before: Digest | null): string {
  if (!before) return t.noPrevious;
  const diff = d.total - before.total;
  if (diff === 0) return t.same;
  return diff > 0 ? t.more(money(diff)) : t.less(money(-diff));
}

/** How a total splits, and a list that opens into detail. */
export function groupList(d: Pick<Digest, "categories">, total: number, openCategory: (c: Category) => void): Child[] {
  const groups = groupTotals(d);
  // Unsorted purchases go last: they are a task, not an insight.
  const sorted = [...groups].sort((a, b) => Number(a.key === "rest") - Number(b.key === "rest") || b.amount - a.amount);
  const unsorted = d.categories.find((c) => c.key === "uncategorised")?.count ?? 0;
  return [
    h("ul", { class: "list flush" }, ...sorted.map((g) => h("li", {},
      h("details", {},
        h("summary", {},
          groupBadge(g.key),
          h("span", { class: "grow" },
            h("span", { class: "group-line" },
              h("span", { class: "name" }, t.groups[g.key]),
              h("span", { class: "muted" }, share(g.amount, total)),
              h("span", { class: "amount" }, money(g.amount))),
            h("span", { class: `group-bar g-${g.key}`, "aria-hidden": true, "--p": `${total > 0 ? Math.max(0, Math.min(100, (g.amount / total) * 100)) : 0}%` }))),
        h("ul", {}, ...g.categories.map((c) => h("li", {},
          h("button", { type: "button", class: "sub", onclick: () => openCategory(c.key) },
            icon(categoryIcon[c.key]),
            h("span", { class: "name" }, t.categories[c.key]),
            h("span", { class: "amount" }, money(c.amount)))))))))),
    unsorted > 0 && h("button", { type: "button", class: "tonal", onclick: () => openCategory("uncategorised") }, t.sortOut(unsorted)),
  ];
}

const totalSection = (st: Statement, d: Digest, before: Digest | null): Node =>
  h("section", { class: "hero" },
    h("h2", { class: "lead" }, t.spent),
    bigMoney(d.total),
    h("p", { class: "muted" }, comparison(d, before)),
    // The payment is what the person has to act on, so it sits with the total.
    st.dueDate && h("dl", { class: "ends ruled" },
      h("div", {}, h("dt", {}, t.next.dueNote), h("dd", {}, money(st.summary.payToAvoidInterest))),
      h("div", {}, h("dt", {}, t.next.due), h("dd", {}, day(st.dueDate)))));

function share(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return "";
  const percent = Math.round((part / whole) * 100);
  return percent < 1 ? "<1%" : `${percent}%`;
}

function statsSection(st: Statement, d: Digest): Node {
  const s = quickStats(st, d);
  const tile = (label: string, value: string, note: string, extra: Child = null) =>
    h("div", { class: "stat" },
      h("dt", {}, label),
      h("dd", {}, h("span", { class: "value" }, value), extra, h("span", { class: "muted block name" }, note)));
  return section(t.stats.title, h("dl", { class: "stats" },
    tile(t.stats.perDay, money(s.perDay), t.stats.perDayNote),
    s.biggest && tile(t.stats.biggest, money(s.biggest.amount), pretty(s.biggest.merchant)),
    s.mostVisited && tile(t.stats.visited, pretty(s.mostVisited.merchant), t.times(s.mostVisited.count)),
    s.topWeekday && tile(t.stats.weekday, weekdayName(s.topWeekday.weekday), t.stats.weekdayNote(money(s.topWeekday.amount))),
    s.creditUsed && tile(t.stats.credit, `${Math.round(s.creditUsed.ratio * 100)}%`, t.stats.creditNote(rounded(s.creditUsed.owed), rounded(s.creditUsed.limit)),
      h("span", { class: "meter", "aria-hidden": true, "--p": `${Math.min(100, s.creditUsed.ratio * 100)}%` })),
    tile(t.stats.fees, money(s.fees), s.fees > 0 ? t.stats.feesNote : t.stats.feesNone)));
}

function nextSection(st: Statement, all: Statement[], overrides: Overrides): Node {
  const f = forecast(st, all, overrides);
  const next = schedule(st)[0]?.month ?? shiftMonth(st.periodEnd);
  const part = (kind: string, label: string, note: string, amount: string) => h("li", {},
    h("span", { class: `swatch ${kind}` }),
    h("span", {}, label, h("span", { class: "muted block" }, note)),
    h("span", { class: "amount" }, amount));
  return section(t.next.title,
    h("div", { class: "panel forecast" },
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
      f.oneOffs.length > 0 && h("p", { class: "muted" }, t.next.oneOffs(f.oneOffs.map((l) => `${pretty(l.merchant)} (${rounded(l.amount)})`).join(", ")))));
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
    totalSection(st, d, beforeDigest),
    mismatchNotice(st),
    section(t.whereTo, ...groupList(d, d.total, actions.openCategory)),
    nextSection(st, all, overrides),
    history.length > 1 && section(t.history, historyChart(
      history.map((s) => ({ id: s.id, month: s.periodEnd, total: digest(s, overrides).total })), st.id, actions.openStatement)),
    statsSection(st, d),
    section(t.dayByDay, h("p", { class: "muted" }, t.dayByDayNote),
      dayChart(dailyPurchases(st, d), before && beforeDigest ? dailyPurchases(before, beforeDigest) : null)),
    section(t.topMerchants, h("ol", { class: "list" }, ...d.merchants.slice(0, 5).map((m) =>
      h("li", { class: "row" },
        h("span", {}, h("span", { class: "name" }, pretty(m.key)), h("span", { class: "muted block" }, t.times(m.count))),
        h("span", { class: "amount" }, money(m.amount)))))),
    section(t.endingSoon, endingSoon(st)),
    stairs && section(t.staircase, h("p", { class: "muted" }, t.staircaseHint), stairs,
      h("button", { type: "button", class: "tonal", onclick: actions.openPlans }, t.seePlans)),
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
  return h("div", {},
    h("p", {}, t.freesUp(money(plans.reduce((a, p) => a + p.payment, 0)))),
    h("ul", { class: "list" }, ...plans.map((p) => planRow(st, p))));
}

export function plansView(st: Statement): Child[] {
  if (!st.plans.length) return [h("p", { class: "muted" }, t.noPlans)];
  const months = schedule(st);
  const soon = endingWithin(st, 2);
  const later = st.plans.filter((p) => !soon.includes(p) && remaining(p) > 0).sort((a, b) => remaining(a) - remaining(b) || b.payment - a.payment);
  const stairs = staircase(months, planName);
  return [
    h("section", { class: "hero" },
      h("h2", { class: "lead" }, t.monthlyNow),
      bigMoney(months[0]?.amount ?? 0),
      h("p", { class: "muted" }, t.stillOwed(money(st.plans.reduce((a, p) => a + p.pending, 0))))),
    stairs && section(t.staircase, stairs),
    section(t.endingSoon, endingSoon(st)),
    later.length > 0 && section(t.laterPlans, h("ul", { class: "list" }, ...later.map((p) => planRow(st, p)))),
  ];
}

// ---------------------------------------------------------------- movements

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function movementsView(entries: Entry[], filter: MovementFilter, actions: Actions): Child[] {
  const spent = entries.filter((e) => e.counts === "out");
  const present = CATEGORIES.filter((c) => spent.some((e) => e.category === c));
  const hasIncome = entries.some((e) => e.counts === "in");
  if (filter.category === "income" ? !hasIncome : filter.category !== "all" && !present.includes(filter.category)) filter.category = "all";
  const results = h("div", { class: "days" });
  const count = h("p", { class: "muted", role: "status" });
  const total = (list: Entry[]) => list.filter((e) => e.counts === "out").reduce((a, e) => a + e.amount, 0);

  const update = () => {
    const query = plain(filter.query.trim());
    const list = entries
      .filter((e) => filter.category === "all" || (filter.category === "income" ? e.counts === "in" : e.counts === "out" && e.category === filter.category))
      .filter((e) => !query || plain(`${e.name} ${e.note}`).includes(query))
      .sort((a, b) => b.date.localeCompare(a.date));
    const days = new Map<string, Entry[]>();
    for (const e of list) days.set(e.date, [...(days.get(e.date) ?? []), e]);
    count.textContent = list.length ? t.found(list.length, money(total(list))) : t.noMovements;
    results.replaceChildren(...[...days].map(([date, group]) =>
      h("section", { class: "day" },
        h("h3", { class: "row" }, longDay(date), h("span", { class: "amount muted" }, money(total(group)))),
        h("ul", {}, ...group.map((e) => entryRow(e, actions))))));
  };

  const search = h("input", { type: "search", value: filter.query, autocomplete: "off", enterkeyhint: "search", placeholder: t.search, "aria-label": t.search });
  search.addEventListener("input", () => { filter.query = search.value; update(); });
  const amounts = new Map(present.map((c) => [c, total(spent.filter((e) => e.category === c))]));
  const options: [MovementFilter["category"], string][] = [
    ["all", t.allCategories], ...(hasIncome ? [["income", t.income] as [MovementFilter["category"], string]] : []),
    ...present.sort((a, b) => amounts.get(b)! - amounts.get(a)!).map((c): [Category, string] => [c, t.categories[c]]),
  ];
  const chips = options.map(([value, label]) => h("button", { type: "button", "aria-pressed": String(value === filter.category), onclick: () => {
    filter.category = value;
    chips.forEach((c, i) => c.setAttribute("aria-pressed", String(options[i]![0] === value)));
    update();
  } }, label));
  const strip = h("div", { class: "chips", role: "group", "aria-label": t.filter }, ...chips);
  // Arriving from a category: bring its chip into view once it is on the page.
  requestAnimationFrame(() => {
    const chosen = chips[options.findIndex(([v]) => v === filter.category)];
    if (chosen) strip.scrollLeft = chosen.offsetLeft - strip.offsetLeft - 20;
  });
  update();
  return [
    h("div", { class: "filters" }, h("div", { class: "search" }, icon(uiIcon.search), search), strip, count),
    results,
  ];
}

function entryNote(e: Entry): string {
  if (e.assumed) return t.assumedCard;
  if (e.kind === "income") return t.income;
  if (e.kind === "refund") return t.refund;
  if (e.kind in t.notCounted) return t.notCounted[e.kind as keyof typeof t.notCounted];
  const part = e.source === "card" ? e.note.match(/^(\d{2}) DE (\d{2}) /i) : null;
  return part ? t.instalmentNote(Number(part[1]), Number(part[2]), t.categories[e.category]) : t.categories[e.category];
}

function entryRow(e: Entry, actions: Actions): Node {
  const isPayment = e.kind === "payment";
  const image = e.counts === "in" || e.kind === "borrowed" ? flowIcon.income : e.kind === "own" ? flowIcon.moved
    : isPayment || e.kind === "card" ? uiIcon.card : null;
  const content = [
    image ? plainBadge(image) : categoryBadge(e.category),
    h("span", { class: "grow" },
      h("span", { class: "name" }, isPayment ? t.notCounted.payment : e.kind === "deferred" ? t.categories.deferred : pretty(e.name)),
      !isPayment && h("span", { class: "muted block" }, entryNote(e)),
      e.source === "debit" && e.name.toUpperCase() !== e.note && h("span", { class: "muted block" }, e.note),
      e.foreign ? h("span", { class: "muted block" }, `${e.foreign.currency} ${(e.foreign.amount / 100).toFixed(2)}`) : null),
    h("span", { class: `amount${e.counts === "none" ? " muted" : ""}` }, e.counts === "in" ? `+${money(-e.amount)}` : money(e.source === "debit" && e.counts === "none" ? Math.abs(e.amount) : e.amount)),
  ];
  const editable = e.source === "debit" || ["spend", "instalment", "refund"].includes(e.kind);
  return h("li", {}, editable
    ? h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editEntry(e) }, ...content)
    : h("div", { class: "move" }, ...content));
}

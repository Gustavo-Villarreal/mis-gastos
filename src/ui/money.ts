import type { Category } from "../core/categories";
import { occurrences, paymentsLeft, perMonth, type Commitment } from "../core/commitments";
import { fromDay, monthFrom, monthIndex, toDay } from "../core/dates";
import { expected } from "../core/income";
import type { Data, Entry } from "../core/ledger";
import { averages, balanceNow, bestMonth, changes, completeMonths, health, predict, TREND_FROM, AVERAGE_FROM, type MonthTotals } from "../core/trends";
import { flowChart, miniBars } from "./charts";
import { bigMoney, day, dayNumber, fullDate, h, money, month, monthTick, pretty, rounded } from "./dom";
import { t } from "./es";
import { topTip, type AdviceActions } from "./advice";
import { yearsSection } from "./year";
import { categoryBadge, flowIcon, icon, plainBadge, uiIcon } from "./icons";
import { groupList, mismatchNotice, section, type Child } from "./views";

export interface Ctx { data: Data; entries: Entry[]; months: MonthTotals[]; month: string; today: string }

export interface MoneyActions extends AdviceActions {
  openCategory(category: Category): void;
  confirmLink(entry: Entry, yes: boolean): void;
  editCommitment(kind: Commitment["kind"], existing?: Commitment): void;
  openFixed(): void;
  toggleYear(): void;
  editEntry(entry: Entry): void;
}

const button = (label: string, onclick: () => void, cls = "") => h("button", { type: "button", class: cls, onclick }, label);
const monthName = (iso: string) => month(iso).replace(/ de \d{4}$/, "");

// --------------------------------------------------------------------- home

export function homeView(c: Ctx, actions: MoneyActions): Child[] {
  const m = c.months.find((x) => x.month === c.month);
  if (!m) return [];
  const before = c.months.find((x) => x.month === monthFrom(monthIndex(m.month) - 1));
  const comparable = before && !before.gaps.length && !m.gaps.length;
  const diff = comparable ? m.spent - before.spent : 0;
  const kept = m.income - m.spent;
  return [
    h("section", { class: "hero" },
      h("h2", { class: "lead" }, t.home.spent(monthName(m.month))),
      bigMoney(m.spent),
      diff !== 0 && h("p", { class: "muted" }, diff > 0 ? t.home.more(money(diff)) : t.home.less(money(-diff))),
      c.data.debits.length > 0 && m.income > 0 && h("div", { class: "kept" },
        // With days missing, the difference would mean nothing.
        !m.gaps.length && keptBar(m.income, m.spent),
        h("dl", { class: "ends" },
          h("div", {}, h("dt", {}, t.home.income), h("dd", {}, money(m.income))),
          !m.gaps.length && h("div", {}, h("dt", {}, kept >= 0 ? t.home.kept : t.home.short), h("dd", {}, money(Math.abs(kept)))))),
      m.unconfirmed > 0 && h("p", { class: "muted" }, t.home.waiting(money(m.unconfirmed)))),
    ...c.data.debits.filter((d) => d.periodStart.slice(0, 7) <= m.month && d.periodEnd.slice(0, 7) >= m.month).map(mismatchNotice),
    m.gaps.length > 0 && h("div", { class: "partial-note" }, h("strong", {}, t.home.partial),
      h("ul", {}, ...m.gaps.map((g) => h("li", {}, t.home.gap(g.account, day(g.from), day(g.to)))))),
    confirmSection(c, actions),
    section(t.whereTo, ...groupList(m, m.spent, actions.openCategory),
      m.cardPayments > 0 && h("p", { class: "muted" }, t.home.cardPaid(money(m.cardPayments))),
      !c.data.debits.length && h("p", { class: "muted" }, t.home.noDebit),
      !c.data.statements.length && h("p", { class: "muted" }, t.home.noCard)),
    topTip(c, actions),
    upcomingSection(c, actions),
    sourcesSection(m, actions),
  ];
}

/** What came in as one bar: the part already spent, then what is left or was overspent. */
export function keptBar(income: number, spent: number): Node {
  const out = Math.max(0, spent);
  return h("div", { class: "kept-bar", "aria-hidden": true },
    h("i", { "--g": Math.max(1, Math.min(income, out)) }),
    income !== out && h("i", { class: out > income ? "over" : "", "--g": Math.abs(income - out) }));
}

/** Every sender of the month, so the income figure can be checked and corrected. */
function sourcesSection(m: MonthTotals, actions: MoneyActions): Child {
  const senders = new Map<string, Entry[]>();
  for (const e of m.entries) {
    if (e.source !== "debit" || e.amount >= 0) continue;
    const key = `${e.kind}|${e.key ?? e.id}`;
    senders.set(key, [...(senders.get(key) ?? []), e]);
  }
  if (!senders.size) return null;
  const total = (list: Entry[]) => -list.reduce((a, e) => a + e.amount, 0);
  const state = (e: Entry) => e.kind === "income" ? t.home.counted : e.kind === "deposit" ? t.home.unconfirmed
    : t.home.notCounted[e.kind as keyof typeof t.home.notCounted] ?? "";
  const rows = [...senders.values()].sort((a, b) => total(b) - total(a));
  return section(t.home.sources, h("p", { class: "muted" }, t.home.sourcesNote),
    h("ul", { class: "list flush" }, ...rows.map((list) => {
      const e = list[0]!;
      return h("li", {}, h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editEntry(e) },
        plainBadge(e.kind === "own" ? flowIcon.moved : flowIcon.income),
        h("span", { class: "grow" }, h("span", { class: "name" }, pretty(e.name)),
          h("span", { class: "muted block" }, `${list.map((x) => day(x.date)).join(", ")}. ${state(e)}`)),
        h("span", { class: `amount${e.kind === "income" ? "" : " muted"}` }, money(total(list)))));
    })));
}

function confirmSection(c: Ctx, actions: MoneyActions): Child {
  const names = new Map([...c.data.commitments, ...c.data.incomes].map((x) => [x.id, x.name]));
  const open = c.entries.filter((e) => e.suggested).reverse();
  // One question for each fixed expense: the answer is remembered for the rest.
  const list = open.filter((e, i) => open.findIndex((x) => x.suggested === e.suggested) === i);
  const e = list[0];
  if (!e) return null;
  // One at a time: answering brings up the next.
  return h("section", { class: "panel" }, h("h2", {}, (e.amount < 0 ? t.home.isItIn : t.home.isIt)(names.get(e.suggested!) ?? "")),
    h("p", { class: "row" }, h("span", {}, h("span", { class: "name" }, pretty(e.name)), h("span", { class: "muted block" }, day(e.date))), h("span", { class: "amount" }, money(Math.abs(e.amount)))),
    h("div", { class: "answers" }, button(t.home.no, () => actions.confirmLink(e, false)), button(t.home.yes, () => actions.confirmLink(e, true), "primary")),
    list.length > 1 && h("p", { class: "muted" }, t.home.moreToConfirm(list.length - 1)));
}

function upcomingSection(c: Ctx, actions: MoneyActions): Child {
  const until = fromDay(toDay(c.today) + 30);
  const newest = new Map<string, Data["statements"][number]>();
  for (const s of c.data.statements) if (s.periodEnd > (newest.get(s.card)?.periodEnd ?? "")) newest.set(s.card, s);
  const items = [
    ...c.data.commitments.flatMap((x) => occurrences(x, c.today, until).map((date) => ({ date, name: x.name, note: t.fixed.viaName[x.via], amount: x.amount, about: x.approximate }))),
    ...[...newest.values()].filter((s) => s.dueDate !== null && s.dueDate >= c.today && s.dueDate <= until && s.summary.payToAvoidInterest > 0)
      .map((s) => ({ date: s.dueDate!, name: t.home.cardDue(s.card), note: t.home.cardDueNote, amount: s.summary.payToAvoidInterest, about: false })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const now = balanceNow(c.data);
  const coming = expected(c.data.incomes, c.data.rate, c.today, until);
  return h("section", {},
    h("div", { class: "title" }, h("h2", {}, t.home.upcoming), items.length > 0 && h("span", { class: "amount" }, money(items.reduce((a, i) => a + i.amount, 0)))),
    items.length
      ? h("ul", { class: "list flush" }, ...items.map((i) => h("li", { class: "move" },
          h("span", { class: "badge date" }, h("b", {}, dayNumber(i.date)), monthTick(i.date)),
          h("span", { class: "grow" }, h("span", { class: "name" }, i.name), h("span", { class: "muted block" }, i.note)),
          h("span", { class: "amount" }, i.about ? t.next.about(rounded(i.amount)) : money(i.amount)))))
      : h("p", { class: "muted" }, t.home.upcomingNone),
    coming > 0 && h("p", { class: "row" }, h("span", {}, t.home.toReceive), h("span", { class: "amount" }, `+${rounded(coming)}`)),
    now && h("div", { class: "panel" }, h("p", { class: "row" }, h("span", {}, t.home.balance(fullDate(now.date))), h("span", { class: "amount" }, money(now.balance))),
      now.setAside > 0 && h("p", { class: "muted" }, t.home.setAside(money(now.setAside)))),
    !c.data.commitments.length && button(t.home.addFixed, actions.openFixed, "tonal"));
}

// ------------------------------------------------------------------- trends

export function trendsView(c: Ctx, actions: MoneyActions): Child[] {
  const have = completeMonths(c.months).length;
  const need = (n: number) => h("div", { class: "partial-note" }, h("strong", {}, t.trends.need(have, n)), h("p", {}, t.trends.needHow));
  return [
    averagesHero(c),
    yearsSection(c, actions.toggleYear),
    section(t.trends.title, h("p", { class: "muted" }, t.trends.hint), flowChart(c.months, bestMonth(c.months))),
    have < AVERAGE_FROM && section(t.trends.averages, need(AVERAGE_FROM)),
    have >= AVERAGE_FROM && have < TREND_FROM && section(t.trends.predict(monthName(nextMonth(c))), need(TREND_FROM)),
    predictionSection(c),
    changesSection(c),
    healthSection(c),
  ];
}

const nextMonth = (c: Ctx) => monthFrom(monthIndex(c.today) + 1);

function averagesHero(c: Ctx): Child {
  const a = averages(c.months);
  if (!a) return null;
  const kept = a.income - a.spent;
  const known = a.income > 0;
  return h("section", { class: "hero" },
    h("h2", { class: "lead" }, !known ? t.trends.avgSpent : kept >= 0 ? t.trends.avgKept : t.trends.avgShort),
    h("p", { class: "total" }, rounded(known ? Math.abs(kept) : a.spent)),
    h("p", { class: "muted" }, t.trends.averagesNote(a.months)),
    known && h("div", { class: "kept" }, keptBar(a.income, a.spent),
      h("dl", { class: "ends" },
        h("div", {}, h("dt", {}, t.trends.in), h("dd", {}, rounded(a.income))),
        h("div", {}, h("dt", {}, t.trends.out), h("dd", {}, rounded(a.spent))))));
}

function healthSection(c: Ctx): Child {
  const f = health(c.data, c.months, c.today);
  if (!f || (f.kept === null && !f.runway)) return null;
  const percent = (v: number) => `${Math.round(Math.abs(v) * 100)}%`;
  const fact = (label: string, value: string, note: string, ratio?: number) => h("div", { class: "fact" },
    h("dt", { class: "row" }, label, h("span", { class: "value" }, value)),
    h("dd", {}, ratio !== undefined && h("span", { class: "meter", "aria-hidden": true, "--p": `${Math.min(100, Math.abs(ratio) * 100)}%` }), h("span", { class: "muted" }, note)));
  const n = f.runway && (f.runway.months >= 10 ? String(Math.round(f.runway.months)) : String(Number(f.runway.months.toFixed(1))));
  return section(t.health.title, h("p", { class: "muted" }, t.health.note), h("dl", { class: "facts" },
    f.kept !== null && (f.kept >= 0 ? fact(t.health.kept, percent(f.kept), t.health.keptNote, f.kept) : fact(t.health.short, percent(f.kept), t.health.shortNote, f.kept)),
    f.debt !== null && fact(t.health.debt, percent(f.debt), t.health.debtNote, f.debt),
    f.fixed !== null && fact(t.health.fixed, percent(f.fixed), t.health.fixedNote, f.fixed),
    f.runway && fact(t.health.runway, t.health.months(n!), t.health.runwayNote(rounded(f.runway.balance), fullDate(f.runway.date)))));
}

function predictionSection(c: Ctx): Child {
  const p = predict(c.data, c.months, nextMonth(c));
  if (!p) return null;
  const known = p.instalments + p.fixed - p.payback;
  const part = (kind: string, label: string, note: string, amount: string) => h("li", {},
    h("span", { class: `swatch ${kind}` }), h("span", {}, label, h("span", { class: "muted block" }, note)), h("span", { class: "amount" }, amount));
  return section(t.trends.predict(monthName(p.month)), h("div", { class: "panel forecast" },
    h("p", { class: "figure" }, t.trends.range(rounded(Math.max(0, known + p.usual.low)), rounded(known + p.usual.high))),
    h("div", { class: "split", "aria-hidden": true },
      p.instalments > 0 && h("span", { class: "f-known", "--g": p.instalments }),
      p.fixed > 0 && h("span", { class: "f-recurring", "--g": p.fixed }),
      p.usual.middle > 0 && h("span", { class: "f-usual", "--g": p.usual.middle })),
    h("ul", { class: "parts" },
      part("f-known", t.trends.instalments, t.trends.known, money(p.instalments)),
      part("f-recurring", t.trends.fixed, t.trends.known, money(p.fixed)),
      part("f-usual", t.trends.everyday, t.trends.everydayNote, rounded(p.usual.middle)),
      p.payback > 0 && h("li", {}, h("span", { class: "swatch" }), h("span", {}, t.trends.payback, h("span", { class: "muted block" }, t.trends.paybackNote)), h("span", { class: "amount" }, `-${money(p.payback)}`))),
    p.income > 0 && h("p", {}, t.trends.incomeUsual(rounded(p.income))),
    h("p", { class: "muted" }, t.trends.predictNote(p.months)),
    p.oneOffs.length > 0 && h("p", { class: "muted" }, t.trends.oneOffs(p.oneOffs.slice(0, 5).map((e) => `${pretty(e.name)} (${rounded(e.amount)})`).join(", "))),
    p.unseen.length > 0 && h("p", { class: "muted" }, t.trends.unseen(p.unseen.map((x) => x.name).join(", ")))));
}

function changesSection(c: Ctx): Child {
  const found = changes(c.months);
  if (!found) return null;
  return section(t.trends.changes(monthName(found.month)), h("p", { class: "muted" }, found.list.length ? t.trends.changesNote : t.trends.changesNone),
    h("ul", { class: "list" }, ...found.list.slice(0, 6).map((x) => {
      const diff = x.latest - x.usual;
      return h("li", { class: "change" }, categoryBadge(x.category),
        h("span", { class: "grow" }, h("span", { class: "name" }, t.categories[x.category]), h("span", { class: "muted block" }, t.trends.usual(rounded(x.usual)))),
        miniBars(x.history),
        h("span", { class: "amount" }, diff > 0 ? t.trends.up(rounded(diff)) : t.trends.down(rounded(-diff))));
    })));
}

// ----------------------------------------------------------- fixed expenses

export function fixedView(c: Ctx, actions: MoneyActions): Child[] {
  const active = c.data.commitments.filter((x) => x.end === null || x.end >= c.today);
  const owed = active.filter((x) => x.kind === "loan").reduce((a, x) => a + x.amount * (paymentsLeft(x, c.today) ?? 0), 0);
  const lastSeen = new Map<string, string>();
  for (const e of c.entries) if (e.commitment) lastSeen.set(e.commitment, e.date);
  const row = (x: Commitment) => {
    const next = occurrences(x, c.today, fromDay(toDay(c.today) + 400))[0];
    const left = x.kind === "loan" ? paymentsLeft(x, c.today) : null;
    const seen = lastSeen.get(x.id);
    return h("li", {}, h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editCommitment(x.kind, x) },
      categoryBadge(x.category),
      h("span", { class: "grow" }, h("span", { class: "name" }, x.name),
        h("span", { class: "muted block" }, `${t.fixed.everyName[x.every]}, ${next ? t.fixed.nextOn(day(next)) : t.fixed.ended}`),
        left !== null && left > 0 && h("span", { class: "muted block" }, t.fixed.leftNote(left, money(left * x.amount))),
        seen !== undefined && h("span", { class: "muted block" }, t.fixed.seen(day(seen)))),
      h("span", { class: "amount" }, x.approximate ? t.next.about(rounded(x.amount)) : money(x.amount))));
  };
  const adder = (label: string, kind: Commitment["kind"]) =>
    h("button", { type: "button", class: "tonal", onclick: () => actions.editCommitment(kind) }, icon(uiIcon.add), label);
  const list = (kind: Commitment["kind"], none: string) => {
    const mine = c.data.commitments.filter((x) => x.kind === kind).sort((a, b) => perMonth(b) - perMonth(a));
    return mine.length ? h("ul", { class: "list flush" }, ...mine.map(row)) : h("p", { class: "muted" }, none);
  };
  return [
    active.length > 0 && h("section", { class: "hero" },
      h("h2", { class: "lead" }, t.fixed.monthly),
      bigMoney(active.reduce((a, x) => a + perMonth(x), 0)),
      owed > 0 && h("p", { class: "muted" }, t.fixed.owed(money(owed)))),
    section(t.fixed.expenses, list("expense", t.fixed.expensesNone), adder(t.fixed.addExpense, "expense")),
    section(t.fixed.loans, list("loan", t.fixed.loansNone), adder(t.fixed.addLoan, "loan")),
    h("p", { class: "muted" }, t.fixed.cardNote),
  ];
}

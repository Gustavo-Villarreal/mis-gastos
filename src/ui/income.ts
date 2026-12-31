import { occurrences, paymentsLeft, perMonth } from "../core/commitments";
import { fromDay, monthFrom, monthIndex, toDay } from "../core/dates";
import { isActive, lastDeposit, monthlyIncome, received, type Income, type IncomeKind } from "../core/income";
import { instalmentsIn } from "../core/trends";
import { bigMoney, day, fullDate, h, money, pesosPerDollar, rounded, usd } from "./dom";
import { t } from "./es";
import { categoryBadge, flowIcon, icon, plainBadge, uiIcon } from "./icons";
import { keptBar, type Ctx } from "./money";
import { section, type Child } from "./views";

export interface IncomeActions {
  editIncome(kind: IncomeKind, existing?: Income): void;
  updateRate(): void;
  typeRate(): void;
}

export function incomeView(c: Ctx, actions: IncomeActions): Child[] {
  const { incomes, rate, commitments } = c.data;
  const s = t.incomes;
  const active = incomes.filter((i) => isActive(i, c.today));
  const m = monthlyIncome(incomes, rate, c.today);
  const total = m.earned + m.payback;
  const fixed = commitments.filter((x) => x.end === null || x.end >= c.today).reduce((a, x) => a + perMonth(x), 0) +
    instalmentsIn(c.data, monthFrom(monthIndex(c.today) + 1));
  const left = total - fixed;
  const seen = new Map<string, string>();
  for (const e of c.entries) if (e.commitment) seen.set(e.commitment, e.date);
  const dollars = active.some((i) => i.currency === "USD");

  const row = (i: Income) => {
    const r = received(i, rate);
    const next = occurrences(i, c.today, fromDay(toDay(c.today) + 400))[0];
    const remaining = i.end === null ? null : paymentsLeft(i, c.today);
    const real = lastDeposit(i, rate, c.entries);
    const amount = r.mxn === null ? usd(r.arrives) : i.currency === "USD" ? t.next.about(money(r.mxn)) : money(r.mxn);
    const note = (text: string) => h("span", { class: "muted block" }, text);
    return h("li", {}, h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editIncome(i.kind, i) },
      i.category ? categoryBadge(i.category) : plainBadge(flowIcon.income),
      h("span", { class: "grow" },
        h("span", { class: "row" }, h("span", { class: "name" }, i.name), h("span", { class: "amount" }, amount)),
        note(`${t.fixed.everyName[i.every]}, ${next ? t.fixed.nextOn(day(next)) : t.fixed.ended}`),
        i.currency === "USD" && note(s.fromDollars(usd(i.amount), usd(r.fixed + r.percent))),
        remaining !== null && remaining > 0 && note(s.depositsLeft(remaining, money((r.mxn ?? 0) * remaining))),
        real ? note(s.real(day(real.date), money(real.amount), pesosPerDollar(real.perDollar))) : seen.has(i.id) && note(s.seen(day(seen.get(i.id)!))))));
  };
  const adder = (label: string, kind: IncomeKind) =>
    h("button", { type: "button", class: "tonal", onclick: () => actions.editIncome(kind) }, icon(uiIcon.add), label);
  const list = (kinds: IncomeKind[], none: string) => {
    const mine = incomes.filter((i) => kinds.includes(i.kind));
    return mine.length ? h("ul", { class: "list flush" }, ...mine.map(row)) : h("p", { class: "muted" }, none);
  };

  return [
    total > 0 && h("section", { class: "hero" },
      h("h2", { class: "lead" }, s.monthly),
      dollars ? h("p", { class: "total" }, rounded(total)) : bigMoney(total),
      m.payback > 0 && h("p", { class: "muted" }, s.includesPayback(money(m.payback))),
      fixed > 0 && h("div", { class: "kept" }, keptBar(total, fixed),
        h("dl", { class: "ends" },
          h("div", {}, h("dt", {}, s.committed), h("dd", {}, rounded(fixed))),
          h("div", {}, h("dt", {}, left >= 0 ? s.free : s.missing), h("dd", {}, rounded(Math.abs(left))))))),
    m.needsRate && h("div", { class: "partial-note" }, h("strong", {}, s.needsRate), h("p", {}, s.needsRateHow)),
    section(s.earned, list(["salary", "other"], s.earnedNone),
      h("div", { class: "adders" }, adder(s.addSalary, "salary"), adder(s.addOther, "other"))),
    section(s.paybacks, h("p", { class: "muted" }, s.paybacksNote), list(["payback"], s.paybacksNone), adder(s.addPayback, "payback")),
    section(s.rate, h("div", { class: "panel" },
      rate
        ? h("div", {}, h("p", { class: "figure" }, s.oneDollar(pesosPerDollar(rate.value))),
            h("p", { class: "muted" }, rate.source === "auto" ? s.rateAuto(fullDate(rate.date)) : s.rateManual(fullDate(rate.date))))
        : h("p", {}, s.noRate),
      h("div", { class: "answers" },
        h("button", { type: "button", onclick: actions.typeRate }, s.typeRate),
        h("button", { type: "button", class: "primary", onclick: actions.updateRate }, s.updateRate)),
      h("p", { class: "muted" }, s.ratePrivacy))),
  ];
}

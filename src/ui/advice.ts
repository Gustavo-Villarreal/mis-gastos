import { budgetLines, highlights, incomeSplit, possible, recent, room, starterLimits, tips, type Tip } from "../core/advice";
import type { Category } from "../core/categories";
import { completeMonths } from "../core/trends";
import { h, money, month, pretty, rounded, weekdayName } from "./dom";
import { t } from "./es";
import { categoryBadge, icon, plainBadge, tipIcon, uiIcon } from "./icons";
import { keptBar, type Ctx } from "./money";
import { section, type Child } from "./views";

export interface AdviceActions {
  editBudget(category: Category | null, suggested?: number): void;
  useSuggested(): void;
  hideTip(id: string): void;
  showHidden(): void;
  openTips(): void;
  openPlans(): void;
  openCategoryIn(category: Category, month: string): void;
}

const name = (iso: string) => month(iso).replace(/ de \d{4}$/, "");
const lower = (c: Category) => t.categories[c].toLowerCase();
const percent = (v: number) => `${Math.round(v * 100)}%`;

interface Told { badge: Node; title: string; why: string; step: string; button?: [string, () => void] }

function tell(tip: Tip, c: Ctx, actions: AdviceActions): Told {
  const s = t.advice.tips;
  const last = recent(c.months).at(-1)!.month;
  const limit = (category: Category, value: number): [string, () => void] => [t.advice.setLimit(rounded(value)), () => actions.editBudget(category, value)];
  const see = (category: Category): [string, () => void] => [t.advice.seeMoves, () => actions.openCategoryIn(category, last)];
  switch (tip.kind) {
    case "short": return {
      badge: plainBadge(tipIcon.warn), title: s.short.title, why: s.short.why(rounded(tip.missing)),
      step: tip.start ? s.short.step(lower(tip.start.category), rounded(room(tip.start))) : s.short.stepNone,
      button: tip.start ? limit(tip.start.category, tip.start.limit) : undefined,
    };
    case "fees": return {
      badge: categoryBadge("fees"), title: s.fees.title(money(tip.amount)), why: s.fees.why(tip.months),
      step: [tip.card && s.fees.card, tip.loan && s.fees.loan].filter(Boolean).join(" "), button: see("fees"),
    };
    case "over": return {
      badge: categoryBadge(tip.category), title: s.over.title(t.categories[tip.category]), why: s.over.why(name(last), money(tip.spent), money(tip.limit)),
      step: s.over.step, button: see(tip.category),
    };
    case "up": return {
      badge: categoryBadge(tip.category), title: s.up.title(rounded(tip.more), lower(tip.category)),
      why: s.up.why(name(last), rounded(tip.usual), tip.shop ? pretty(tip.shop) : null), step: s.up.step,
      button: c.data.budgets[tip.category] ? see(tip.category) : limit(tip.category, tip.usual),
    };
    case "debt": return { badge: categoryBadge("loans"), title: s.debt.title(percent(tip.share)), why: s.debt.why, step: s.debt.step, button: [t.advice.seePlans, actions.openPlans] };
    case "room": return {
      badge: categoryBadge(tip.suggestion.category), title: s.room.title(rounded(room(tip.suggestion)), lower(tip.suggestion.category)),
      why: s.room.why(rounded(tip.suggestion.average), rounded(tip.suggestion.calm)), step: s.room.step(rounded(room(tip.suggestion) * 12)),
      button: limit(tip.suggestion.category, tip.suggestion.limit),
    };
    case "small": return { badge: plainBadge(tipIcon.small), title: s.small.title(rounded(tip.amount)), why: s.small.why(tip.count, pretty(tip.shop)), step: s.small.step };
    case "subscriptions": return {
      badge: categoryBadge("subscriptions"), title: s.subscriptions.title(tip.names.length, rounded(tip.amount * 12)),
      why: s.subscriptions.why(tip.names.slice(0, 6).map(pretty).join(", "), money(tip.amount)), step: s.subscriptions.step, button: see("subscriptions"),
    };
    case "buffer": return {
      badge: plainBadge(tipIcon.buffer), title: s.buffer.title(String(Number(tip.months.toFixed(1)))), why: s.buffer.why,
      step: s.buffer.step(rounded(tip.aside)),
    };
    case "ending": return {
      badge: categoryBadge("deferred"), title: s.ending.title(money(tip.amount)), why: s.ending.why(tip.count, name(tip.month)),
      step: s.ending.step, button: [t.advice.seePlans, actions.openPlans],
    };
  }
}

const visible = (c: Ctx) => tips(c.data, c.months, c.today).filter((x) => !c.data.hidden.includes(x.id));

function tipBody(told: Told, extra: Child = null): Node[] {
  return [
    h("div", { class: "tip-head" }, told.badge, h("h3", {}, told.title)),
    h("p", { class: "muted" }, told.why),
    h("p", {}, told.step),
    h("div", { class: "tip-foot" }, told.button !== undefined && h("button", { type: "button", class: "tonal", onclick: told.button[1] }, told.button[0]), extra),
  ];
}

/** The most important step, for the first screen. */
export function topTip(c: Ctx, actions: AdviceActions): Child {
  const list = visible(c);
  const first = list[0];
  if (!first) return null;
  return section(t.advice.first, h("div", { class: "tip" },
    ...tipBody(tell(first, c, actions), h("button", { type: "button", class: "quiet", onclick: actions.openTips }, t.advice.all))));
}

const needMonths = (c: Ctx, n: number) => h("div", { class: "partial-note" },
  h("strong", {}, t.trends.need(completeMonths(c.months).length, n)), h("p", {}, t.trends.needHow));

export function adviceView(c: Ctx, actions: AdviceActions): Child[] {
  const s = t.advice;
  if (recent(c.months).length < 2) return [section(s.steps, needMonths(c, 2))];
  const list = visible(c);
  const could = possible(c.months);
  const hiddenNow = tips(c.data, c.months, c.today).length - list.length;
  return [
    could > 0 && h("section", { class: "hero" }, h("h2", { class: "lead" }, s.could), h("p", { class: "total" }, rounded(could)), h("p", { class: "muted" }, s.couldNote)),
    section(s.steps,
      list.length ? h("ol", { class: "tips" }, ...list.map((tip) => h("li", { class: "tip" },
        ...tipBody(tell(tip, c, actions), h("button", { type: "button", class: "quiet", onclick: () => actions.hideTip(tip.id) }, s.hide)))))
        : h("p", {}, s.none),
      hiddenNow > 0 && h("button", { type: "button", class: "quiet flush-left", onclick: actions.showHidden }, s.showHidden(hiddenNow))),
    highlightSection(c),
    h("p", { class: "muted" }, s.note),
  ];
}

function highlightSection(c: Ctx): Child {
  const x = highlights(c.months);
  if (!x) return null;
  const s = t.advice.highlights;
  const tile = (label: string, value: string, note: string) => h("div", { class: "stat" },
    h("dt", {}, label), h("dd", {}, h("span", { class: "value" }, value), h("span", { class: "muted block" }, note)));
  const upper = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
  return section(s.title, h("dl", { class: "stats" },
    x.kept !== null && tile(s.kept, rounded(x.kept), s.keptNote(x.months)),
    x.down && tile(s.down, t.categories[x.down.category], s.downNote(rounded(x.down.less))),
    x.shop && tile(s.shop, pretty(x.shop.name), s.shopNote(rounded(x.shop.amount), x.shop.count, x.months)),
    x.cheapest && tile(s.cheapest, upper(name(x.cheapest.month)), s.cheapestNote(rounded(x.cheapest.spent))),
    tile(s.quiet, s.quietDays(x.quietDays.days), s.quietNote(x.quietDays.of, name(x.quietDays.month))),
    x.weekday && tile(s.weekday, weekdayName(x.weekday.weekday), s.weekdayNote(percent(x.weekday.share)))));
}

export function budgetView(c: Ctx, actions: AdviceActions): Child[] {
  const s = t.budget;
  const b = budgetLines(c.data, c.months);
  const suggested = starterLimits(c.months);
  if (!b) return [section(s.limits, needMonths(c, 1))];
  const limit = b.lines.reduce((a, l) => a + l.limit, 0);
  const spent = b.lines.reduce((a, l) => a + l.spent, 0);
  const add = h("button", { type: "button", class: "tonal", onclick: () => actions.editBudget(null) }, icon(uiIcon.add), s.add);
  const split = incomeSplit(c.months);

  const lines = b.lines.map((l) => {
    const over = l.spent > l.limit;
    return h("li", {}, h("button", { type: "button", class: "move", "aria-haspopup": "dialog", onclick: () => actions.editBudget(l.category) },
      categoryBadge(l.category),
      h("span", { class: "grow" },
        h("span", { class: "row" }, h("span", { class: "name" }, t.categories[l.category]), h("span", { class: "amount" }, money(l.spent))),
        h("span", { class: `track${over ? " soon" : ""}`, "aria-hidden": true, "--p": `${Math.min(100, (l.spent / l.limit) * 100)}%` }),
        h("span", { class: "row muted" }, h("span", {}, over ? s.over(money(l.spent - l.limit)) : l.spent === l.limit ? s.exact : s.under(money(l.limit - l.spent))), h("span", {}, s.of(money(l.limit)))),
        l.of > 1 && h("span", { class: "muted block" }, s.times(l.kept, l.of)))));
  });

  return [
    b.lines.length > 0 && h("section", { class: "hero" },
      h("h2", { class: "lead" }, (b.lines.some((l) => l.judged) ? s.used : s.wouldUse)(name(b.month))), h("p", { class: "total" }, rounded(spent)),
      h("div", { class: "kept" }, keptBar(limit, spent), h("dl", { class: "ends" },
        h("div", {}, h("dt", {}, s.limit), h("dd", {}, rounded(limit))),
        h("div", {}, h("dt", {}, spent > limit ? s.excess : s.spare), h("dd", {}, rounded(Math.abs(limit - spent))))))),
    b.lines.length > 0 && section(s.limits, h("p", { class: "muted" }, b.lines.some((l) => l.judged) ? s.limitsNote : s.limitsNew), h("ul", { class: "list flush" }, ...lines), add),
    !b.lines.length && section(s.suggested, h("p", { class: "muted" }, suggested.length ? s.suggestedNote : s.suggestedNone),
      suggested.length > 0 && h("ul", { class: "list flush" }, ...suggested.map((x) => h("li", { class: "move" }, categoryBadge(x.category),
        h("span", { class: "grow" }, h("span", { class: "name" }, t.categories[x.category]), h("span", { class: "muted block" }, s.average(rounded(x.average)))),
        h("span", { class: "amount" }, rounded(x.limit))))),
      suggested.length > 0 && h("button", { type: "button", class: "primary", onclick: actions.useSuggested }, s.useSuggested), add),
    split && section(s.split, h("p", { class: "muted" }, s.splitNote), h("dl", { class: "facts" },
      share(s.needs, split.needs, s.needsNote), share(s.wants, split.wants, s.wantsNote),
      split.unsorted >= 0.01 && share(s.unsorted, split.unsorted, s.unsortedNote),
      share(split.left >= 0 ? s.left : s.short, split.left, s.leftNote))),
  ];
}

const share = (label: string, value: number, note: string) => h("div", { class: "fact" },
  h("dt", { class: "row" }, label, h("span", { class: "value" }, percent(Math.abs(value)))),
  h("dd", {}, h("span", { class: "meter", "aria-hidden": true, "--p": `${Math.min(100, Math.abs(value) * 100)}%` }), h("span", { class: "muted" }, note)));

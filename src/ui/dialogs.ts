import { CHOOSABLE, type Category } from "../core/categories";
import { endAfter, EVERY, paymentsLeft, VIA, type Commitment, type Every, type Via } from "../core/commitments";
import { remaining, isDeferred, isLoan } from "../core/analyze";
import { CURRENCIES, received, type Currency, type Income, type IncomeKind, type Rate } from "../core/income";
import { guessCategory, merchantName } from "../core/categories";
import { FLEXIBLE, type Suggestion } from "../core/advice";
import type { Plan } from "../core/types";
import type { Budgets, Entry, Rule, RuleKind } from "../core/ledger";
import { MIN_PASSWORD } from "../core/vault";
import { h, money, pretty, rounded, usd } from "./dom";
import { t } from "./es";

/** Show a dialog and resolve with the result, or null if it was dismissed. */
export function ask<T>(build: (finish: (value: T) => void, cancel: () => void) => Node[]): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const dialog = h("dialog", {});
    dialog.append(...build((value) => { result = value; dialog.close(); }, () => dialog.close()));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

const buttons = (cancel: () => void, save: string, ...extra: Node[]) => h("div", { class: "buttons" }, ...extra,
  h("button", { type: "button", onclick: cancel }, t.cancel), h("button", { type: "submit", class: "primary" }, save));
const form = (submit: () => void, ...children: (Node | false)[]) =>
  h("form", { onsubmit: (e: Event) => { e.preventDefault(); submit(); } }, ...children);
const field = (id: string, label: string, input: HTMLElement) => { input.id = id; return h("label", { class: "field", for: id }, label, input); };
const choice = <T extends string>(options: readonly T[], names: Record<T, string>, selected: T) =>
  h("select", {}, ...options.map((o) => h("option", { value: o, selected: o === selected }, names[o])));
const check = (label: string, input: HTMLInputElement) => h("label", { class: "check" }, input, label);

export function askPassword(text: { title: string; label: string; wrong: string; open: string }, wrong: boolean): Promise<string | null> {
  return ask<string>((finish, cancel) => {
    const input = h("input", { type: "password", autocomplete: "off", required: true });
    return [form(() => finish(input.value), h("h2", {}, text.title), wrong && h("p", { role: "alert" }, text.wrong),
      field("password", text.label, input), buttons(cancel, text.open))];
  });
}

export function askNewPassword(): Promise<string | null> {
  const s = t.settings;
  return ask<string>((finish, cancel) => {
    const first = h("input", { type: "password", autocomplete: "new-password", required: true, minlength: MIN_PASSWORD });
    const again = h("input", { type: "password", autocomplete: "new-password", required: true });
    const alert = h("p", { role: "alert" });
    return [form(() => (first.value === again.value ? finish(first.value) : (alert.textContent = s.passwordDiffer)),
      h("h2", {}, s.passwordTitle), h("p", { class: "muted" }, s.backupNote),
      field("password", s.passwordNew, first), field("password-again", s.passwordAgain, again), alert, buttons(cancel, s.passwordSave))];
  });
}

export function askCategory(name: string, current: Category): Promise<Category | null> {
  return ask<Category>((finish, cancel) => {
    const select = choice(CHOOSABLE, t.categories, current);
    return [form(() => finish(select.value as Category), h("h2", {}, t.changeCategory), field("category", pretty(name), select),
      h("p", { class: "muted" }, t.appliesTo(pretty(name))), buttons(cancel, t.save))];
  });
}

/** A payback lowers spending; any other expected deposit is income. */
export function linkKind(id: string, incomes: Income[]): RuleKind {
  const income = incomes.find((i) => i.id === id);
  return !income ? "spend" : income.kind === "payback" ? "refund" : "income";
}

export interface EntryAnswer { rule: Rule; remember: boolean }

/** What a debit movement was: only the options that fit its direction are offered. */
export function askEntry(e: Entry, commitments: Commitment[], incomes: Income[]): Promise<EntryAnswer | null> {
  return ask<EntryAnswer>((finish, cancel) => {
    const kinds: RuleKind[] = e.amount > 0 ? ["spend", "card", "other-card", "own"] : ["income", "own", "refund", "borrowed", "deposit"];
    const now = e.commitment ? `is:${e.commitment}` : kinds.includes(e.kind as RuleKind) ? e.kind : kinds[0]!;
    const option = (value: string, label: string) => h("option", { value, selected: value === now }, label);
    const [first, ...others] = kinds.map((k) => option(k, t.edit.kinds[k]));
    const what = h("select", {}, first!, ...(e.amount > 0 ? commitments.map((c) => option(`is:${c.id}`, t.edit.linked(c.name)))
      : incomes.map((i) => option(`is:${i.id}`, t.edit.linkedIn(i.name)))), ...others);
    const category = choice(["uncategorised" as Category, ...CHOOSABLE], t.categories, CHOOSABLE.includes(e.category) ? e.category : "uncategorised");
    const categoryField = field("category", t.filter, category);
    const show = () => { categoryField.hidden = what.value !== "spend"; };
    what.addEventListener("change", show);
    show();
    const remember = h("input", { type: "checkbox", checked: true });
    const label = e.key?.startsWith("who:") ? t.edit.sameAccount : e.key?.startsWith("text:") ? t.edit.sameConcept : t.edit.sameShop;
    const answer = (): Rule => {
      const planned = what.value.startsWith("is:") ? what.value.slice(3) : null;
      if (planned) return { kind: linkKind(planned, incomes), commitment: planned };
      const chosen = category.value as Category;
      return what.value === "spend" && chosen !== "uncategorised" ? { kind: "spend", category: chosen } : { kind: what.value as RuleKind };
    };
    return [form(() => finish({ rule: answer(), remember: e.key !== null && remember.checked }),
      h("h2", {}, t.edit.title), h("p", { class: "row" }, h("span", { class: "name" }, pretty(e.name)), h("span", { class: "amount" }, money(Math.abs(e.amount)))),
      field("what", t.edit.what, what), categoryField, e.key !== null && check(label, remember), buttons(cancel, t.edit.save))];
  });
}

/** Resolves with the saved item, "remove", or null. */
export function askCommitment(kind: Commitment["kind"], old: Commitment | undefined, today: string): Promise<Commitment | "remove" | null> {
  const f = t.fixed;
  return ask<Commitment | "remove">((finish, cancel) => {
    const name = h("input", { required: true, maxlength: 40, value: old?.name ?? "", autocomplete: "off" });
    const amount = h("input", { type: "number", inputmode: "decimal", required: true, min: "0.01", max: "99999999", step: "0.01", value: old ? (old.amount / 100).toFixed(2) : "" });
    const approximate = h("input", { type: "checkbox", checked: old?.approximate ?? false });
    const category = choice(CHOOSABLE, t.categories, old && CHOOSABLE.includes(old.category) ? old.category : "housing");
    const every = choice(EVERY, f.everyName, old?.every ?? "month");
    const next = h("input", { type: "date", required: true, value: old?.next ?? today });
    const via = choice(VIA, f.viaName, old?.via ?? "debit");
    const end = h("input", { type: "date", value: old?.end ?? "" });
    const left = h("input", { type: "number", inputmode: "numeric", required: true, min: 1, max: 600, step: 1, value: old ? Math.max(1, paymentsLeft(old, old.next) ?? 1) : "" });
    const save = () => {
      const item: Commitment = {
        id: old?.id ?? crypto.randomUUID(), kind, name: name.value.trim(), amount: Math.round(Number(amount.value) * 100),
        approximate: approximate.checked, category: kind === "loan" ? "loans" : (category.value as Category),
        every: every.value as Every, next: next.value, end: end.value || null, via: via.value as Via,
      };
      if (!item.name) return name.focus();
      if (kind === "loan") item.end = endAfter(item, Number(left.value));
      finish(item);
    };
    const remove = h("button", { type: "button", class: "danger first", onclick: () => confirm(f.removeConfirm(old!.name)) && finish("remove") }, f.remove);
    return [form(save, h("h2", {}, kind === "loan" ? (old ? f.editLoan : f.addLoan) : old ? f.editExpense : f.addExpense),
      field("name", f.name, name), field("amount", f.amount, amount), check(f.approximate, approximate),
      kind === "expense" && field("category", f.category, category),
      h("div", { class: "two" }, field("every", f.every, every), field("next", f.next, next)),
      kind === "loan" ? field("left", f.left, left) : field("end", f.end, end),
      field("via", f.via, via), buttons(cancel, f.save, ...(old ? [remove] : [])))];
  });
}

export function askRate(rate: Rate | null, today: string): Promise<Rate | null> {
  const s = t.incomes;
  return ask<Rate>((finish, cancel) => {
    const value = h("input", { type: "number", inputmode: "decimal", required: true, min: 5, max: 100, step: "0.0001", value: rate?.value ?? "" });
    return [form(() => finish({ value: Number(value.value), date: today, source: "manual" }), h("h2", {}, s.rateTitle),
      field("rate", s.rateLabel, value),
      h("a", { href: "https://www.google.com/search?q=usd+mxn", target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" }, s.google),
      buttons(cancel, t.edit.save))];
  });
}

const cents = (input: HTMLInputElement) => Math.round(Number(input.value) * 100);

/** Works as a calculator: the result changes while the person types. */
export function askIncome(kind: IncomeKind, old: Income | undefined, today: string, rate: Rate | null, plans: Plan[]): Promise<Income | "remove" | null> {
  const s = t.incomes;
  return ask<Income | "remove">((finish, cancel) => {
    const number = (props: Record<string, unknown>) => h("input", { type: "number", inputmode: "decimal", step: "0.01", min: 0, ...props });
    const payback = kind === "payback";
    const name = h("input", { required: true, maxlength: 40, value: old?.name ?? (kind === "salary" ? s.titles.salary : ""), autocomplete: "off" });
    const currency = choice(CURRENCIES, s.currencies, old?.currency ?? (kind === "salary" ? "USD" : "MXN"));
    const amount = number({ required: true, min: "0.01", max: "99999999", value: old ? (old.amount / 100).toFixed(2) : "" });
    const feeFixed = number({ max: "99999", placeholder: "0.00", value: old?.feeFixed ? (old.feeFixed / 100).toFixed(2) : "" });
    const feePercent = number({ max: "99", placeholder: "0", value: old?.feePercent || "" });
    const every = choice(EVERY, t.fixed.everyName, old?.every ?? (kind === "salary" ? "fortnight" : "month"));
    const next = h("input", { type: "date", required: true, value: old?.next ?? today });
    const end = h("input", { type: "date", value: old?.end ?? "" });
    const left = h("input", { type: "number", inputmode: "numeric", required: true, min: 1, max: 600, step: 1, value: old ? Math.max(1, paymentsLeft(old, old.next) ?? 1) : "" });
    const category = choice(CHOOSABLE, t.categories, old?.category && CHOOSABLE.includes(old.category) ? old.category : "shopping");

    // Picking the purchase fills in what the card statement already knows.
    const open = plans.filter((p) => remaining(p) > 0 && !isLoan(p) && !isDeferred(p));
    const label = (p: Plan) => pretty(merchantName(p.description));
    const plan = h("select", {}, h("option", { value: "" }, s.planOther), ...open.map((p, i) => h("option", { value: String(i) }, `${label(p)}, ${t.perMonth(money(p.payment))}`)));
    plan.addEventListener("change", () => {
      const p = plan.value === "" ? undefined : open[Number(plan.value)];
      if (!p) return;
      name.value = label(p).slice(0, 40);
      amount.value = (p.payment / 100).toFixed(2);
      left.value = String(remaining(p));
      const guess = guessCategory(merchantName(p.description));
      if (CHOOSABLE.includes(guess)) category.value = guess;
      show();
    });

    const read = () => {
      const dollars = currency.value === "USD" && !payback;
      return { currency: (payback ? "MXN" : currency.value) as Currency, amount: cents(amount), feeFixed: dollars ? cents(feeFixed) : 0, feePercent: dollars ? Number(feePercent.value) : 0 };
    };
    const fees = h("div", { class: "stack" }, h("div", { class: "two" }, field("fee-fixed", s.feeFixed, feeFixed), field("fee-percent", s.feePercent, feePercent)), h("p", { class: "muted" }, s.feeHint));
    const result = h("div", { class: "panel", role: "status" });
    const show = () => {
      const now = read();
      const r = received(now, rate);
      fees.hidden = result.hidden = now.currency !== "USD";
      result.replaceChildren(h("strong", {}, r.mxn === null ? s.arrivesNoRate : s.arrivesPesos(money(r.mxn))), h("span", { class: "muted" }, s.arrives(usd(r.arrives))));
    };
    for (const input of [currency, amount, feeFixed, feePercent]) input.addEventListener("input", show);
    show();

    const save = () => {
      const item: Income = {
        ...read(), id: old?.id ?? crypto.randomUUID(), kind, name: name.value.trim(), category: payback ? (category.value as Category) : null,
        every: every.value as Every, next: next.value, end: end.value || null,
      };
      if (!item.name) return name.focus();
      if (payback) item.end = endAfter(item, Number(left.value));
      finish(item);
    };
    const remove = h("button", { type: "button", class: "danger first", onclick: () => confirm(s.removeConfirm(old!.name)) && finish("remove") }, t.fixed.remove);
    return [form(save, h("h2", {}, s.titles[kind]),
      payback && !old && open.length > 0 && field("plan", s.plan, plan),
      field("name", s.name, name),
      payback ? field("amount", s.amount, amount) : h("div", { class: "two" }, field("amount", s.amount, amount), field("currency", s.currency, currency)),
      fees, result,
      h("div", { class: "two" }, field("every", t.fixed.every, every), field("next", s.next, next)),
      payback ? field("left", s.left, left) : field("end", s.end, end),
      payback && field("category", s.category, category),
      buttons(cancel, t.fixed.save, ...(old ? [remove] : [])))];
  });
}

export interface BudgetAnswer { category: Category; limit: number | null }

/** Resolves with the new limit, or a null limit to remove it. */
export function askBudget(category: Category | null, current: Budgets, start: number | undefined, suggestions: Suggestion[]): Promise<BudgetAnswer | null> {
  const s = t.budget;
  return ask<BudgetAnswer>((finish, cancel) => {
    const free = FLEXIBLE.filter((c) => !current[c]);
    const select = choice(category ? [category] : free, t.categories, category ?? free[0]!);
    const old = category ? current[category]?.limit : undefined;
    const value = start ?? old;
    const amount = h("input", { type: "number", inputmode: "decimal", required: true, min: 1, max: 9999999, step: "0.01", value: value ? String(Math.round(value) / 100) : "" });
    const hint = h("p", { class: "muted" });
    const show = () => {
      const found = suggestions.find((x) => x.category === select.value);
      hint.textContent = found ? s.hint(rounded(found.average), rounded(found.limit)) : "";
    };
    select.addEventListener("change", show);
    show();
    const remove = h("button", { type: "button", class: "danger first", onclick: () => finish({ category: category!, limit: null }) }, t.fixed.remove);
    return [form(() => finish({ category: select.value as Category, limit: cents(amount) }),
      h("h2", {}, category ? `${s.title}: ${t.categories[category]}` : s.title),
      !category && field("category", s.category, select), field("amount", s.amount, amount), hint,
      buttons(cancel, t.fixed.save, ...(old !== undefined ? [remove] : [])))];
  });
}

import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/hanken-grotesk";
import "./ui/style.css";
import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { Category } from "./core/categories";
import { toCsv } from "./core/csv";
import { today } from "./core/dates";
import { isDebit, parseDebit } from "./core/debit";
import { buildLedger, type Data, type Entry } from "./core/ledger";
import { ParseError, parseStatement } from "./core/parse";
import { PasswordNeeded, readPdf } from "./core/pdf";
import { recent, starterLimits, suggestLimits } from "./core/advice";
import type { Income, IncomeKind } from "./core/income";
import { fetchRate } from "./core/rate";
import { bestMonth, latestStatements, monthlyTotals, type MonthTotals } from "./core/trends";
import type { DebitStatement, Row, Statement } from "./core/types";
import { lock, readLocked, unlock } from "./core/vault";
import * as store from "./store";
import { adviceView, budgetView } from "./ui/advice";
import { askBudget, askCategory, askCommitment, askEntry, askIncome, askNewPassword, askPassword, askRate, linkKind } from "./ui/dialogs";
import { day, download, fullDate, h, month as monthLabel, pesosPerDollar } from "./ui/dom";
import { t } from "./ui/es";
import { icon, plainBadge, tabIcon, uiIcon } from "./ui/icons";
import { incomeView } from "./ui/income";
import { fixedView, homeView, trendsView, type Ctx } from "./ui/money";
import { movementsView, plansView, summaryView, type Child, type MovementFilter } from "./ui/views";

GlobalWorkerOptions.workerSrc = workerUrl;

type Tab = keyof typeof t.tabs;
type CardTab = keyof typeof t.cardTabs;
const TABS: Tab[] = ["home", "trends", "fixed", "card", "movements"];

let data: Data = { statements: [], debits: [], overrides: {}, rules: {}, commitments: [], incomes: [], rate: null, budgets: {}, hidden: [], yearHidden: false };
let entries: Entry[] = [];
let months: MonthTotals[] = [];
let currentId = "";
let currentMonth = "";
let tab: Tab = "home";
let cardTab: CardTab = "summary";
let trendTab: keyof typeof t.trendTabs = "view";
let planTab: keyof typeof t.planTabs = "out";
let filter: MovementFilter = { category: "all", query: "" };

const app = document.getElementById("app")!;
const status = h("div", { class: "toast", role: "status" });
let statusTimer = 0;

function say(message: string, keep = false): void {
  clearTimeout(statusTimer);
  status.textContent = message;
  if (message && !keep) statusTimer = window.setTimeout(() => (status.textContent = ""), 6000);
}

const periodLabel = (s: { periodStart: string; periodEnd: string }) => `${day(s.periodStart)} a ${fullDate(s.periodEnd)}`;
const shortPeriod = (s: { periodStart: string; periodEnd: string }) => `${day(s.periodStart)} a ${day(s.periodEnd)} ${s.periodEnd.slice(0, 4)}`;
const button = (label: string, onclick: () => void, cls = "") => h("button", { type: "button", class: cls, onclick }, label);

async function reload(): Promise<void> {
  data = await store.loadAll();
  entries = buildLedger(data);
  months = monthlyTotals(data, entries);
  if (!data.statements.some((s) => s.id === currentId)) currentId = data.statements[0]?.id ?? "";
  if (!months.some((m) => m.month === currentMonth)) currentMonth = bestMonth(months);
  render();
}

/** Save something and redraw without losing the place on the page. */
async function change(work: () => Promise<void>, message = t.saved): Promise<void> {
  await work();
  const scroll = window.scrollY;
  await reload();
  window.scrollTo(0, scroll);
  say(message);
}

// ---------------------------------------------------------------- importing

function pickFiles(accept: string, multiple: boolean, onFiles: (f: File[]) => void): void {
  // Kept in the page while the picker is open: Android can discard a loose input.
  document.querySelector(".file-input")?.remove();
  const input = h("input", { type: "file", accept, multiple, class: "file-input", tabindex: -1, "aria-label": t.importPdf });
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])];
    input.remove();
    if (files.length) onFiles(files);
  });
  document.body.append(input);
  input.click();
}

type Imported = { debit: DebitStatement } | { card: Statement };

/** Read one PDF, asking for its password if needed. Null when the person gives up. */
async function readStatement(file: File, passwords: string[]): Promise<Imported | null> {
  const attempts: (string | undefined)[] = [undefined, ...passwords];
  let rows: Row[] | null = null;
  for (let wrong = false; !rows; ) {
    const password = attempts.shift();
    try {
      // The PDF engine takes ownership of the bytes, so read them again each time.
      rows = await readPdf(new Uint8Array(await file.arrayBuffer()), password);
      if (password !== undefined && !passwords.includes(password)) passwords.push(password);
    } catch (e) {
      if (!(e instanceof PasswordNeeded)) throw e;
      if (attempts.length) continue;
      const answer = await askPassword(t.password, wrong);
      if (answer === null) return null;
      wrong = true;
      attempts.push(answer);
    }
  }
  return isDebit(rows) ? { debit: parseDebit(rows) } : { card: parseStatement(rows) };
}

async function importPdfs(files: File[]): Promise<void> {
  const failed: string[] = [];
  const done: Imported[] = [];
  // Statements from one bank usually share a password, so it is asked once.
  const passwords: string[] = [];
  for (const [i, file] of files.entries()) {
    say(files.length > 1 ? t.readingOne(i + 1, files.length) : t.reading, true);
    let read: Imported | null;
    try {
      read = await readStatement(file, passwords);
    } catch (e) {
      const reason = e instanceof ParseError ? t.errors[e.code] : t.errors.pdf;
      failed.push(files.length > 1 ? t.notImported(file.name, reason) : reason);
      continue;
    }
    if (!read) continue;
    try {
      await ("debit" in read ? store.saveDebit(read.debit) : store.saveStatement(read.card));
    } catch {
      return say(t.errors.storage, true);
    }
    done.push(read);
  }
  if (done.length) {
    void navigator.storage?.persist?.();
    const only = done.length === 1 ? done[0]! : null;
    const isCard = only !== null && "card" in only;
    if (isCard) currentId = only.card.id;
    currentMonth = "";
    filter = { category: "all", query: "" };
    // Without a debit account the card's own screen says more than the month.
    tab = isCard && !data.debits.length ? "card" : "home";
    cardTab = "summary";
    await reload();
    window.scrollTo(0, 0);
  }
  if (failed.length) return say(failed.join(" "), true);
  const count = done.reduce((a, r) => a + ("debit" in r ? r.debit : r.card).movements.length, 0);
  say(done.length ? t.imported(done.length, count) : "");
}

const startImport = () => pickFiles("application/pdf,.pdf", true, (f) => void importPdfs(f));

// ------------------------------------------------------------------ actions

const actions = {
  openCategory(category: Category) {
    filter = { category, query: "" };
    if (tab === "card") goCard("movements");
    else go("movements");
  },
  openPlans: () => goCard("plans"),
  openStatement(id: string) {
    currentId = id;
    render();
  },
  openFixed: () => { planTab = "out"; go("fixed"); },
  async editEntry(e: Entry) {
    if (e.source === "card") {
      const choice = await askCategory(e.name, e.category);
      if (choice) await change(() => store.saveOverride(e.name, choice));
      return;
    }
    const answer = await askEntry(e, data.commitments, data.incomes);
    if (!answer) return;
    const { rule, remember } = answer;
    await change(async () => {
      if (!remember) return store.saveRule(`one:${e.id}`, rule);
      await store.saveRule(e.key!, rule);
      // Shops share their category with the credit card.
      if (e.key!.startsWith("shop:") && rule.category) await store.saveOverride(e.key!.slice(5), rule.category);
      // "Not that fixed expense" has to be said about this payment itself.
      if (e.suggested && !rule.commitment) await store.saveRule(`one:${e.id}`, rule);
      else await store.deleteRule(`one:${e.id}`);
    });
  },
  confirmLink(e: Entry, yes: boolean) {
    const one = `one:${e.id}`;
    void change(() => yes
      ? store.saveRule(e.key ?? one, { kind: linkKind(e.suggested!, data.incomes), commitment: e.suggested! })
      : store.saveRule(one, { kind: e.amount < 0 ? "deposit" : e.kind === "other-card" ? "other-card" : "spend" }));
  },
  async editCommitment(kind: "expense" | "loan", existing?: Data["commitments"][number]) {
    const answer = await askCommitment(kind, existing, today());
    if (answer === "remove") await change(() => store.deletePlanned("commitments", existing!.id), t.fixed.removed);
    else if (answer) await change(() => store.saveCommitment(answer), t.fixed.saved);
  },
  async editIncome(kind: IncomeKind, existing?: Income) {
    const plans = latestStatements(data).flatMap((s) => s.plans);
    const answer = await askIncome(kind, existing, today(), data.rate, plans);
    if (answer === "remove") await change(() => store.deletePlanned("incomes", existing!.id), t.fixed.removed);
    else if (answer) await change(() => store.saveIncome(answer), t.fixed.saved);
  },
  openTips: () => { trendTab = "tips"; go("trends"); },
  openCategoryIn(category: Category, m: string) {
    currentMonth = m;
    filter = { category, query: "" };
    go("movements");
  },
  async editBudget(category: Category | null, suggested?: number) {
    const answer = await askBudget(category, data.budgets, suggested, suggestLimits(months));
    if (!answer) return;
    const { [answer.category]: _, ...rest } = data.budgets;
    await change(() => store.saveBudgets(answer.limit === null ? rest : { ...rest, [answer.category]: { limit: answer.limit, since: data.budgets[answer.category]?.since ?? thisMonth() } }), answer.limit === null ? t.budget.removed : t.saved);
  },
  useSuggested: () => void change(() => store.saveBudgets(Object.fromEntries(starterLimits(months).map((s) => [s.category, { limit: s.limit, since: thisMonth() }])))),
  hideTip(id: string) {
    // Tips belong to a month: ids from earlier ones are no longer needed.
    const now = recent(months).at(-1)?.month ?? "";
    void change(() => store.saveHidden([...data.hidden.filter((x) => x.startsWith(now)), id]), "");
  },
  showHidden: () => void change(() => store.saveHidden([]), ""),
  async toggleYear() {
    await change(() => store.saveYearHidden(!data.yearHidden), "");
    // Drawing again replaced the button that was in use.
    document.querySelector<HTMLElement>("[data-year-toggle]")?.focus({ preventScroll: true });
  },
  async updateRate() {
    say(t.incomes.updating, true);
    const rate = await fetchRate();
    if (rate) await change(() => store.saveRate(rate), t.incomes.updated(pesosPerDollar(rate.value)));
    else say(t.incomes.rateFailed, true);
  },
  async typeRate() {
    const rate = await askRate(data.rate, today());
    if (rate) await change(() => store.saveRate(rate), t.incomes.updated(pesosPerDollar(rate.value)));
  },
};

// ----------------------------------------------------------------- settings

async function saveBackup(): Promise<void> {
  const password = await askNewPassword();
  if (password === null) return;
  say(t.settings.locking, true);
  const text = await lock(store.NAME, JSON.stringify(await store.makeBackup()), password);
  download(`mis-gastos-${today()}.json`, "application/json", text);
  say("");
}

async function restore(file: File): Promise<void> {
  const s = t.settings;
  let text: string | null = await file.text();
  const locked = readLocked(store.NAME, text);
  if (locked) {
    text = null;
    for (let wrong = false; text === null; wrong = true) {
      const password = await askPassword({ title: s.unlockTitle, label: t.password.label, wrong: s.unlockWrong, open: s.unlock }, wrong);
      if (password === null) return say("");
      say(s.unlocking, true);
      text = await unlock(locked, password);
    }
  }
  const backup = store.parseBackup(text);
  if (!backup) return say(t.errors.backup, true);
  await store.restoreBackup(backup);
  await reload();
  say(s.restored);
}

function settingsView(): Node[] {
  const s = t.settings;
  type Held = { id: string; periodStart: string; periodEnd: string };
  /** One closed line for each account, with its statements inside. */
  const accounts = <T extends Held>(kind: "debit" | "credit", items: T[], nameOf: (x: T) => string, remove: (id: string) => Promise<void>) => {
    const names = [...new Set(items.map(nameOf))];
    return names.map((name) => {
      const mine = items.filter((x) => nameOf(x) === name);
      return h("li", {}, h("details", {},
        h("summary", {}, plainBadge(kind === "debit" ? uiIcon.account : uiIcon.card),
          h("span", { class: "grow" }, h("span", { class: "name" }, `${s[kind]}: ${name}`), h("span", { class: "muted block" }, s.saved(mine.length, fullDate(mine[0]!.periodEnd))))),
        h("ul", { class: "held" }, ...mine.map((x) => h("li", { class: "row" }, h("span", {}, shortPeriod(x)),
          h("button", { type: "button", class: "quiet", "aria-label": `${s.remove} ${periodLabel(x)}`, onclick: () => {
            if (confirm(s.removeConfirm(`${s[kind]}: ${name}, ${periodLabel(x)}`))) void remove(x.id).then(reload);
          } }, s.remove))))));
    });
  };
  const label = (e: Entry) => (e.counts === "in" ? t.income : e.kind in t.notCounted ? t.notCounted[e.kind as keyof typeof t.notCounted] : t.categories[e.category]);
  return [
    h("section", {},
      h("h2", {}, s.statements),
      h("ul", { class: "list flush" },
        ...accounts("debit", data.debits, (d) => d.account, store.deleteDebit),
        ...accounts("credit", data.statements, (x) => x.card, store.deleteStatement)),
      button(s.add, startImport, "primary")),
    h("section", {},
      h("h2", {}, s.data),
      entries.length ? button(s.csv, () => download(`movimientos-${today()}.csv`, "text/csv",
        toCsv(t.csvHeader, entries.map((e) => ({ ...e, description: e.name, counts: e.counts === "out", entry: e })), (l) => label(l.entry), t.yes, t.no))) : "",
      button(s.backup, () => void saveBackup()),
      h("p", { class: "muted" }, s.backupNote),
      button(s.restore, () => pickFiles("application/json,.json", false, ([f]) => void restore(f!))),
      button(s.wipe, async () => {
        if (!confirm(s.wipeConfirm)) return;
        await store.deleteEverything();
        tab = "home";
        await reload();
        say(s.wiped);
      }, "danger")),
    h("section", {}, h("h2", {}, s.privacy), h("p", {}, s.privacyBody)),
  ];
}

// ---------------------------------------------------------------- rendering

function go(next: Tab): void {
  tab = next;
  render();
  window.scrollTo(0, 0);
}

function goCard(next: CardTab): void {
  cardTab = next;
  go("card");
}

function emptyView(): Node[] {
  return [
    h("div", { class: "empty-steps", "aria-hidden": true }, h("i"), h("i"), h("i"), h("i"), h("i")),
    h("h1", {}, t.empty.title),
    h("p", {}, t.empty.body),
    button(t.importPdf, startImport, "primary")];
}

const thisMonth = () => today().slice(0, 7);
const clearFilter = () => { filter = { category: "all", query: "" }; };

function cardView(st: Statement | undefined): Child[] {
  if (!st) return [h("p", { class: "muted" }, t.home.noCard), button(t.importPdf, startImport, "primary")];
  return cardTab === "plans" ? plansView(st)
    : cardTab === "movements" ? movementsView(entries.filter((e) => e.id.startsWith(`${st.id}#`)), filter, actions)
    : summaryView(st, data.statements, data.overrides, actions);
}

const segments = <T extends string>(names: Record<T, string>, current: T, open: (x: T) => void) =>
  h("div", { class: "segments" }, ...(Object.keys(names) as T[]).map((x) =>
    h("button", { type: "button", "aria-current": x === current ? "true" : undefined, onclick: () => open(x) }, names[x])));

/** Move one step with the arrows, or jump with the list. Options go from newest to oldest. */
function stepper(kind: "month" | "period", options: [string, string][], current: string, pick: (v: string) => void): Node {
  const at = options.findIndex(([value]) => value === current);
  const choose = (value: string, control: string) => {
    pick(value);
    render();
    // Drawing again replaced the control that was in use.
    const again = document.querySelector<HTMLButtonElement>(`[data-step="${control}"]`);
    (again?.disabled ? document.querySelector<HTMLElement>('[data-step="list"]') : again)?.focus({ preventScroll: true });
  };
  const arrow = (to: number, label: string, node: typeof uiIcon.back, control: string) =>
    h("button", { type: "button", class: "round", "aria-label": label, "data-step": control, disabled: !options[to], onclick: () => choose(options[to]![0], control) }, icon(node));
  return h("div", { class: "stepper" },
    arrow(at + 1, t.earlier[kind], uiIcon.back, "back"),
    h("select", { "aria-label": t[kind], "data-step": "list", onchange: (e: Event) => choose((e.target as HTMLSelectElement).value, "list") },
      ...options.map(([value, text]) => h("option", { value, selected: value === current }, text))),
    arrow(at - 1, t.later[kind], uiIcon.forward, "forward"));
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function render(): void {
  const any = data.statements.length + data.debits.length + data.commitments.length + data.incomes.length > 0;
  if (!any && tab !== "settings" && tab !== "fixed") {
    app.replaceChildren(h("main", { class: "start" }, ...emptyView(), button(t.tabs.settings, () => go("settings"), "quiet")), status);
    return;
  }
  const needsData = !months.length && ["home", "trends", "movements"].includes(tab);
  const byMonth = tab === "home" || tab === "movements";
  const chooser = byMonth && months.length
    ? stepper("month", [...months].reverse().map((m) => [m.month, upper(monthLabel(m.month))]), currentMonth, (v) => { currentMonth = v; })
    : tab === "card" && data.statements.length
      ? stepper("period", data.statements.map((s) => [s.id, shortPeriod(s)]), currentId, (v) => { currentId = v; }) : null;
  // With a month or period to choose, the bottom bar already says where we are.
  const header = h("header", {}, h("div", { class: "bar" }, h("h1", { class: chooser ? "unseen" : undefined }, tab === "home" ? t.title : t.tabs[tab]), chooser,
    h("button", { type: "button", class: "round gear", "aria-label": t.tabs.settings, "aria-current": tab === "settings" ? "page" : undefined, onclick: () => go("settings") }, icon(tabIcon.settings))),
    tab === "card" && data.statements.length > 0 && segments(t.cardTabs, cardTab, (x) => { clearFilter(); goCard(x); }),
    tab === "trends" && !needsData && segments(t.trendTabs, trendTab, (x) => { trendTab = x; go("trends"); }),
    tab === "fixed" && segments(t.planTabs, planTab, (x) => { planTab = x; go("fixed"); }));
  const ctx: Ctx = { data, entries, months, month: currentMonth, today: today() };
  const content: Child[] =
    needsData ? [h("p", {}, t.empty.body), button(t.importPdf, startImport, "primary")]
    : tab === "settings" ? settingsView()
    : tab === "home" ? homeView(ctx, actions)
    : tab === "trends" ? (trendTab === "tips" ? adviceView(ctx, actions) : trendTab === "budget" ? budgetView(ctx, actions) : trendsView(ctx, actions))
    : tab === "fixed" ? (planTab === "in" ? incomeView(ctx, actions) : fixedView(ctx, actions))
    : tab === "card" ? cardView(data.statements.find((s) => s.id === currentId))
    // The debit account already shows the payment to the card.
    : movementsView((months.find((m) => m.month === currentMonth)?.entries ?? []).filter((e) => e.kind !== "payment" || !data.debits.length), filter, actions);
  const nav = h("nav", {}, ...TABS.map((x) =>
    h("button", { type: "button", "aria-current": x === tab ? "page" : undefined, onclick: () => { clearFilter(); go(x); } }, icon(tabIcon[x]), t.tabs[x])));
  app.replaceChildren(header, h("main", {}, ...content.filter((c) => c !== null && c !== false)), nav, status);
}

window.addEventListener("unhandledrejection", () => say(t.errors.storage, true));
document.title = t.title;
void reload();

// -------------------------------------------------------------- app updates

function offerUpdate(worker: ServiceWorker): void {
  clearTimeout(statusTimer);
  status.replaceChildren(t.updateReady, h("button", { type: "button", onclick: () => worker.postMessage("activate") }, t.update));
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const hadWorker = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener("controllerchange", () => hadWorker && location.reload());
  void navigator.serviceWorker.register("./sw.js").then((registration) => {
    if (registration.waiting && hadWorker) offerUpdate(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) offerUpdate(worker);
      });
    });
  }).catch(() => say(t.errors.offline));
}

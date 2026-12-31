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
import { bestMonth, monthlyTotals, type MonthTotals } from "./core/trends";
import type { DebitStatement, Row, Statement } from "./core/types";
import { lock, readLocked, unlock } from "./core/vault";
import * as store from "./store";
import { askCategory, askCommitment, askEntry, askNewPassword, askPassword } from "./ui/dialogs";
import { day, download, fullDate, h, month as monthLabel } from "./ui/dom";
import { t } from "./ui/es";
import { icon, tabIcon } from "./ui/icons";
import { fixedView, homeView, trendsView, type Ctx } from "./ui/money";
import { movementsView, plansView, summaryView, type Child, type MovementFilter } from "./ui/views";

GlobalWorkerOptions.workerSrc = workerUrl;

type Tab = keyof typeof t.tabs;
type CardTab = keyof typeof t.cardTabs;
const TABS: Tab[] = ["home", "trends", "fixed", "card", "movements"];

let data: Data = { statements: [], debits: [], overrides: {}, rules: {}, commitments: [] };
let entries: Entry[] = [];
let months: MonthTotals[] = [];
let currentId = "";
let currentMonth = "";
let tab: Tab = "home";
let cardTab: CardTab = "summary";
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
  openFixed: () => go("fixed"),
  async editEntry(e: Entry) {
    if (e.source === "card") {
      const choice = await askCategory(e.name, e.category);
      if (choice) await change(() => store.saveOverride(e.name, choice));
      return;
    }
    const answer = await askEntry(e, data.commitments);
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
      ? store.saveRule(e.key ?? one, { kind: "spend", commitment: e.suggested! })
      : store.saveRule(one, { kind: e.kind === "other-card" ? "other-card" : "spend" }));
  },
  async editCommitment(kind: "expense" | "loan", existing?: Data["commitments"][number]) {
    const answer = await askCommitment(kind, existing, today());
    if (answer === "remove") await change(() => store.deleteCommitment(existing!.id), t.fixed.removed);
    else if (answer) await change(() => store.saveCommitment(answer), t.fixed.saved);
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
  const row = (name: string, x: { id: string; periodStart: string; periodEnd: string }, remove: (id: string) => Promise<void>) =>
    h("li", { class: "row" }, h("span", {}, h("span", { class: "name" }, name), h("span", { class: "muted block" }, periodLabel(x))),
      button(s.remove, () => {
        if (confirm(s.removeConfirm(`${name}, ${periodLabel(x)}`))) void remove(x.id).then(reload);
      }));
  const label = (e: Entry) => (e.counts === "in" ? t.income : e.kind in t.notCounted ? t.notCounted[e.kind as keyof typeof t.notCounted] : t.categories[e.category]);
  return [
    h("section", {},
      h("h2", {}, s.statements),
      h("ul", { class: "list" },
        ...data.debits.map((d) => row(`${s.debit}: ${d.account}`, d, store.deleteDebit)),
        ...data.statements.map((x) => row(`${s.credit}: ${x.card}`, x, store.deleteStatement))),
      button(s.add, startImport, "primary")),
    h("section", { class: "stack" },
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
  return [h("section", { class: "empty" },
    h("div", { class: "empty-steps", "aria-hidden": true }, h("i"), h("i"), h("i"), h("i"), h("i")),
    h("h1", {}, t.empty.title),
    h("p", {}, t.empty.body),
    button(t.importPdf, startImport, "primary"))];
}

const clearFilter = () => { filter = { category: "all", query: "" }; };

function cardView(st: Statement | undefined): Child[] {
  if (!st) return [h("p", { class: "muted" }, t.home.noCard), button(t.importPdf, startImport, "primary")];
  const tabs = h("div", { class: "segments" }, ...(Object.keys(t.cardTabs) as CardTab[]).map((x) =>
    h("button", { type: "button", "aria-current": x === cardTab ? "true" : undefined, onclick: () => { clearFilter(); goCard(x); } }, t.cardTabs[x])));
  return [tabs, ...(cardTab === "plans" ? plansView(st)
    : cardTab === "movements" ? movementsView(entries.filter((e) => e.id.startsWith(`${st.id}#`)), filter, actions)
    : summaryView(st, data.statements, data.overrides, actions))];
}

function picker(label: string, options: [string, string][], current: string, pick: (v: string) => void): Node {
  return h("select", { "aria-label": label, onchange: (e: Event) => { pick((e.target as HTMLSelectElement).value); render(); } },
    ...options.map(([value, text]) => h("option", { value, selected: value === current }, text)));
}

function render(): void {
  const any = data.statements.length + data.debits.length + data.commitments.length > 0;
  if (!any && tab !== "settings" && tab !== "fixed") {
    app.replaceChildren(h("main", {}, ...emptyView(), button(t.tabs.settings, () => go("settings"), "quiet")), status);
    return;
  }
  const byMonth = tab === "home" || tab === "movements";
  const chooser = byMonth && months.length
    ? picker(t.month, [...months].reverse().map((m) => [m.month, monthLabel(m.month)]), currentMonth, (v) => { currentMonth = v; })
    : tab === "card" && data.statements.length
      ? picker(t.period, data.statements.map((s) => [s.id, periodLabel(s)]), currentId, (v) => { currentId = v; }) : null;
  const header = h("header", {}, h("h1", {}, tab === "home" ? t.title : t.tabs[tab]), chooser,
    h("button", { type: "button", class: "gear", "aria-label": t.tabs.settings, "aria-current": tab === "settings" ? "page" : undefined, onclick: () => go("settings") }, icon(tabIcon.settings)));
  const ctx: Ctx = { data, entries, months, month: currentMonth, today: today() };
  const needsData = !months.length && ["home", "trends", "movements"].includes(tab);
  const content: Child[] =
    needsData ? emptyView()
    : tab === "settings" ? settingsView()
    : tab === "home" ? homeView(ctx, actions)
    : tab === "trends" ? trendsView(ctx)
    : tab === "fixed" ? fixedView(ctx, actions)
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

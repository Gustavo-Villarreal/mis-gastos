import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/hanken-grotesk";
import "./ui/style.css";
import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { statementLines, type Line, type Overrides } from "./core/analyze";
import { CHOOSABLE, type Category } from "./core/categories";
import { toCsv } from "./core/csv";
import { ParseError, parseStatement } from "./core/parse";
import { PasswordNeeded, readPdf } from "./core/pdf";
import type { Statement } from "./core/types";
import * as store from "./store";
import { day, download, fullDate, h } from "./ui/dom";
import { t } from "./ui/es";
import { icon, tabIcon } from "./ui/icons";
import { movementsView, plansView, summaryView, type MovementFilter } from "./ui/views";

GlobalWorkerOptions.workerSrc = workerUrl;

type Tab = keyof typeof t.tabs;
const TABS: Tab[] = ["summary", "plans", "movements", "settings"];

let statements: Statement[] = [];
let overrides: Overrides = {};
let currentId = "";
let tab: Tab = "summary";
let filter: MovementFilter = { category: "all", query: "" };

const app = document.getElementById("app")!;
const status = h("div", { class: "toast", role: "status" });
let statusTimer = 0;

function say(message: string, keep = false): void {
  clearTimeout(statusTimer);
  status.textContent = message;
  if (message && !keep) statusTimer = window.setTimeout(() => (status.textContent = ""), 6000);
}

const periodLabel = (s: Statement) => `${day(s.periodStart)} a ${fullDate(s.periodEnd)}`;

async function reload(): Promise<void> {
  ({ statements, overrides } = await store.loadAll());
  if (!statements.some((s) => s.id === currentId)) currentId = statements[0]?.id ?? "";
  render();
}

// ---------------------------------------------------------------- importing

function pickFile(accept: string, onFile: (f: File) => void): void {
  // Kept in the page while the picker is open: Android can discard a loose input.
  document.querySelector(".file-input")?.remove();
  const input = h("input", { type: "file", accept, class: "file-input", tabindex: -1, "aria-label": t.importPdf });
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (file) onFile(file);
  });
  document.body.append(input);
  input.click();
}

/** Show a dialog and resolve with the result, or null if it was dismissed. */
function ask<T>(build: (finish: (value: T) => void, cancel: () => void) => Node[]): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const dialog = h("dialog", {});
    dialog.append(...build((value) => { result = value; dialog.close(); }, () => dialog.close()));
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

function askPassword(wrong: boolean): Promise<string | null> {
  return ask<string>((finish, cancel) => {
    const input = h("input", { type: "password", id: "pdf-password", autocomplete: "off", required: true });
    return [h("form", { onsubmit: (e: Event) => { e.preventDefault(); finish(input.value); } },
      h("h2", {}, t.password.title),
      wrong && h("p", { role: "alert" }, t.password.wrong),
      h("label", { class: "field", for: "pdf-password" }, t.password.label, input),
      h("div", { class: "buttons" },
        h("button", { type: "button", onclick: cancel }, t.cancel),
        h("button", { type: "submit", class: "primary" }, t.password.open)))];
  });
}

async function importPdf(file: File): Promise<void> {
  say(t.reading, true);
  let password: string | undefined;
  for (;;) {
    let statement: Statement;
    try {
      // The PDF engine takes ownership of the bytes, so read them again each time.
      statement = parseStatement(await readPdf(new Uint8Array(await file.arrayBuffer()), password));
    } catch (e) {
      if (e instanceof PasswordNeeded) {
        const answer = await askPassword(e.wrong);
        if (answer === null) return say("");
        password = answer;
        continue;
      }
      return say(e instanceof ParseError ? t.errors[e.code] : t.errors.pdf, true);
    }
    try {
      await store.saveStatement(statement);
    } catch {
      return say(t.errors.storage, true);
    }
    void navigator.storage?.persist?.();
    currentId = statement.id;
    tab = "summary";
    filter = { category: "all", query: "" };
    await reload();
    window.scrollTo(0, 0);
    return say(t.imported(statement.movements.length));
  }
}

const startImport = () => pickFile("application/pdf,.pdf", (f) => void importPdf(f));

// ------------------------------------------------------------------ actions

const actions = {
  openCategory(category: Category) {
    filter = { category, query: "" };
    go("movements");
  },
  openPlans: () => go("plans"),
  openStatement(id: string) {
    currentId = id;
    render();
  },
  async editLine(line: Line) {
    const choice = await ask<Category>((finish, cancel) => {
      const select = h("select", { id: "category" },
        ...CHOOSABLE.map((c) => h("option", { value: c, selected: c === line.category }, t.categories[c])));
      return [h("form", { onsubmit: (e: Event) => { e.preventDefault(); finish(select.value as Category); } },
        h("h2", {}, t.changeCategory),
        h("label", { class: "field", for: "category" }, line.merchant, select),
        h("p", { class: "muted" }, t.appliesTo(line.merchant)),
        h("div", { class: "buttons" },
          h("button", { type: "button", onclick: cancel }, t.cancel),
          h("button", { type: "submit", class: "primary" }, t.save)))];
    });
    if (!choice) return;
    await store.saveOverride(line.merchant, choice);
    const scroll = window.scrollY;
    await reload();
    window.scrollTo(0, scroll);
    say(t.saved);
  },
};

function settingsView(st: Statement | undefined): Node[] {
  const s = t.settings;
  const today = new Date().toISOString().slice(0, 10);
  const button = (label: string, onclick: () => void, cls = "") => h("button", { type: "button", class: cls, onclick }, label);
  return [
    h("section", {},
      h("h2", {}, s.statements),
      h("ul", { class: "list" }, ...statements.map((x) => h("li", { class: "row" },
        h("span", { class: "name" }, periodLabel(x)),
        button(s.remove, async () => {
          if (!confirm(s.removeConfirm(periodLabel(x)))) return;
          await store.deleteStatement(x.id);
          await reload();
        })))),
      button(t.importPdf, startImport, "primary")),
    h("section", { class: "stack" },
      h("h2", {}, s.data),
      st ? button(s.csv, () => download(`gastos-${st.periodEnd}.csv`, "text/csv",
        toCsv(t.csvHeader, statementLines(st, overrides), (l) => t.categories[l.category], t.yes, t.no))) : "",
      button(s.backup, async () => download(`mis-gastos-${today}.json`, "application/json", JSON.stringify(await store.makeBackup()))),
      h("p", { class: "muted" }, s.backupNote),
      button(s.restore, () => pickFile("application/json,.json", async (f) => {
        const backup = store.parseBackup(await f.text());
        if (!backup) return say(t.errors.backup, true);
        await store.restoreBackup(backup);
        await reload();
        say(s.restored);
      })),
      button(s.wipe, async () => {
        if (!confirm(s.wipeConfirm)) return;
        await store.deleteEverything();
        tab = "summary";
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

function emptyView(): Node[] {
  const button = (label: string, onclick: () => void, cls = "") => h("button", { type: "button", class: cls, onclick }, label);
  return [h("section", { class: "empty" },
    h("div", { class: "empty-steps", "aria-hidden": true }, h("i"), h("i"), h("i"), h("i"), h("i")),
    h("h1", {}, t.empty.title),
    h("p", {}, t.empty.body),
    button(t.importPdf, startImport, "primary"))];
}

function render(): void {
  const st = statements.find((s) => s.id === currentId);
  if (!st && tab !== "settings") {
    const link = h("button", { type: "button", class: "quiet", onclick: () => go("settings") }, t.tabs.settings);
    app.replaceChildren(h("main", {}, ...emptyView(), link), status);
    return;
  }
  const header = h("header", {},
    h("h1", {}, t.title),
    statements.length ? h("select", { "aria-label": t.period, onchange: (e: Event) => { currentId = (e.target as HTMLSelectElement).value; render(); } },
      ...statements.map((s) => h("option", { value: s.id, selected: s.id === currentId }, periodLabel(s)))) : null);
  const content =
    tab === "settings" || !st ? settingsView(st)
    : tab === "plans" ? plansView(st)
    : tab === "movements" ? movementsView(st, overrides, filter, actions)
    : summaryView(st, statements, overrides, actions);
  const nav = h("nav", {}, ...TABS.map((x) =>
    h("button", { type: "button", "aria-current": x === tab ? "page" : undefined, onclick: () => { if (x === "movements") filter = { category: "all", query: "" }; go(x); } }, icon(tabIcon[x]), t.tabs[x])));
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

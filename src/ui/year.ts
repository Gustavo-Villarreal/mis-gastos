import { yearReview, yearsToTell, type YearReview } from "../core/year";
import { day, h, longDay, month, pretty, rounded, svg } from "./dom";
import { t } from "./es";
import { categoryBadge, icon, uiIcon } from "./icons";
import type { Ctx } from "./money";
import type { Child } from "./views";

const s = t.year;
const name = (iso: string) => month(iso).replace(/ de \d{4}$/, "");
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const initial = (iso: string) => name(iso).charAt(0).toUpperCase();

// ------------------------------------------------------------------- figures

/** One petal for each month: the longer, the more was spent. The text always says the same. */
function flower(r: YearReview, letters: boolean): SVGElement {
  const most = Math.max(1, ...r.months.map((m) => m.spent));
  return svg("svg", { viewBox: "-110 -110 220 220", class: "flower", "aria-hidden": "true" },
    ...r.months.flatMap((m, i) => {
      const length = m.spent ? 26 + 64 * (m.spent / most) : 20;
      const w = 5 + length * 0.13;
      const kind = !m.spent ? "none" : r.highest?.month === m.month ? "top" : m.complete ? "" : "part";
      const angle = (i * Math.PI) / 6;
      return [
        svg("g", { transform: `rotate(${i * 30})` }, svg("path", {
          class: `petal ${kind}`, style: `--i:${i}`,
          d: `M0 -9 C ${-w} ${-length * 0.45} ${-w * 1.25} ${-length * 0.95} 0 ${-length} C ${w * 1.25} ${-length * 0.95} ${w} ${-length * 0.45} 0 -9 Z`,
        })),
        letters && svg("text", { x: Math.sin(angle) * 101, y: 4 - Math.cos(angle) * 101, "text-anchor": "middle" }, initial(m.month)),
      ];
    }));
}

/** Twelve columns around a baseline; what is lost goes under it. */
function columns(r: YearReview, value: (m: YearReview["months"][number]) => number | null, marked: string): Node {
  const values = r.months.map((m) => value(m) ?? 0);
  const up = Math.max(0, ...values);
  const down = Math.max(0, ...values.map((v) => -v));
  const size = (v: number) => `${(Math.abs(v) / (up + down || 1)) * 100}%`;
  return h("div", { class: "columns", "aria-hidden": true, "--up": size(up), "--down": size(down) }, ...r.months.map((m, i) => {
    const v = values[i]!;
    return h("div", { class: `column${m.month === marked ? " marked" : ""}${m.complete ? "" : " part"}` },
      h("div", { class: "column-area" }, v !== 0 && h("i", { class: v < 0 ? "under" : "", "--h": size(v), "--i": i })), h("span", {}, initial(m.month)));
  }));
}

// --------------------------------------------------------------------- cards

interface Card { tone: string; title: string; body: Child[] }
const lead = (text: string) => h("h2", { class: "lead" }, text);
const big = (text: string) => h("p", { class: `total${text.length > 14 ? " long" : ""}` }, text);
const note = (text: string) => h("p", { class: "note" }, text);

function cards(r: YearReview, again: () => void, close: () => void): Card[] {
  const list: (Card | null)[] = [
    { tone: "grape", title: s.title(r.year), body: [
      h("h2", { class: "total" }, s.title(r.year)), flower(r, true), note(s.petals),
      note(s.coverage(r.movements, r.complete))] },
    { tone: "night", title: s.spent(r.year), body: [
      lead(s.spent(r.year)), big(rounded(r.spent)), note(s.whereTo),
      h("ol", { class: "ranking" }, ...r.categories.map((c) => h("li", {},
        h("span", { class: "row" }, h("span", { class: "name" }, t.categories[c.key]), h("span", { class: "amount" }, rounded(c.amount))),
        h("span", { class: "long-bar", "aria-hidden": true }, h("i", { "--p": `${(c.amount / r.categories[0]!.amount) * 100}%` })))))] },
    r.highest && { tone: "pink", title: s.highest, body: [
      lead(s.highest), big(upper(name(r.highest.month))), note(s.highestNote(rounded(r.highest.spent), rounded(r.highest.usual))),
      columns(r, (m) => m.spent, r.highest.month),
      r.highest.because && note(s.because(t.categories[r.highest.because.category].toLowerCase(), rounded(r.highest.because.more))),
      r.lowest && note(s.lowest(name(r.lowest.month), rounded(r.lowest.spent))),
      r.months.some((m) => m.spent && !m.complete) && note(s.partial)] },
    r.saved && (r.saved.best.kept > 0
      ? { tone: "leaf", title: s.best, body: [
        lead(s.best), big(upper(name(r.saved.best.month))), note(s.bestNote(rounded(r.saved.best.kept))),
        columns(r, (m) => m.kept, r.saved.best.month),
        note(r.saved.total >= 0 ? s.kept(rounded(r.saved.total), r.saved.positive, r.saved.months) : s.short(rounded(-r.saved.total), r.saved.positive, r.saved.months)),
        r.saved.worst.kept < 0 && note(s.worst(name(r.saved.worst.month), rounded(-r.saved.worst.kept)))] }
      : { tone: "leaf", title: s.noneKept, body: [
        lead(s.noneKept), big(rounded(-r.saved.total)), columns(r, (m) => m.kept, r.saved.best.month), note(s.closest(name(r.saved.best.month)))] }),
    r.purchases.length > 0 ? { tone: "blue", title: s.purchases, body: [
      lead(s.purchases), big(rounded(r.purchases[0]!.amount)),
      h("ol", { class: "ranking" }, ...r.purchases.map((p) => h("li", { class: "bought" }, categoryBadge(p.category),
        h("span", { class: "grow" },
          h("span", { class: "row" }, h("span", { class: "name" }, pretty(p.name)), h("span", { class: "amount" }, rounded(p.amount))),
          h("span", { class: "note block" }, [day(p.date), p.over && s.over(p.over), p.returned && s.returned].filter(Boolean).join(", "))))))] } : null,
    r.day && { tone: "night", title: s.day, body: [
      lead(s.day), big(day(r.day.date)), note(s.dayNote(longDay(r.day.date).split(/[ ,]/)[0]!.toLowerCase(), rounded(r.day.amount), r.day.count, pretty(r.day.top)))] },
    r.often && { tone: "grape", title: s.often, body: [
      lead(s.often), big(pretty(r.often.name)), note(s.oftenNote(r.often.count, rounded(r.often.amount))),
      r.most && r.most.name !== r.often.name && note(s.most(pretty(r.most.name), rounded(r.most.amount))),
      note(s.places(r.places.all, r.places.once))] },
    r.piles.length > 0 ? { tone: "amber", title: s.piles, body: [
      lead(s.piles), big(rounded(r.piles[0]!.amount)), note(s.pile[r.piles[0]!.kind](r.piles[0]!.count)),
      r.piles.length > 1 && h("dl", { class: "recap" }, ...r.piles.slice(1).map((p) => h("div", {}, h("dt", {}, upper(s.pile[p.kind](p.count))), h("dd", {}, rounded(p.amount)))))] } : null,
    r.quiet && r.quiet.days >= 2 ? { tone: "leaf", title: s.quiet, body: [
      lead(s.quiet), big(s.quietDays(r.quiet.days)),
      h("div", { class: "dots", "aria-hidden": true }, ...Array.from({ length: Math.min(r.quiet.days, 62) }, (_, i) => h("i", { "--i": i }))),
      note(s.quietNote(day(r.quiet.from), day(r.quiet.to)))] } : null,
    { tone: "grape", title: s.recap(r.year), body: [
      h("h2", { class: "total small" }, s.recap(r.year)), flower(r, false),
      h("dl", { class: "recap" }, ...([
        [s.recapSpent, rounded(r.spent)],
        r.saved && [r.saved.total >= 0 ? s.recapKept : s.recapShort, rounded(Math.abs(r.saved.total))],
        r.highest && [s.recapHighest, upper(name(r.highest.month))],
        r.saved && r.saved.best.kept > 0 && [s.recapBest, upper(name(r.saved.best.month))],
        r.purchases[0] && [s.recapPurchase, pretty(r.purchases[0].name)],
        r.often && [s.recapOften, pretty(r.often.name)],
      ] as ([string, string] | null | false)[]).filter((x): x is [string, string] => Boolean(x)).map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v)))),
      h("div", { class: "story-end" }, h("button", { type: "button", class: "solid", onclick: close }, s.close), h("button", { type: "button", onclick: again }, s.again))] },
  ];
  return list.filter((c): c is Card => c !== null);
}

// --------------------------------------------------------------------- story

/** Full screen, one card at a time: swipe, tap, use the buttons or the arrow keys. */
export function openYear(c: Ctx, year: string): void {
  const r = yearReview(c.data, c.months, year);
  const dialog = h("dialog", { class: "story", "aria-label": s.title(year) });
  const list = cards(r, () => go(0), () => dialog.close());
  const panels = list.map((x) => h("section", { class: "story-card", "aria-label": x.title }, h("div", {}, ...x.body)));
  const marks = list.map(() => h("i"));
  const track = h("div", { class: "story-track" }, ...panels);
  const back = h("button", { type: "button", onclick: () => go(at - 1) }, icon(uiIcon.back), s.back);
  const next = h("button", { type: "button", class: "solid", onclick: () => go(at + 1) }, s.next, icon(uiIcon.forward));
  const said = h("p", { class: "unseen", role: "status" });
  let at = -1;
  /** Where a button is taking us; the cards passed on the way are not stops. */
  let heading: number | null = null;

  const show = (i: number) => {
    if (i === at) return;
    at = i;
    dialog.dataset.tone = list[i]!.tone;
    panels.forEach((p, k) => { p.inert = k !== i; p.classList.toggle("on", k === i); });
    marks.forEach((m, k) => m.classList.toggle("done", k <= i));
    // Hiding the button in use would lose the keyboard's place.
    const used = document.activeElement;
    back.disabled = i === 0;
    next.disabled = i === list.length - 1;
    if (used === next && next.disabled) panels[i]!.querySelector("button")?.focus({ preventScroll: true });
    if (used === back && back.disabled) next.focus({ preventScroll: true });
    said.textContent = s.position(i + 1, list.length, list[i]!.title);
  };
  const go = (i: number) => {
    if (i < 0 || i >= list.length) return;
    heading = i;
    const backToNext = i === 0 && at === list.length - 1;
    show(i);
    if (backToNext) next.focus({ preventScroll: true });
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left: i * track.clientWidth, behavior: calm || backToNext ? "instant" : "smooth" });
  };

  track.addEventListener("scroll", () => {
    const x = track.scrollLeft / track.clientWidth;
    if (heading !== null) {
      if (Math.abs(x - heading) < 0.02) heading = null;
    } else show(Math.min(list.length - 1, Math.max(0, Math.round(x))));
  }, { passive: true });
  track.addEventListener("pointerdown", () => { heading = null; });
  track.addEventListener("click", (e) => {
    if ((e.target as Element).closest("button")) return;
    go(at + (e.clientX < track.clientWidth * 0.3 ? -1 : 1));
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    go(at + (e.key === "ArrowRight" ? 1 : -1));
  });
  // Turning the phone changes the width of every card.
  const turned = new ResizeObserver(() => track.scrollTo({ left: at * track.clientWidth, behavior: "instant" }));
  dialog.addEventListener("close", () => { turned.disconnect(); dialog.remove(); });

  dialog.append(
    h("div", { class: "story-top" }, h("div", { class: "marks", "aria-hidden": true }, ...marks),
      h("button", { type: "button", class: "round", "aria-label": s.close, onclick: () => dialog.close() }, icon(uiIcon.close))),
    track, h("div", { class: "story-nav" }, back, next), said);
  document.body.append(dialog);
  dialog.showModal();
  show(0);
  next.focus({ preventScroll: true });
  turned.observe(track);
}

// ---------------------------------------------------------------- invitations

function invite(c: Ctx, year: string): Node {
  return h("button", { type: "button", class: "invite", "aria-haspopup": "dialog", onclick: () => openYear(c, year) },
    flower(yearReview(c.data, c.months, year), false),
    h("span", {}, h("span", { class: "invite-title" }, s.title(year)), h("span", { class: "block" }, s.invite)));
}

/** Every year with enough months. The person can fold it away and bring it back here. */
export function yearsSection(c: Ctx, toggle: () => void): Child {
  const years = yearsToTell(c.months);
  if (!years.length) return null;
  const shown = !c.data.yearHidden;
  const label = shown ? s.hide : s.show;
  return h("section", {},
    h("div", { class: "title centred" }, h("h2", {}, s.section),
      h("button", { type: "button", class: "quiet flush-right", "aria-expanded": String(shown), "aria-label": `${label}: ${s.section}`, "data-year-toggle": true, onclick: toggle }, label)),
    ...(shown ? years.map((y) => invite(c, y)) : []));
}

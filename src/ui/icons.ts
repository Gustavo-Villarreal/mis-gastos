import {
  Banknote, CalendarClock, Car, ChevronLeft, ChevronRight, CircleQuestionMark, createElement, CreditCard, Fuel,
  Gamepad2, GraduationCap, HeartPulse, House, KeyRound, Landmark, List, ArrowDownLeft, ArrowLeftRight, Percent, Plane, Receipt, Repeat, Settings, TrendingUp, Users, WalletCards, Shapes, ShoppingBag,
  Coins, PiggyBank, Plus, Search, TriangleAlert, ShoppingCart, Sofa, Utensils, X, Zap, type IconNode,
} from "lucide";
import type { Category } from "../core/categories";
import { GROUPS, type GroupKey } from "../core/insights";

/** Icons are decoration beside a text label, so screen readers skip them. */
export const icon = (node: IconNode): SVGElement =>
  createElement(node, { width: 20, height: 20, "stroke-width": 1.9, "aria-hidden": "true", class: "icon" });

export const categoryIcon: Record<Category, IconNode> = {
  groceries: ShoppingCart, restaurants: Utensils, fuel: Fuel, transport: Car, utilities: Zap,
  subscriptions: Repeat, shopping: ShoppingBag, health: HeartPulse, travel: Plane, entertainment: Gamepad2,
  education: GraduationCap, home: Sofa, housing: KeyRound, family: Users, taxes: Receipt, cash: Banknote, cards: WalletCards, loans: Landmark, deferred: CalendarClock, fees: Percent,
  other: Shapes, uncategorised: CircleQuestionMark,
};

export const tabIcon = { home: House, trends: TrendingUp, fixed: Repeat, card: CreditCard, movements: List, settings: Settings };
export const flowIcon = { income: ArrowDownLeft, moved: ArrowLeftRight };
export const uiIcon = { back: ChevronLeft, forward: ChevronRight, search: Search, add: Plus, card: CreditCard, account: Landmark, close: X };
export const tipIcon = { warn: TriangleAlert, small: Coins, buffer: PiggyBank };
const groupIcon: Record<GroupKey, IconNode> = {
  food: Utensils, travel: Car, leisure: ShoppingBag, home: House, care: HeartPulse, debt: Landmark, rest: Shapes,
};

/** An icon on the colour of its group, the same on every screen. */
function badge(node: IconNode, group: string): HTMLElement {
  const el = document.createElement("span");
  el.className = `badge ${group}`;
  el.append(icon(node));
  return el;
}
export const plainBadge = (node: IconNode) => badge(node, "");
export const groupBadge = (g: GroupKey) => badge(groupIcon[g], `g-${g}`);
export function categoryBadge(c: Category): HTMLElement {
  const group = (Object.keys(GROUPS) as GroupKey[]).find((g) => (GROUPS[g] as Category[]).includes(c)) ?? "rest";
  return badge(categoryIcon[c], `g-${group}`);
}

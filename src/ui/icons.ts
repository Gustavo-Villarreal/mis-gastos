import {
  CalendarCheck, CalendarClock, CalendarDays, Car, ChartPie, CircleQuestionMark, createElement, CreditCard, Fuel,
  Gamepad2, GraduationCap, HeartPulse, House, Landmark, List, Percent, Plane, Repeat, Settings, Shapes, ShoppingBag,
  ShoppingCart, Store, Trophy, Utensils, Zap, type IconNode,
} from "lucide";
import type { Category } from "../core/categories";

/** Icons are decoration beside a text label, so screen readers skip them. */
export const icon = (node: IconNode): SVGElement =>
  createElement(node, { width: 20, height: 20, "stroke-width": 1.9, "aria-hidden": "true", class: "icon" });

export const categoryIcon: Record<Category, IconNode> = {
  groceries: ShoppingCart, restaurants: Utensils, fuel: Fuel, transport: Car, utilities: Zap,
  subscriptions: Repeat, shopping: ShoppingBag, health: HeartPulse, travel: Plane, entertainment: Gamepad2,
  education: GraduationCap, home: House, loans: Landmark, deferred: CalendarClock, fees: Percent,
  other: Shapes, uncategorised: CircleQuestionMark,
};

export const tabIcon = { summary: ChartPie, plans: CalendarCheck, movements: List, settings: Settings };
export const statIcon = { day: CalendarDays, biggest: Trophy, visited: Store, credit: CreditCard, fees: Percent, weekday: CalendarClock };

import { describe, expect, it } from "vitest";
import { digest } from "../src/core/analyze";
import { CATEGORIES } from "../src/core/categories";
import { dailyPurchases, forecast, GROUPS, groupTotals, quickStats, recentStatements } from "../src/core/insights";
import { parseStatement } from "../src/core/parse";
import type { Movement, Statement } from "../src/core/types";
import { fakeRows } from "./fixture";

const base = parseStatement(fakeRows());
const buy = (date: string, description: string, amount: number): Movement => ({ date, description, amount, digitalCard: false });
const withMoves = (...extra: Movement[]): Statement => ({ ...base, movements: [...base.movements, ...extra] });
const earlier: Statement = {
  ...base, id: "earlier", periodStart: "2025-02-06", periodEnd: "2025-03-05",
  movements: [buy("2025-02-10", "TACOS EL EJEMPLO", 300000), buy("2025-02-11", "NETFLIX", 30000)],
};

describe("groups", () => {
  it("cover every category exactly once", () =>
    expect(Object.values(GROUPS).flat().sort()).toEqual([...CATEGORIES].sort()));
  it("add up to the total", () => {
    const d = digest(base, {});
    expect(groupTotals(d).reduce((a, g) => a + g.amount, 0)).toBe(d.total);
  });
});

describe("day by day", () => {
  it("has one point per day and ignores instalments", () => {
    const points = dailyPurchases(base, digest(base, {}));
    expect(points).toHaveLength(31);
    expect(points.at(-1)).toMatchObject({ date: "2025-04-05", amount: 0, running: 110000 });
    expect(points[1]).toMatchObject({ date: "2025-03-07", amount: 100000 });
  });
  it("keeps purchases dated before the period", () => {
    const st = withMoves(buy("2025-03-01", "TIENDA", 500));
    expect(dailyPurchases(st, digest(st, {}))[0]!.amount).toBe(500);
  });
});

it("quick stats", () => {
  const st = withMoves(buy("2025-03-14", "TACOS EL EJEMPLO", 50000));
  const s = quickStats(st, digest(st, {}));
  expect(s.perDay).toBe(Math.round(160000 / 31));
  expect(s.biggest?.amount).toBe(100000);
  expect(s.mostVisited).toEqual({ merchant: "TACOS EL EJEMPLO", count: 2 });
  expect(s.topWeekday).toEqual({ weekday: 5, amount: 150000 });
  expect(s.creditUsed?.owed).toBe(196200 + 509900);
});

it("one exceptional purchase does not decide the weekday", () => {
  const st = withMoves(buy("2025-03-12", "ZZZ UNICA", 900000));
  const s = quickStats(st, digest(st, {}));
  expect(s.biggest?.amount).toBe(900000);
  expect(s.topWeekday).toEqual({ weekday: 5, amount: 100000 });
});

describe("forecast", () => {
  it("adds known instalments to usual spending", () => {
    const f = forecast(base, [base], {});
    expect(f).toMatchObject({ committed: 84900, recurring: 10000, usual: 100000, total: 194900, periods: 1, oneOffs: [] });
  });
  it("leaves out large one-time purchases and names them", () => {
    const st = withMoves(buy("2025-03-20", "ZZZ UNICA", 900000));
    const f = forecast(st, [st], {});
    expect(f.usual).toBe(100000);
    expect(f.oneOffs.map((l) => l.merchant)).toEqual(["ZZZ UNICA"]);
  });
  it("averages consecutive periods only", () => {
    expect(forecast(base, [base, earlier], {})).toMatchObject({ recurring: 20000, usual: 200000, periods: 2 });
    const gap = { ...earlier, periodStart: "2024-02-06", periodEnd: "2024-03-05" };
    expect(recentStatements(base, [base, gap], 3)).toHaveLength(1);
  });
});

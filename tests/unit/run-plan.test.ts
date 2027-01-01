import { describe, expect, it } from "vitest";
import { normalizePlan, planDaysLabel, planRequirement, planSummary } from "@/lib/running/plan";
import { classifyDays, type RunLike } from "@/lib/running/stats";

const run = (localDate: string): RunLike => ({ id: localDate, localDate, kind: "run", distanceM: 5000, runType: null, effort: null });
const plan = { perWeek: 3, days: [2, 4, 6] }; // Tue, Thu, Sat
const WEEK_STARTS = 1; // Monday

describe("weekly run plan", () => {
  it("normalizes input and labels days in week order", () => {
    expect(normalizePlan({ perWeek: 9, days: [6, 2, 2, 9, 4] })).toEqual({ perWeek: 7, days: [2, 4, 6] });
    expect(normalizePlan(null)).toEqual({ perWeek: 3, days: [2, 4, 6] });
    expect(planDaysLabel({ perWeek: 3, days: [1, 3, 6] }, WEEK_STARTS)).toBe("Mon · Wed · Sat");
  });

  it("counts any day toward the week and marks a planned day missed only when the week fell short", () => {
    // Week of Nov 2 (Mon): ran Mon, Wed, Sat — all three count even though Mon/Wed weren't planned.
    // Week of Nov 9: ran only Tue — short of 3, so planned Thu and Sat are missed.
    const runs = ["2026-11-02", "2026-11-04", "2026-11-07", "2026-11-10"].map(run);
    const today = "2026-11-18"; // Wednesday of the following week
    const required = planRequirement(runs, plan, WEEK_STARTS, today);
    const days = classifyDays(runs, "2026-11-02", today, today, null, required, (d) => plan.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()));
    const status = (d: string) => days.find((x) => x.date === d)?.status;
    expect(status("2026-11-03")).toBe("off"); // planned Tue, but the week was met
    expect(status("2026-11-12")).toBe("missed"); // planned Thu in a short week
    expect(status("2026-11-14")).toBe("missed"); // planned Sat in a short week
    expect(status("2026-11-13")).toBe("off"); // Friday wasn't planned
    expect(status("2026-11-17")).toBe("off"); // planned Tue this week: never missed while the week is open
    expect(status("2026-11-18")).toBe("off"); // today, not planned

    const sum = planSummary(runs, plan, WEEK_STARTS, today, "2026-11-02");
    expect(sum.weeks.map((w) => [w.start, w.runDays, w.met])).toEqual([
      ["2026-11-02", 3, true],
      ["2026-11-09", 1, false],
      ["2026-11-16", 0, false],
    ]);
    expect(sum.streak).toEqual({ current: 0, longest: 1 });
    expect(sum.thisWeek.remaining).toBe(3);
    expect(sum.nextPlanned).toBe("2026-11-19");
  });

  it("keeps the streak while the current week is still in progress", () => {
    const runs = ["2026-11-03", "2026-11-05", "2026-11-07", "2026-11-10", "2026-11-12", "2026-11-14", "2026-11-17"].map(run);
    const sum = planSummary(runs, plan, WEEK_STARTS, "2026-11-18", null);
    expect(sum.streak).toEqual({ current: 2, longest: 2 });
    expect(sum.thisWeek.runDays).toBe(1);
    expect(sum.today).toEqual({ planned: false, ran: false });
  });
});

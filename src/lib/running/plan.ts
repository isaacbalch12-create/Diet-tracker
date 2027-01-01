/**
 * Weekly running plan: run N times a week, preferably on chosen weekdays.
 * Any run day counts toward the week, planned or not, so moving a run to
 * another day never costs anything. Streaks count weeks that hit the target.
 */
import { addDays, dayOfWeek, eachDate, startOfWeek, type LocalDate } from "../time";
import type { RunLike } from "./stats";

export interface RunPlan {
  /** Run days needed each week. */
  perWeek: number;
  /** Preferred weekdays, 0 = Sunday … 6 = Saturday. */
  days: number[];
}

export const DEFAULT_RUN_PLAN: RunPlan = { perWeek: 3, days: [2, 4, 6] };

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function normalizePlan(p: Partial<RunPlan> | null | undefined): RunPlan {
  const perWeek = Math.min(7, Math.max(1, Math.round(Number(p?.perWeek ?? DEFAULT_RUN_PLAN.perWeek)) || DEFAULT_RUN_PLAN.perWeek));
  const days = [...new Set((p?.days ?? DEFAULT_RUN_PLAN.days).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  return { perWeek, days };
}

/** "Tue · Thu · Sat", in week order. */
export function planDaysLabel(plan: RunPlan, weekStartsOn: number): string {
  const order = (d: number) => (d - weekStartsOn + 7) % 7;
  return [...plan.days].sort((a, b) => order(a) - order(b)).map((d) => WEEKDAY_SHORT[d]).join(" · ");
}

function runDates(entries: RunLike[]): Set<LocalDate> {
  return new Set(entries.filter((e) => e.kind === "run").map((e) => e.localDate));
}

export interface PlanWeek {
  start: LocalDate;
  end: LocalDate;
  runDays: number;
  target: number;
  met: boolean;
  /** The week containing today. */
  current: boolean;
}

export interface PlanDay {
  date: LocalDate;
  weekday: number;
  planned: boolean;
  ran: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface PlanSummary {
  plan: RunPlan;
  daysLabel: string;
  thisWeek: PlanWeek & { days: PlanDay[]; remaining: number };
  /** Recent weeks, oldest first, the current week last. */
  weeks: PlanWeek[];
  streak: { current: number; longest: number };
  today: { planned: boolean; ran: boolean };
  /** Next planned day after today with no run yet this week (or next week's first). */
  nextPlanned: LocalDate | null;
}

/**
 * Whether a day without a run counts as missed: only a planned day in a
 * finished week that fell short of the target. Days in the current week are
 * never marked missed (there is still time to make the run up).
 */
export function planRequirement(entries: RunLike[], plan: RunPlan, weekStartsOn: number, today: LocalDate): (date: LocalDate) => boolean {
  const ran = runDates(entries);
  const thisWeek = startOfWeek(today, weekStartsOn);
  const counts = new Map<LocalDate, number>();
  for (const d of ran) {
    const w = startOfWeek(d, weekStartsOn);
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return (date) => {
    if (!plan.days.includes(dayOfWeek(date))) return false;
    const w = startOfWeek(date, weekStartsOn);
    if (w >= thisWeek) return false;
    return (counts.get(w) ?? 0) < plan.perWeek;
  };
}

export function planSummary(entries: RunLike[], plan: RunPlan, weekStartsOn: number, today: LocalDate, trackingStart: LocalDate | null, weeksBack = 12): PlanSummary {
  const ran = runDates(entries);
  const thisStart = startOfWeek(today, weekStartsOn);
  const week = (start: LocalDate): PlanWeek => {
    const end = addDays(start, 6);
    const runDays = eachDate(start, end).filter((d) => ran.has(d)).length;
    return { start, end, runDays, target: plan.perWeek, met: runDays >= plan.perWeek, current: start === thisStart };
  };
  // Streak over every week since tracking started (or the first run).
  const firstRun = [...ran].sort()[0] ?? null;
  const origin = [trackingStart, firstRun].filter((x): x is string => !!x).sort()[0] ?? today;
  const all: PlanWeek[] = [];
  for (let s = startOfWeek(origin, weekStartsOn); s <= thisStart; s = addDays(s, 7)) all.push(week(s));
  let longest = 0;
  let run = 0;
  for (const w of all) {
    if (w.met) longest = Math.max(longest, ++run);
    else if (!w.current) run = 0;
  }
  let current = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const w = all[i];
    if (w.met) current++;
    else if (w.current) continue; // this week is still in progress
    else break;
  }
  const tw = week(thisStart);
  const days: PlanDay[] = eachDate(tw.start, tw.end).map((date) => ({
    date,
    weekday: dayOfWeek(date),
    planned: plan.days.includes(dayOfWeek(date)),
    ran: ran.has(date),
    isToday: date === today,
    isFuture: date > today,
  }));
  const upcoming = days.find((d) => d.isFuture && d.planned && !d.ran)?.date ?? null;
  let nextPlanned = upcoming;
  if (!nextPlanned && plan.days.length) {
    for (let i = 1; i <= 7; i++) {
      const d = addDays(tw.end, i);
      if (plan.days.includes(dayOfWeek(d))) {
        nextPlanned = d;
        break;
      }
    }
  }
  const recent = all.slice(-weeksBack);
  return {
    plan,
    daysLabel: planDaysLabel(plan, weekStartsOn),
    thisWeek: { ...tw, days, remaining: Math.max(0, plan.perWeek - tw.runDays) },
    weeks: recent,
    streak: { current, longest },
    today: { planned: plan.days.includes(dayOfWeek(today)), ran: ran.has(today) },
    nextPlanned,
  };
}

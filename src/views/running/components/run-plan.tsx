"use client";

/** The weekly running plan: this week's days, the weekly streak, and the plan editor. */
import { Check, Flame } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button, Card, cx, Stat } from "@/components/ui";
import { api } from "@/lib/client/api";
import { useInvalidateData } from "@/lib/client/hooks";
import type { RunningJ, SettingsJ } from "@/lib/client/types";
import { fmtDistance } from "@/lib/client/units";
import { WEEKDAY_LONG, WEEKDAY_SHORT } from "@/lib/running/plan";
import type { DistanceUnit } from "@/lib/running/stats";
import { formatLocalDate } from "@/lib/time";
import { RUN_COLOR } from "./run-meta";

type Plan = RunningJ["plan"];

/** Seven chips for this week: planned days outlined, run days filled, today ringed. */
export function WeekStrip({ plan }: { plan: Plan }) {
  return (
    <ol className="grid grid-cols-7 gap-1.5" aria-label="This week">
      {plan.thisWeek.days.map((d) => {
        const label = `${WEEKDAY_LONG[d.weekday]}: ${d.ran ? "ran" : d.planned ? (d.isFuture || d.isToday ? "planned run" : "planned, no run") : "no run planned"}`;
        return (
          <li key={d.date} aria-label={label} title={label} className="flex flex-col items-center gap-1">
            <span className={cx("text-[11px] font-medium", d.isToday ? "text-fg" : "text-muted")}>{WEEKDAY_SHORT[d.weekday].slice(0, 2)}</span>
            <span
              className={cx(
                "flex size-9 items-center justify-center rounded-full text-xs font-semibold",
                d.ran ? "text-white" : d.planned ? "border-2 border-dashed" : "bg-surface-2 text-muted",
                d.isToday && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
              )}
              style={d.ran ? { background: RUN_COLOR } : d.planned ? { borderColor: RUN_COLOR, color: RUN_COLOR } : undefined}
            >
              {d.ran ? <Check className="size-4" aria-hidden /> : Number(d.date.slice(8))}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function WeeklyStreakCard({ plan }: { plan: Plan }) {
  const max = Math.max(plan.plan.perWeek, ...plan.weeks.map((w) => w.runDays), 1);
  return (
    <Card>
      <p className="text-sm font-medium text-muted">Weekly streak</p>
      <p className="mt-1 flex items-baseline gap-2">
        <span className="text-3xl font-semibold text-fg tabular">{plan.streak.current}</span>
        <span className="text-sm text-fg-2">week{plan.streak.current === 1 ? "" : "s"} in a row with {plan.plan.perWeek}+ runs</span>
      </p>
      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
        <Flame className="size-3.5" aria-hidden /> Best {plan.streak.longest} week{plan.streak.longest === 1 ? "" : "s"}
      </p>
      {plan.weeks.length > 1 && (
        <div className="mt-4 flex h-16 items-end gap-1" role="img" aria-label={`Run days per week, last ${plan.weeks.length} weeks`}>
          {plan.weeks.map((w) => (
            <div key={w.start} className="flex flex-1 flex-col items-center gap-1" title={`Week of ${formatLocalDate(w.start, { month: "short", day: "numeric" })}: ${w.runDays}/${w.target}`}>
              <div className="w-full rounded-sm" style={{ height: `${Math.max(6, (w.runDays / max) * 100)}%`, background: w.met ? RUN_COLOR : w.current ? "var(--surface-3)" : "color-mix(in srgb, var(--critical) 45%, transparent)" }} />
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">Weeks start on {WEEKDAY_LONG[plan.thisWeek.days[0]?.weekday ?? 1]}. A run on any day counts, planned or not.</p>
    </Card>
  );
}

export function WeeklyStats({ data, unit, rangeLabel }: { data: RunningJ; unit: DistanceUnit; rangeLabel: string }) {
  const t = data.totals;
  const finished = data.plan.weeks.filter((w) => !w.current);
  const hit = finished.filter((w) => w.met).length;
  return (
    <Card>
      <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Weeks on target" value={finished.length ? `${hit}/${finished.length}` : "—"} sub={`Last ${finished.length} finished weeks`} />
        <Stat label="Runs" value={String(t.runDays)} sub={rangeLabel} />
        <Stat label="Distance" value={fmtDistance(t.distanceM, unit, 1)} sub={rangeLabel} />
        <Stat label="Avg per run" value={t.avgDistanceM == null ? "—" : fmtDistance(t.avgDistanceM, unit, 2)} sub="Runs with a distance" />
        <Stat label="Avg effort" value={t.avgEffort == null ? "—" : `${t.avgEffort.toFixed(1)}/10`} sub="Perceived" />
      </div>
    </Card>
  );
}

/** Choose how many runs a week and which days you plan to run. */
export function PlanEditor({ settings, onDone }: { settings: SettingsJ; onDone: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateData();
  const [perWeek, setPerWeek] = useState(settings.runPlan?.perWeek ?? 3);
  const [days, setDays] = useState<number[]>(settings.runPlan?.days ?? [2, 4, 6]);
  const [busy, setBusy] = useState(false);
  const order = Array.from({ length: 7 }, (_, i) => (settings.weekStartsOn + i) % 7);
  const toggle = (d: number) => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]));
  const save = async () => {
    setBusy(true);
    try {
      await api.patch("/api/settings", { runPlan: { perWeek, days } });
      await invalidate();
      toast.success("Running plan saved");
      onDone();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-2 text-sm font-medium text-fg">Runs per week</p>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Runs per week">
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={perWeek === n} onClick={() => setPerWeek(n)} className={cx("size-11 rounded-lg border text-sm font-semibold", perWeek === n ? "border-accent bg-accent text-accent-fg" : "border-line-strong text-fg hover:bg-surface-2")}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1 text-sm font-medium text-fg">Planned days</p>
        <p className="mb-2 text-xs text-muted">Change them any time. A run on another day still counts toward the week.</p>
        <div className="grid grid-cols-7 gap-1.5">
          {order.map((d) => (
            <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => toggle(d)} className={cx("h-11 rounded-lg border text-sm font-medium", days.includes(d) ? "border-transparent text-white" : "border-line-strong text-fg hover:bg-surface-2")} style={days.includes(d) ? { background: RUN_COLOR } : undefined}>
              {WEEKDAY_SHORT[d]}
            </button>
          ))}
        </div>
        {days.length > 0 && days.length !== perWeek && (
          <p className="mt-2 text-xs text-warning-text">
            {days.length} planned day{days.length === 1 ? "" : "s"} for {perWeek} run{perWeek === 1 ? "" : "s"} a week.
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={save} loading={busy}>
          Save plan
        </Button>
      </div>
    </div>
  );
}

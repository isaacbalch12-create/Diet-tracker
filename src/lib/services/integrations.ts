/**
 * Saved state for the Claude connector features: Google Calendar ticks and
 * Strava run imports. The connector calls themselves happen in the page
 * (see lib/client/connectors.ts); this only stores what they produced.
 */
import { and, eq, isNull, like, not, or } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db";
import { runEntries, settings, type Integrations, type Settings } from "../db/schema";
import { addDays, type LocalDate } from "../time";
import { localDateSchema } from "../validation";
import { createRun } from "./running";

export const integrationsPatchSchema = z.object({
  calendar: z.object({ enabled: z.boolean() }).optional(),
  strava: z.object({ enabled: z.boolean() }).optional(),
});

export const calendarCheckSchema = z.object({
  eventId: z.string().min(1).max(1024),
  date: localDateSchema,
  checked: z.boolean(),
});

export const stravaImportSchema = z.object({
  activities: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        date: localDateSchema,
        distanceM: z.number().min(0).max(500_000).nullable(),
        name: z.string().max(200).nullable(),
        sportType: z.string().max(40).nullable(),
      }),
    )
    .max(200),
});

async function save(db: Db, next: Integrations): Promise<Integrations> {
  await db.update(settings).set({ integrations: next, updatedAt: new Date() }).where(eq(settings.id, 1));
  return next;
}

export async function patchIntegrations(db: Db, s: Settings, input: z.infer<typeof integrationsPatchSchema>): Promise<Integrations> {
  const cur = s.integrations ?? {};
  return save(db, {
    ...cur,
    ...(input.calendar ? { calendar: { ...cur.calendar, enabled: input.calendar.enabled } } : {}),
    ...(input.strava ? { strava: { ...cur.strava, enabled: input.strava.enabled } } : {}),
  });
}

export async function setCalendarCheck(db: Db, s: Settings, input: z.infer<typeof calendarCheckSchema>, today: LocalDate): Promise<Integrations> {
  const cur = s.integrations ?? {};
  const cutoff = addDays(today, -60);
  const checks = Object.fromEntries(Object.entries(cur.calendarChecks ?? {}).filter(([, d]) => d >= cutoff));
  if (input.checked) checks[input.eventId] = input.date;
  else delete checks[input.eventId];
  return save(db, { ...cur, calendarChecks: checks });
}

const IMPORTED_KEEP = 500;

function runTypeFor(sportType: string | null, types: string[]): string | null {
  const pick = (want: string) => types.find((t) => t.toLowerCase() === want.toLowerCase()) ?? null;
  if (!sportType) return null;
  if (/trail/i.test(sportType)) return pick("Trail");
  if (/virtual|treadmill/i.test(sportType)) return pick("Treadmill");
  return null;
}

/**
 * Add Strava runs as run entries. Each activity is imported once (deleting the
 * entry later does not bring it back), and a day that already has a run you
 * logged yourself is left alone so the same run is not counted twice.
 */
export async function importStravaRuns(db: Db, s: Settings, input: z.infer<typeof stravaImportSchema>, today: LocalDate) {
  const cur = s.integrations ?? {};
  const seen = new Set(cur.strava?.imported ?? []);
  let created = 0;
  let alreadyLogged = 0;
  const done: string[] = [];
  for (const a of [...input.activities].sort((x, y) => x.date.localeCompare(y.date))) {
    if (seen.has(a.id)) continue;
    if (a.date > addDays(today, 1)) continue;
    const manual = await db
      .select({ id: runEntries.id })
      .from(runEntries)
      .where(and(eq(runEntries.localDate, a.date), eq(runEntries.kind, "run"), or(isNull(runEntries.clientRequestId), not(like(runEntries.clientRequestId, "strava:%")))));
    if (manual.length) {
      alreadyLogged++;
      done.push(a.id);
      continue;
    }
    const km = a.distanceM != null && a.distanceM > 0 ? a.distanceM / 1000 : null;
    const distance = km == null ? null : s.distanceUnit === "mi" ? { value: Math.round((km / 1.609344) * 100) / 100, unit: "mi" as const } : { value: Math.round(km * 100) / 100, unit: "km" as const };
    const r = await createRun(db, { clientRequestId: `strava:${a.id}`, localDate: a.date, distance, runType: runTypeFor(a.sportType, s.runTypes), effort: null, notes: a.name ? `Strava: ${a.name}` : "From Strava" }, today);
    if (r.created) created++;
    done.push(a.id);
  }
  const imported = [...(cur.strava?.imported ?? []), ...done].slice(-IMPORTED_KEEP);
  const next = await save(db, { ...cur, strava: { enabled: true, lastSyncAt: new Date().toISOString(), imported } });
  return { created, alreadyLogged, integrations: next };
}


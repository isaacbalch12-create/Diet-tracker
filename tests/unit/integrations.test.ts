import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb, type Db } from "@/lib/db";
import type { Settings } from "@/lib/db/schema";
import { importStravaRuns, patchIntegrations, setCalendarCheck, stravaImportSchema } from "@/lib/services/integrations";
import { createRun, deleteRunEntry, listRuns, runInputSchema } from "@/lib/services/running";
import { getSettings, updateSettings } from "@/lib/services/settings";

let db: Db;
let s: Settings;
const TODAY = "2026-11-02";

beforeEach(async () => {
  db = await createMemoryDb();
  s = await updateSettings(db, { timezone: "America/New_York", distanceUnit: "mi", weekStartsOn: 1, onboarded: true });
});

const activity = (id: string, date: string, distanceM: number | null = 5000, sportType = "Run") => ({ id, date, distanceM, name: `Run ${id}`, sportType });

describe("Strava import", () => {
  it("adds each run once, in your distance unit, and skips days you already logged yourself", async () => {
    await createRun(db, runInputSchema.parse({ localDate: "2026-10-31", distance: { value: 2, unit: "mi" } }), TODAY);
    const input = stravaImportSchema.parse({ activities: [activity("11", "2026-10-29", 8046.72, "TrailRun"), activity("12", "2026-10-31"), activity("13", "2026-11-01", null)] });
    const first = await importStravaRuns(db, s, input, TODAY);
    expect(first).toMatchObject({ created: 2, alreadyLogged: 1 });
    const runs = await listRuns(db, {});
    const strava = runs.filter((r) => r.clientRequestId?.startsWith("strava:"));
    expect(strava.map((r) => [r.localDate, r.inputDistance, r.inputUnit])).toEqual([
      ["2026-10-29", 5, "mi"],
      ["2026-11-01", null, null],
    ]);
    expect(strava[0]).toMatchObject({ runType: "Trail", notes: "Strava: Run 11" });
    s = await getSettings(db);
    expect(s.integrations.strava).toMatchObject({ enabled: true, imported: ["11", "12", "13"] });

    // Syncing again changes nothing, even after deleting an imported run.
    await deleteRunEntry(db, strava[1].id);
    const again = await importStravaRuns(db, s, input, TODAY);
    expect(again).toMatchObject({ created: 0, alreadyLogged: 0 });
    expect((await listRuns(db, {})).length).toBe(2);
  });

  it("can be turned off without losing what was imported", async () => {
    await importStravaRuns(db, s, stravaImportSchema.parse({ activities: [activity("21", "2026-11-01")] }), TODAY);
    s = await getSettings(db);
    await patchIntegrations(db, s, { strava: { enabled: false } });
    s = await getSettings(db);
    expect(s.integrations.strava).toMatchObject({ enabled: false, imported: ["21"] });
    expect((await listRuns(db, {})).length).toBe(1);
  });
});

describe("Google Calendar ticks", () => {
  it("saves and clears ticks, and drops ones older than 60 days", async () => {
    await db.update((await import("@/lib/db/schema")).settings).set({ integrations: { calendarChecks: { old: "2026-08-01", keep: "2026-10-30" } } });
    s = await getSettings(db);
    await setCalendarCheck(db, s, { eventId: "evt1", date: TODAY, checked: true }, TODAY);
    s = await getSettings(db);
    expect(s.integrations.calendarChecks).toEqual({ keep: "2026-10-30", evt1: TODAY });
    await setCalendarCheck(db, s, { eventId: "evt1", date: TODAY, checked: false }, TODAY);
    expect((await getSettings(db)).integrations.calendarChecks).toEqual({ keep: "2026-10-30" });
  });
});

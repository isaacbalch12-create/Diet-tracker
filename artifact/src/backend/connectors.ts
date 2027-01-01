/**
 * Google Calendar and Strava through the viewer's Claude connectors (the
 * artifact `mcp` capability). Installs the app's connector bridge when the
 * capability is available; otherwise those features stay hidden.
 *
 * Google Calendar's list_events answer was checked against a real call
 * (events[] with id, summary, start.dateTime|date, status, eventType,
 * htmlLink, recurringEventId). Strava's list_activities could not be
 * observed, so its input is chosen from the tool's described schema and its
 * answer is read defensively (Strava API activity fields).
 */
import { ConnectorError, setConnectorBridge, type CalendarItem, type StravaFetch, type StravaRun } from "../../../src/lib/client/connectors";
import { addDays, type LocalDate } from "../../../src/lib/time";
import { caps, type McpNs, type McpResult } from "../runtime";

const CALENDAR = "Google Calendar";
const STRAVA = "Strava";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function toConnectorError(e: unknown): ConnectorError {
  if (e instanceof ConnectorError) return e;
  if (isObj(e) && typeof e.code === "string") return new ConnectorError(e.code, typeof e.message === "string" ? e.message : e.code, e.retryable === true);
  return new ConnectorError("unknown", e instanceof Error ? e.message : String(e));
}

/** Every JSON value in a result: payload/structuredContent plus each text block. */
function jsonValues(r: McpResult): unknown[] {
  const out: unknown[] = [];
  if (r.structuredContent !== undefined) out.push(r.structuredContent);
  else if (r.payload !== undefined && typeof r.payload !== "string") out.push(r.payload);
  for (const b of r.content ?? []) {
    if (b.type !== "text" || !b.text) continue;
    try {
      out.push(JSON.parse(b.text));
    } catch {
      /* not JSON */
    }
  }
  return out;
}

/** Objects inside a value: an array of them, or an object holding one under a list key. */
function listItems(v: unknown, keys: string[]): Obj[] {
  if (Array.isArray(v)) return v.filter(isObj);
  if (!isObj(v)) return [];
  for (const k of keys) if (Array.isArray(v[k])) return (v[k] as unknown[]).filter(isObj);
  return [v];
}

// ---------------------------------------------------------------------------
// Google Calendar

function dayInput(date: LocalDate) {
  return { startTime: `${date}T00:00:00`, endTime: `${addDays(date, 1)}T00:00:00`, orderBy: "startTime", pageSize: 100 };
}

/** One-off events of the day, as checklist items. Repeating events (classes) are left out. */
function calendarItems(r: McpResult): CalendarItem[] {
  const seen = new Set<string>();
  const items: CalendarItem[] = [];
  for (const v of jsonValues(r)) {
    for (const e of listItems(v, ["events", "items"])) {
      const id = typeof e.id === "string" ? e.id : null;
      if (!id || seen.has(id)) continue;
      if (e.status === "cancelled") continue;
      if (e.recurringEventId || (Array.isArray(e.recurrence) && e.recurrence.length)) continue;
      if (typeof e.eventType === "string" && !["DEFAULT", "FROM_GMAIL", "EVENT_TYPE_UNSPECIFIED"].includes(e.eventType)) continue;
      const start = isObj(e.start) ? e.start : {};
      const startText = typeof start.dateTime === "string" ? start.dateTime : typeof start.date === "string" ? start.date : null;
      if (!startText) continue;
      seen.add(id);
      const link = typeof e.htmlLink === "string" && e.htmlLink.startsWith("https://") ? e.htmlLink : null;
      items.push({ id, title: typeof e.summary === "string" && e.summary.trim() ? e.summary.trim() : "(No title)", start: startText, allDay: typeof start.dateTime !== "string", link });
    }
  }
  // All-day items first, then by start time.
  return items.sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
}

function calendarBridge(mcp: McpNs) {
  return {
    async connect(date: LocalDate) {
      try {
        return calendarItems(await mcp.callTool(CALENDAR, "list_events", dayInput(date)));
      } catch (e) {
        throw toConnectorError(e);
      }
    },
    watchDay(date: LocalDate, onItems: (items: CalendarItem[], storedAt: number | null) => void, onError: (e: ConnectorError) => void) {
      return mcp.watchTool(
        CALENDAR,
        "list_events",
        dayInput(date),
        (ev) => {
          if (ev.type === "data") onItems(calendarItems(ev.result), ev.result.cache?.storedAt ?? null);
          else onError(toConnectorError(ev.error));
        },
        { refetchInterval: 10 * 60 * 1000 },
      );
    },
  };
}

// ---------------------------------------------------------------------------
// Strava

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Distance in meters from the usual field names (Strava's own `distance` is meters). */
function distanceMeters(a: Obj): number | null {
  const m = num(a.distance) ?? num(a.distance_m) ?? num(a.distance_meters) ?? num(a.distanceMeters);
  if (m != null) return m;
  const km = num(a.distance_km) ?? num(a.distanceKm);
  if (km != null) return km * 1000;
  const mi = num(a.distance_mi) ?? num(a.distance_miles) ?? num(a.distanceMiles);
  if (mi != null) return mi * 1609.344;
  if (typeof a.distance === "string") {
    const match = a.distance.trim().match(/^([\d.,]+)\s*(km|mi|m)\b/i);
    if (match) {
      const value = Number(match[1].replace(",", ""));
      const unit = match[2].toLowerCase();
      return unit === "km" ? value * 1000 : unit === "mi" ? value * 1609.344 : value;
    }
  }
  return null;
}

/** The day the activity started, in the athlete's local time when given. */
function localDate(a: Obj): LocalDate | null {
  const local = a.start_date_local ?? a.startDateLocal;
  if (typeof local === "string" && /^\d{4}-\d{2}-\d{2}/.test(local)) return local.slice(0, 10);
  const utc = a.start_date ?? a.startDate ?? a.date;
  if (typeof utc === "string") {
    const d = new Date(utc);
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString("en-CA");
  }
  return null;
}

function stravaRuns(r: McpResult): StravaFetch {
  const runs: StravaRun[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const v of jsonValues(r)) {
    for (const a of listItems(v, ["activities", "data", "items", "results"])) {
      const rawId = a.id ?? a.activity_id ?? a.activityId;
      const id = typeof rawId === "number" || typeof rawId === "string" ? String(rawId) : null;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const sport = a.sport_type ?? a.sportType ?? a.type ?? a.activity_type;
      const sportType = typeof sport === "string" ? sport : null;
      const date = localDate(a);
      if (!sportType || !/run/i.test(sportType) || !date) {
        skipped++;
        continue;
      }
      runs.push({ id, date, distanceM: distanceMeters(a), name: typeof a.name === "string" ? a.name.slice(0, 200) : null, sportType: sportType.slice(0, 40) });
    }
  }
  return { runs, skipped };
}

/** Input for list_activities, from the arguments the tool says it takes. */
async function stravaInput(mcp: McpNs, since: string | null): Promise<Obj> {
  const from = since ? new Date(new Date(since).getTime() - 3 * 86_400_000) : new Date(Date.now() - 60 * 86_400_000);
  let props: Obj = {};
  try {
    const d = await mcp.describeTool(STRAVA, "list_activities");
    const schema = isObj(d.inputSchema) ? d.inputSchema : {};
    props = isObj(schema.properties) ? schema.properties : {};
  } catch {
    return {};
  }
  const input: Obj = {};
  const typeOf = (k: string) => (isObj(props[k]) ? (props[k] as Obj).type : undefined);
  for (const k of ["after", "after_date", "start_date", "since"]) {
    if (!(k in props)) continue;
    input[k] = typeOf(k) === "string" ? from.toISOString() : Math.floor(from.getTime() / 1000);
    break;
  }
  for (const k of ["per_page", "perPage", "limit", "page_size"]) {
    if (k in props) {
      input[k] = 100;
      break;
    }
  }
  return input;
}

function stravaBridge(mcp: McpNs) {
  return {
    async fetchRuns(since: string | null) {
      try {
        const input = await stravaInput(mcp, since);
        return stravaRuns(await mcp.callTool(STRAVA, "list_activities", input));
      } catch (e) {
        throw toConnectorError(e);
      }
    },
  };
}

export function installConnectors(): void {
  const mcp = caps.mcp;
  if (!mcp) return;
  setConnectorBridge({ calendar: calendarBridge(mcp), strava: stravaBridge(mcp) });
}

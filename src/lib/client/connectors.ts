/**
 * Bridge to the user's Claude connectors (Google Calendar, Strava). Only the
 * Claude artifact build installs one; elsewhere every feature that needs it
 * stays hidden.
 */
import type { LocalDate } from "../time";

export interface CalendarItem {
  id: string;
  title: string;
  /** ISO date-time, or a YYYY-MM-DD date for all-day items. */
  start: string;
  allDay: boolean;
  /** Link to the event in Google Calendar (https only), when given. */
  link: string | null;
}

export interface StravaRun {
  id: string;
  /** Local date the activity started on. */
  date: LocalDate;
  distanceM: number | null;
  name: string | null;
  sportType: string | null;
}

export interface StravaFetch {
  runs: StravaRun[];
  /** Activities that were not runs (rides, walks, …) or could not be read. */
  skipped: number;
}

/** Failure from a connector call: `code` is the connector error code (e.g. server_not_connected). */
export class ConnectorError extends Error {
  constructor(
    public code: string,
    message: string,
    public retryable = false,
  ) {
    super(message);
  }
}

export interface ConnectorBridge {
  calendar?: {
    /** A one-off read that may ask the viewer for permission (use behind a click). */
    connect(date: LocalDate): Promise<CalendarItem[]>;
    /** Keep one day's items current; never asks for permission. Returns an unsubscribe. */
    watchDay(date: LocalDate, onItems: (items: CalendarItem[], storedAt: number | null) => void, onError: (e: ConnectorError) => void): () => void;
  };
  strava?: {
    /** Recent activities since `since` (ISO), runs only. May ask for permission the first time. */
    fetchRuns(since: string | null): Promise<StravaFetch>;
  };
}

let bridge: ConnectorBridge = {};

export function setConnectorBridge(b: ConnectorBridge): void {
  bridge = b;
}

export function connectors(): ConnectorBridge {
  return bridge;
}

/** What to tell the user for a connector failure, by code. */
export function connectorMessage(service: "Google Calendar" | "Strava", e: unknown): { text: string; canRetry: boolean } {
  const code = e instanceof ConnectorError ? e.code : "";
  switch (code) {
    case "server_not_connected":
    case "server_not_found":
      return { text: `${service} isn't connected to your Claude account. Add it in claude.ai under Settings → Connectors, then try again.`, canRetry: true };
    case "needs_reauth":
      return { text: `${service} needs to be reconnected. Open claude.ai Settings → Connectors and reconnect it.`, canRetry: true };
    case "approval_required":
    case "consent_required":
    case "not_granted":
      return { text: `Momentum needs your permission to use ${service}. Tap Connect and allow it.`, canRetry: true };
    case "selection_required":
      return { text: `Choose which ${service} account to use when Claude asks, then try again.`, canRetry: true };
    case "not_in_manifest":
    case "capability_disabled":
    case "capability_removed":
      return { text: `This version of Momentum can't use ${service}.`, canRetry: false };
    case "blocked_by_policy":
      return { text: `Your organization doesn't allow ${service} here.`, canRetry: false };
    case "rate_limited":
      return { text: `${service} is busy. Try again in a minute.`, canRetry: true };
    case "server_unavailable":
    case "upstream_error":
      return { text: `Couldn't reach ${service} just now. Try again.`, canRetry: true };
    default:
      return { text: e instanceof Error && e.message ? `${service}: ${e.message}` : `Something went wrong with ${service}.`, canRetry: true };
  }
}

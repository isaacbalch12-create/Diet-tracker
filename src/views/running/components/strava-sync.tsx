"use client";

/**
 * Strava sync through Claude's Strava connector. Shown only in the Claude
 * artifact build. Once connected it syncs when the Running page opens (at most
 * every 30 minutes) and on demand.
 */
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { timeAgo } from "@/components/kit";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { api } from "@/lib/client/api";
import { connectorMessage, connectors } from "@/lib/client/connectors";
import { useInvalidateData } from "@/lib/client/hooks";
import type { SettingsJ } from "@/lib/client/types";

const AUTO_SYNC_MS = 30 * 60 * 1000;

type ImportResult = { created: number; alreadyLogged: number };

async function importFromStrava(strava: NonNullable<ReturnType<typeof connectors>["strava"]>, since: string | null): Promise<ImportResult> {
  const got = await strava.fetchRuns(since);
  return api.post<ImportResult>("/api/integrations/strava", { activities: got.runs });
}

function summary(res: ImportResult): string {
  const parts = [res.created ? `Added ${res.created} run${res.created === 1 ? "" : "s"} from Strava` : "No new Strava runs"];
  if (res.alreadyLogged) parts.push(`${res.alreadyLogged} already logged by you`);
  return parts.join(" · ");
}

export function StravaSync({ settings }: { settings: SettingsJ }) {
  const strava = connectors().strava;
  const toast = useToast();
  const qc = useQueryClient();
  const invalidateData = useInvalidateData();
  // Strava state (last sync, on/off) lives in settings, which the data refresh doesn't cover.
  const invalidate = () => Promise.all([invalidateData(), qc.invalidateQueries({ queryKey: ["settings"] })]);
  const state = settings.integrations?.strava;
  const enabled = !!state?.enabled;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const autoTried = useRef(false);

  const sync = async (quiet: boolean) => {
    if (!strava) return;
    setBusy(true);
    setProblem(null);
    try {
      const res = await importFromStrava(strava, state?.lastSyncAt ?? null);
      await invalidate();
      if (!quiet || res.created) toast.success(summary(res));
    } catch (e) {
      const m = connectorMessage("Strava", e);
      setProblem(m.text);
      if (!quiet) toast.error(new Error(m.text));
    } finally {
      setBusy(false);
    }
  };

  // Sync once when the page opens, if the last sync is old enough.
  useEffect(() => {
    if (!strava || !enabled || autoTried.current) return;
    const since = state?.lastSyncAt ?? null;
    if (Date.now() - (since ? new Date(since).getTime() : 0) < AUTO_SYNC_MS) return;
    let live = true;
    const t = setTimeout(() => {
      autoTried.current = true;
      setBusy(true);
      importFromStrava(strava, since)
        .then(async (res) => {
          await Promise.all([invalidateData(), qc.invalidateQueries({ queryKey: ["settings"] })]);
          if (res.created) toast.success(summary(res));
        })
        .catch((e) => live && setProblem(connectorMessage("Strava", e).text))
        .finally(() => live && setBusy(false));
    }, 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [strava, enabled, state?.lastSyncAt, invalidateData, qc, toast]);

  if (!strava) return null;

  const disconnect = async () => {
    await api.patch("/api/integrations", { strava: { enabled: false } });
    await invalidate();
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" variant="secondary" loading={busy} onClick={() => sync(false)}>
          <RefreshCw className="size-4" aria-hidden /> {enabled ? "Sync Strava" : "Connect Strava"}
        </Button>
        {enabled && (
          <button type="button" onClick={disconnect} className="text-xs text-muted hover:text-fg">
            Turn off
          </button>
        )}
      </div>
      {enabled && state?.lastSyncAt && !problem && <p className="text-xs text-muted">Strava synced {timeAgo(state.lastSyncAt)}</p>}
      {problem && <p className="max-w-md text-xs text-critical">{problem}</p>}
    </div>
  );
}

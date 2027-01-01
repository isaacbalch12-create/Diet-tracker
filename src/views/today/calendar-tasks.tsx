"use client";

/**
 * Today's tasks from Google Calendar: one-off events (assignments,
 * scholarships, applications…) as a checklist. Repeating events such as a class
 * schedule are left out. Only shown where the Claude connector bridge exists.
 */
import { useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Check, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { Button, Card, CardTitle, cx } from "@/components/ui";
import { api } from "@/lib/client/api";
import { connectorMessage, connectors, type CalendarItem, type ConnectorError } from "@/lib/client/connectors";
import { useInvalidateData } from "@/lib/client/hooks";
import type { SettingsJ } from "@/lib/client/types";

function timeLabel(item: CalendarItem, timezone: string): string {
  if (item.allDay) return "All day";
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(new Date(item.start));
  } catch {
    return "";
  }
}

export function CalendarTasks({ date, settings }: { date: string; settings: SettingsJ }) {
  const cal = connectors().calendar;
  const toast = useToast();
  const qc = useQueryClient();
  const invalidate = useInvalidateData();
  // Connector state lives in settings, which the data refresh doesn't cover.
  const refresh = () => Promise.all([invalidate(), qc.invalidateQueries({ queryKey: ["settings"] })]);
  const enabled = !!settings.integrations?.calendar?.enabled;
  const [items, setItems] = useState<CalendarItem[] | null>(null);
  const [error, setError] = useState<ConnectorError | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  // Ticks waiting for the server, layered over the saved ones.
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const saved = settings.integrations?.calendarChecks ?? {};
  const isChecked = (id: string) => pending[id] ?? !!saved[id];

  useEffect(() => {
    if (!cal || !enabled) return;
    return cal.watchDay(
      date,
      (next) => {
        setItems(next);
        setError(null);
      },
      (e) => setError(e),
    );
  }, [cal, enabled, date, reload]);

  if (!cal) return null;

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const first = await cal.connect(date);
      setItems(first);
      if (!enabled) {
        await api.patch("/api/integrations", { calendar: { enabled: true } });
        await refresh();
      } else setReload((n) => n + 1);
    } catch (e) {
      setError(e as ConnectorError);
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (item: CalendarItem) => {
    const checked = !isChecked(item.id);
    setPending((p) => ({ ...p, [item.id]: checked }));
    try {
      await api.post("/api/integrations/calendar-check", { eventId: item.id, date, checked });
      await qc.invalidateQueries({ queryKey: ["settings"] });
    } catch (err) {
      toast.error(err);
    } finally {
      setPending(({ [item.id]: _drop, ...rest }) => {
        void _drop;
        return rest;
      });
    }
  };

  const disconnect = async () => {
    await api.patch("/api/integrations", { calendar: { enabled: false } });
    setItems(null);
    await refresh();
  };

  const msg = error ? connectorMessage("Google Calendar", error) : null;
  const done = items ? items.filter((i) => isChecked(i.id)).length : 0;

  return (
    <Card>
      <CardTitle
        sub={enabled ? "One-off items from Google Calendar. Repeating events like classes are left out." : undefined}
        action={
          enabled && items ? (
            <span className="whitespace-nowrap text-xs text-muted tabular">
              {done}/{items.length} done
            </span>
          ) : undefined
        }
      >
        Today&apos;s tasks
      </CardTitle>
      {!enabled && !items ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-fg-2">Show the assignments, applications and other one-off things in your Google Calendar as a checklist for the day. Repeating events like your class schedule are left out.</p>
          <Button onClick={connect} loading={busy}>
            <CalendarCheck className="size-4" aria-hidden /> Connect Google Calendar
          </Button>
          {msg && <p className="text-sm text-critical">{msg.text}</p>}
        </div>
      ) : msg && !items ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-critical">{msg.text}</p>
          {msg.canRetry && (
            <Button size="sm" variant="secondary" onClick={connect} loading={busy}>
              <RefreshCw className="size-4" aria-hidden /> Try again
            </Button>
          )}
        </div>
      ) : !items ? (
        <p className="text-sm text-muted">Loading your calendar…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">Nothing due today in your calendar.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => {
            const isDone = isChecked(item.id);
            return (
              <li key={item.id} className="flex min-h-11 items-center gap-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  aria-label={`${item.title} ${isDone ? "done" : "not done"}`}
                  onClick={() => toggle(item)}
                  className={cx("flex size-7 shrink-0 items-center justify-center rounded-md border", isDone ? "border-good bg-good text-white" : "border-line-strong bg-surface hover:bg-surface-2")}
                >
                  {isDone && <Check className="size-4" aria-hidden />}
                </button>
                <span className={cx("min-w-0 flex-1 text-sm", isDone ? "text-muted line-through" : "text-fg")}>{item.title}</span>
                <span className="shrink-0 text-xs text-muted tabular">{timeLabel(item, settings.timezone)}</span>
                {item.link && (
                  <a href={item.link} target="_blank" rel="noreferrer noopener" aria-label={`Open ${item.title} in Google Calendar`} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-2 hover:bg-surface-2">
                    <ExternalLink className="size-4" aria-hidden />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {msg && items && <p className="mt-2 text-xs text-warning-text">{msg.text} Showing the last list loaded.</p>}
      {enabled && (
        <div className="mt-3 flex justify-end border-t border-line pt-2">
          <button type="button" onClick={disconnect} className="text-xs text-muted hover:text-fg">
            Stop showing calendar tasks
          </button>
        </div>
      )}
    </Card>
  );
}

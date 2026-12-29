"use client";

import { useQueryClient } from "@tanstack/react-query";
import { FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Button, Card, CardTitle } from "@/components/ui";

interface Result {
  status: "ok" | "partial" | "error";
  format: string;
  accepted: number;
  days: string[];
  ignored: { item: string; reason: string }[];
}

/** Upload a health export (Health Auto Export JSON or this app's own JSON format). */
export function HealthFileImport({ title = "Import a health export file", sub }: { title?: string; sub?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const run = async (file: File) => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/vitals/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: await file.text() });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Import failed");
      setResult(data);
      await qc.invalidateQueries();
      toast.success(`Imported ${data.accepted} values`);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardTitle sub={sub ?? "Choose a JSON export from Health Auto Export (iPhone) or a file in this app's own format. Importing the same days again replaces them, so nothing is counted twice."}>{title}</CardTitle>
      <Button variant="secondary" onClick={() => ref.current?.click()} loading={busy}>
        <FileUp className="size-4" aria-hidden /> Choose file…
      </Button>
      <input ref={ref} type="file" accept="application/json,.json" className="hidden" aria-label="Health export file" onChange={(e) => e.target.files?.[0] && run(e.target.files[0]).finally(() => (e.target.value = ""))} />
      {result && (
        <div className="mt-3 rounded-lg bg-surface-2 p-3 text-sm text-fg-2" role="status">
          <p className="font-medium text-fg">
            {result.accepted} values imported{result.days.length ? ` for ${result.days.length} day${result.days.length === 1 ? "" : "s"}` : ""} ({result.format}).
          </p>
          {result.ignored.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {result.ignored.slice(0, 8).map((i, n) => (
                <li key={n}>
                  {i.item}: {i.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

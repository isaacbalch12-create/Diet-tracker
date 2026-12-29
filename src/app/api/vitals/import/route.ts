import { route } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { fileImportConnection, ingestHealth } from "@/lib/services/health";

/**
 * Import a health export file chosen in the app (the same JSON formats the
 * phone sync accepts: this app's own format or Health Auto Export). Recorded
 * under a "File import" connection so the sync log shows what was accepted.
 */
export const POST = route(async (req, { db, settings, today }) => {
  const text = await req.text();
  if (text.length > 20_000_000) throw new AppError(413, "too_large", "That file is over 20 MB. Export fewer days at a time.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError(400, "invalid_json", "That file isn't JSON. Export from Health Auto Export as JSON, or use this app's JSON format.");
  }
  const conn = await fileImportConnection(db);
  return ingestHealth(db, conn, body, settings, today);
});

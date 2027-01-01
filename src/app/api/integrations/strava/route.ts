import { readJson, route } from "@/lib/api";
import { importStravaRuns, stravaImportSchema } from "@/lib/services/integrations";

export const POST = route(async (req, { db, settings, today }) => importStravaRuns(db, settings, await readJson(req, stravaImportSchema), today));

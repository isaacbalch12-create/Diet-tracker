import { readJson, route } from "@/lib/api";
import { integrationsPatchSchema, patchIntegrations } from "@/lib/services/integrations";

export const PATCH = route(async (req, { db, settings }) => ({ integrations: await patchIntegrations(db, settings, await readJson(req, integrationsPatchSchema)) }));

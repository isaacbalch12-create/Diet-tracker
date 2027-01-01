import { readJson, route } from "@/lib/api";
import { calendarCheckSchema, setCalendarCheck } from "@/lib/services/integrations";

export const POST = route(async (req, { db, settings, today }) => ({ integrations: await setCalendarCheck(db, settings, await readJson(req, calendarCheckSchema), today) }));

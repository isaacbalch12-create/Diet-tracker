// Calendar tasks, Strava sync, daily habits, weekly runs and no-zoom fields,
// on an iPhone-sized screen with the fake Claude runtime.
import { chromium, devices } from "playwright";
const url = process.argv[2] ?? "http://localhost:4400/";
const out = process.argv[3] ?? "/tmp";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"], timezoneId: "America/New_York" });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript({ path: new URL("./fake-claude.js", import.meta.url).pathname });
await page.addInitScript(() => {
  window.__fakeSample = async () => "{}";
  window.__fakeMcpSchemas = { "Strava/list_activities": { type: "object", properties: { after: { type: "integer" }, per_page: { type: "integer" } } } };
  window.__fakeMcp = async (server, tool, input) => {
    if (server === "Google Calendar" && tool === "list_events") {
      const day = input.startTime.slice(0, 10);
      const ev = (id, summary, extra) => ({ id, summary, status: "confirmed", eventType: "DEFAULT", htmlLink: `https://www.google.com/calendar/event?eid=${id}`, start: { dateTime: `${day}T10:00:00-05:00` }, end: { dateTime: `${day}T11:00:00-05:00` }, ...extra });
      return {
        events: [
          ev("essay1", "Scholarship essay draft"),
          ev("class1", "Calculus class", { recurringEventId: "class" }),
          ev("gone1", "Cancelled thing", { status: "cancelled" }),
          ev("app1", "College application", { start: { date: day }, end: { date: day } }),
        ],
      };
    }
    if (server === "Strava" && tool === "list_activities") {
      const d = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
      return [
        { id: 9001, name: "Morning Run", sport_type: "Run", distance: 5000, start_date_local: `${d(1)}T07:00:00Z` },
        { id: 9002, name: "Bike", sport_type: "Ride", distance: 20000, start_date_local: `${d(2)}T07:00:00Z` },
        { id: 9003, name: "Trail", sport_type: "TrailRun", distance: 8046.72, start_date_local: `${d(3)}T07:00:00Z` },
      ];
    }
    throw { code: "tool_error", message: "unexpected" };
  };
});
const api = (method, path, body) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }, [method, path, body]);
// Wait until the app has saved to (fake) Claude storage, so a reload keeps the change.
const waitSaved = async () => {
  await page.waitForTimeout(1000);
  await page.getByText("Saving…").waitFor({ state: "hidden", timeout: 30000 });
};
const check = (label, ok) => { console.log(`${ok ? "PASS" : "FAIL"} ${label}`); if (!ok) process.exitCode = 1; };

await page.goto(url);
await page.locator("h1").first().waitFor({ timeout: 90000 });
await api("PATCH", "/api/settings", { onboarded: true, timezone: "America/New_York" });
await waitSaved();
// Open Today (the first render can still show the welcome screen while settings load).
const gotoToday = async () => {
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => { location.hash = "#m"; });
    const ok = await page.getByRole("heading", { name: "Today", exact: true }).waitFor({ state: "attached", timeout: 8000 }).then(() => true, () => false);
    if (ok && !page.url().includes("welcome")) return;
    await page.waitForTimeout(1500);
  }
  throw new Error(`Today did not open: ${page.url()}`);
};
await page.reload();
await page.locator("h1").first().waitFor({ state: "attached", timeout: 90000 });
await gotoToday();

// Calendar: a failure first explains what to do, then connecting lists only one-off items.
const tasks = page.locator("section", { has: page.getByText("Today's tasks") });
await tasks.waitFor({ timeout: 20000 });
await page.evaluate(() => { window.__fakeMcpFail = "server_not_connected"; });
await tasks.getByRole("button", { name: /Connect Google Calendar/ }).click();
await tasks.getByText(/isn't connected to your Claude account/).waitFor({ timeout: 10000 });
check("calendar: not-connected message", true);
await page.evaluate(() => { window.__fakeMcpFail = null; });
await tasks.getByRole("button", { name: /Connect Google Calendar/ }).click();
await tasks.getByText("Scholarship essay draft").waitFor({ timeout: 10000 }).catch(async (e) => {
  await page.screenshot({ path: `${out}/calendar-fail.png` });
  console.log("card:", await tasks.innerText().catch(() => "?"), "calls:", JSON.stringify(await page.evaluate(() => window.__mcpCalls)).slice(0, 400), "errors:", errors.slice(0, 5));
  throw e;
});
const titles = await tasks.getByRole("checkbox").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
check(`calendar: one-off items only (${titles.join(" | ")})`, titles.length === 2 && titles.some((t) => t.startsWith("College application")) && titles.some((t) => t.startsWith("Scholarship essay draft")));
await tasks.getByRole("checkbox", { name: /Scholarship essay draft/ }).click();
await waitSaved();
await page.screenshot({ path: `${out}/phone-today.png` });
await page.reload();
await page.locator("h1").first().waitFor({ state: "attached", timeout: 90000 });
await gotoToday();
const ticked = page.getByRole("checkbox", { name: /Scholarship essay draft done/ });
await ticked.waitFor({ timeout: 15000 }).catch(() => {});
check("calendar: tick kept after reload", await ticked.isVisible().catch(() => false));

// Running: weekly plan and Strava sync.
await page.evaluate(() => { location.hash = "#m--running"; });
await page.getByText("This week").first().waitFor({ timeout: 15000 }).catch(() => {});
await page.getByRole("button", { name: /Connect Strava/ }).click();
await page.getByText(/Added 2 runs from Strava/).waitFor({ timeout: 15000 });
const call = await page.evaluate(() => window.__mcpCalls.find((c) => c.server === "Strava"));
check(`strava: input from schema ${JSON.stringify(call.input)}`, typeof call.input.after === "number" && call.input.per_page === 100);
const runs = await api("GET", "/api/runs");
const list = runs.entries ?? runs.runs ?? runs;
check(`strava: runs imported (${Array.isArray(list) ? list.length : "?"})`, Array.isArray(list) && list.filter((r) => r.clientRequestId?.startsWith("strava:")).length === 2);
await page.getByRole("button", { name: /Sync Strava/ }).click();
await page.getByText(/No new Strava runs/).waitFor({ timeout: 15000 });
check("strava: second sync adds nothing", true);
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/phone-running.png`, fullPage: false });

// Daily habits in order.
await page.evaluate(() => { location.hash = "#m--routines--morning"; });
await page.getByRole("heading", { name: "Daily habits" }).first().waitFor({ timeout: 15000 });
await page.waitForTimeout(800);
const habitText = await page.locator("main").innerText();
const order = ["Morning stretch", "Morning weigh-in", "Shower / hygiene", "Research article", "Read 10 pages", "Play or practice chess", "Evening stretch", "Evening hygiene", "Journaling"];
const pos = order.map((t) => habitText.indexOf(t));
check(`habits: all nine in order (${pos.join(",")})`, pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1])));
await page.screenshot({ path: `${out}/phone-habits.png` });

// No zoom: fields are 16px on a phone and taps don't double-tap zoom.
await page.evaluate(() => { location.hash = "#m--log"; });
await page.locator("input, textarea").first().waitFor({ timeout: 15000 });
const sizes = await page.locator("input:not([type=checkbox]):not([type=radio]), textarea, select").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
check(`no-zoom: field font sizes ${[...new Set(sizes)].join(",")}px`, sizes.length > 0 && sizes.every((x) => x >= 16));
const touch = await page.locator("button").first().evaluate((e) => getComputedStyle(e).touchAction);
check(`no-zoom: buttons touch-action ${touch}`, touch === "manipulation");

console.log("errors:", errors.filter((e) => !/favicon/.test(e)).slice(0, 8));
await browser.close();

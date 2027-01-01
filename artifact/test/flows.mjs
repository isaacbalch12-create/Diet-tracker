// Feature checks against the built artifact with the fake Claude runtime.
import { chromium } from "playwright";
const url = process.argv[2] ?? "http://localhost:4400/";
const out = process.argv[3] ?? "/tmp";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "America/New_York" });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript({ path: new URL("./fake-claude.js", import.meta.url).pathname });
await page.addInitScript(() => {
  // Scripted Claude: meal analysis searches the food database, then answers with the first match.
  window.__fakeSample = async (input, opts, isJson) => {
    const text = typeof input === "string" ? input : input.map((t) => t.content).join("\n");
    if (isJson && text.includes("food-logging engine")) {
      const search = opts.tools.find((t) => t.name === "search_foods");
      const res = JSON.parse(await search.execute({ queries: ["egg whole fried"] }, { signal: new AbortController().signal }));
      const ref = res["egg whole fried"][0]?.ref ?? null;
      window.__mealTools = opts.tools.map((t) => t.name);
      window.__mealImages = (opts.images ?? []).length;
      return { meal_title: "Fried eggs", suggested_category: "breakfast", is_food: true, items: [{ name: "Fried eggs", quantity: 2, unit: "large", grams_per_unit: 50, quantity_source: "user_stated", food_ref: ref, estimate_per_100g: { calories: 190, protein: 13, carbs: 1, fat: 15, fiber: null, sugar: null, saturated_fat: null, sodium_mg: null }, confidence: "high", cooking_method: "fried", is_assumed: false, notes: null }], questions: [], uncertainty_notes: null };
    }
    if (!isJson && Array.isArray(input)) {
      const day = opts.tools.find((t) => t.name === "get_day");
      const r = JSON.parse(await day.execute({ date: "2026-12-29" }, { signal: new AbortController().signal }));
      return `You logged ${r.meals_logged} meal(s) today.`;
    }
    return "{}";
  };
});
const api = (method, path, body) => page.evaluate(async ([m, p, b]) => { const r = await fetch(p, { method: m, headers: { "content-type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; }, [method, path, body]);
await page.goto(url);
await page.locator("h1").first().waitFor({ timeout: 90000 });
await api("PATCH", "/api/settings", { onboarded: true, timezone: "America/New_York" });
await page.waitForTimeout(1500);
await page.reload();
await page.locator("h1").first().waitFor({ timeout: 90000 });

// 1. Meal analysis on the viewer's Claude account.
await page.evaluate(() => { location.hash = "#m--log"; });
await page.getByRole("radio", { name: /Describe/ }).first().click();
await page.locator("textarea").first().fill("2 fried eggs");
await page.getByRole("button", { name: /analy[sz]e/i }).first().click();
await page.getByText("Review meal").first().waitFor({ timeout: 20000 }).catch(async (e) => {
  await page.screenshot({ path: `${out}/flow-fail.png` });
  console.log("page text:", (await page.locator("main").innerText()).slice(0, 600));
  console.log("errors:", errors.slice(0, 8));
  throw e;
});
console.log("meal tools:", await page.evaluate(() => window.__mealTools));
console.log("database badge:", await page.getByText("Database", { exact: true }).first().isVisible().catch(() => false));
await page.getByRole("button", { name: "Save meal" }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/flow-meal.png` });
// The meal must really be saved, linked to the built-in food it matched.
const saved = await api("GET", "/api/meals?start=2000-01-01&end=2100-01-01");
const meal = saved.body?.meals?.find((m) => m.title === "Fried eggs");
console.log("meal saved:", Boolean(meal), "food linked:", Boolean(meal?.items?.[0]?.foodId));
if (!meal?.items?.[0]?.foodId) {
  console.log("page text:", (await page.locator("main").innerText()).slice(0, 400));
  throw new Error("meal with a built-in food was not saved");
}

// 2. Photo upload goes to artifact assets.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const up = await page.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const f = new FormData();
  f.append("file", new File([bytes], "p.png", { type: "image/png" }));
  const r = await fetch("/api/images", { method: "POST", body: f });
  return { status: r.status, body: await r.json() };
}, png.toString("base64"));
console.log("photo upload:", up.status, String(up.body?.images?.[0]?.url).slice(0, 12));

// 3. Assistant chat with data tools.
await page.evaluate(() => { location.hash = "#m--assistant"; });
const chat = page.getByRole("textbox").last();
await chat.waitFor();
await chat.fill("How many meals today?");
await chat.press("Enter");
await page.getByText(/You logged \d+ meal/).first().waitFor({ timeout: 20000 }).catch(async (e) => {
  await page.screenshot({ path: `${out}/flow-fail2.png` });
  console.log("page text:", (await page.locator("main").innerText()).slice(0, 500));
  console.log("errors:", errors.slice(0, 8));
  throw e;
});
console.log("assistant answered");

// 4. Export through Claude's download prompt.
await page.evaluate(() => { location.hash = "#m--settings"; });
await page.getByText("Weights (CSV)").click();
await page.waitForTimeout(800);
console.log("downloads:", JSON.stringify(await page.evaluate(() => window.__downloads)));

// 5. In-page confirm dialog instead of window.confirm.
await api("POST", "/api/weights", { value: 180, unit: "lb", period: "morning" });
await page.evaluate(() => { location.hash = "#m--weight"; });
await page.getByRole("button", { name: /delete/i }).first().click();
await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
await page.waitForTimeout(800);
const w = await api("GET", "/api/weights?range=30d");
console.log("weights left after delete:", JSON.stringify(w.body).includes('"weightKg"') ? "some" : "none");
await page.screenshot({ path: `${out}/flow-end.png` });
console.log("errors:", errors.slice(0, 8));
await browser.close();

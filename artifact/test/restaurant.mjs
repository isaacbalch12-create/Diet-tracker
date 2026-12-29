// Restaurant lookup: web-search answer is used only with a source the search returned.
import { chromium } from "playwright";
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript({ path: new URL("./fake-claude.js", import.meta.url).pathname });
await page.addInitScript(() => {
  window.__fakeSources = [{ url: "https://www.chipotle.com/nutrition-calculator", title: "Chipotle Nutrition" }];
  window.__fakeSample = async (input, opts, isJson) => {
    const text = typeof input === "string" ? input : "";
    if (opts.webSearch) {
      window.__searched = true;
      return 'Here you go:\n```json\n{"results":[{"index":0,"found":true,"restaurant":"Chipotle","item":"Chicken Burrito","serving":"1 burrito","serving_grams":null,"calories":1055,"protein_g":58,"carbs_g":115,"fat_g":39,"fiber_g":15,"sugar_g":null,"saturated_fat_g":null,"sodium_mg":2380,"source_url":"https://chipotle.com/nutrition-calculator/","notes":null}]}\n```';
    }
    if (isJson && text.includes("food-logging engine")) {
      const tool = opts.tools.find((t) => t.name === "lookup_restaurant_nutrition");
      const r = JSON.parse(await tool.execute({ items: [{ restaurant: "Chipotle", item: "chicken burrito" }] }, { signal: new AbortController().signal }));
      return { meal_title: "Burrito", suggested_category: "lunch", is_food: true, items: [{ name: "Chipotle chicken burrito", quantity: 1, unit: "burrito", grams_per_unit: 550, quantity_source: "user_stated", food_ref: r[0].ref, estimate_per_100g: { calories: 190, protein: 10, carbs: 21, fat: 7, fiber: null, sugar: null, saturated_fat: null, sodium_mg: null }, confidence: "high", cooking_method: null, is_assumed: false, notes: null }], questions: [], uncertainty_notes: null };
    }
    return "{}";
  };
});
await page.goto("http://localhost:4400/");
await page.locator("h1").first().waitFor({ timeout: 90000 });
const res = await page.evaluate(async () => {
  const r = await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: "req-rest-0001", text: "chipotle chicken burrito", imageIds: [] }) });
  return { status: r.status, body: await r.json() };
});
const item = res.body?.analysis?.draft?.items?.[0];
console.log("status", res.status, "searched", await page.evaluate(() => window.__searched));
console.log("source", item?.nutrientSource, item?.sourceRef?.url, "kcal/100g", Math.round(item?.nutrientsPer100g?.calories ?? 0));
console.log("errors", errors);
await browser.close();

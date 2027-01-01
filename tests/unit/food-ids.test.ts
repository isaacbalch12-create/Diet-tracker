import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryDb, type Db } from "@/lib/db";
import { foods, type Settings } from "@/lib/db/schema";
import { createMeal } from "@/lib/services/meals";
import { updateSettings } from "@/lib/services/settings";
import { createMealSchema, uuidSchema } from "@/lib/validation";

// The artifact's built-in food list gives USDA foods stable ids made from an md5 hash
// (e.g. 4409fcf7-a1b5-bc85-0f72-f00cabc31382). Postgres takes them as uuids, but they are
// not RFC version-4 uuids, so a strict check rejected every meal that used one.
const HASH_ID = "4409fcf7-a1b5-bc85-0f72-f00cabc31382";

let db: Db;
let s: Settings;

beforeEach(async () => {
  db = await createMemoryDb();
  s = await updateSettings(db, { timezone: "America/New_York", onboarded: true });
});

describe("food ids from the built-in food list", () => {
  it("accepts hash-made ids but still rejects text that isn't an id", () => {
    expect(uuidSchema.safeParse(HASH_ID).success).toBe(true);
    expect(uuidSchema.safeParse("not-an-id").success).toBe(false);
  });

  it("saves a meal whose food came from the built-in list", async () => {
    await db.insert(foods).values({
      id: HASH_ID,
      source: "usda",
      dataType: "foundation",
      externalId: "999001",
      description: "Eggs, whole, raw",
      nutrientsPer100g: { calories: 143, protein: 12.6, carbs: 0.7, fat: 9.5 },
    });
    const input = createMealSchema.parse({
      eatenAt: "2026-12-31T13:30:00.000Z",
      category: "Breakfast",
      title: "Two eggs",
      source: "text",
      items: [
        {
          name: "Egg",
          quantity: 2,
          unit: "large egg",
          gramsPerUnit: 50,
          nutrientsPer100g: { calories: 143, protein: 12.6, carbs: 0.7, fat: 9.5 },
          nutrientSource: "database",
          quantitySource: "user_stated",
          foodId: HASH_ID,
        },
      ],
    });
    const { meal, created } = await createMeal(db, input, s);
    expect(created).toBe(true);
    expect(meal.items[0].foodId).toBe(HASH_ID);
  });
});

/**
 * Build the artifact's starter database: an embedded PostgreSQL (PGlite) data
 * directory with every migration applied and the USDA foods imported, saved
 * as artifact/public/base-db.tar.gz. The page loads it at start-up (fast:
 * no migrations or food import in the browser) and then restores the
 * person's own records on top from the artifact database.
 *
 *   npx tsx artifact/scripts/build-base-db.ts [--usda-dir ./data/usda]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../../src/lib/db/schema";
import type { Db } from "../../src/lib/db";
import { importUsda } from "../../src/lib/foods/import";
import { countFoods } from "../../src/lib/foods/repo";

async function main() {
  const i = process.argv.indexOf("--usda-dir");
  const usdaDir = path.resolve(i >= 0 ? process.argv[i + 1] : "./data/usda");
  mkdirSync(usdaDir, { recursive: true });
  const pg = new PGlite();
  const db = drizzle(pg, { schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: path.resolve("drizzle") });
  await importUsda(db, usdaDir);
  // Stable ids (derived from the USDA FDC id) so rebuilding this file never
  // breaks the food links already saved in people's meals.
  await pg.query(`UPDATE foods SET id = md5('usda:' || data_type || ':' || external_id)::uuid WHERE source = 'usda'`);
  const n = await countFoods(db, "usda");
  await pg.query("VACUUM FULL ANALYZE");
  const blob = await pg.dumpDataDir("gzip");
  const out = path.resolve("artifact/public/base-db.tar.gz");
  writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
  console.log(`Wrote ${out}: ${(blob.size / 1024 / 1024).toFixed(1)} MB, ${n.toLocaleString()} USDA foods.`);
  await pg.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

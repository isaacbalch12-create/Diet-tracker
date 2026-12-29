/**
 * Browser stand-in for src/lib/db: the app's services get the in-page
 * PGlite database that the artifact opened at start-up.
 */
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@/lib/db/schema";

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export const MIGRATIONS_FOLDER = "";

let current: Promise<Db> | null = null;

export function setBrowserDb(db: Db) {
  current = Promise.resolve(db);
}

export function getDb(): Promise<Db> {
  if (!current) return Promise.reject(new Error("The database is still loading."));
  return current;
}

export function dbDriver(): "pglite" {
  return "pglite";
}

export async function createMemoryDb(): Promise<Db> {
  throw new Error("Not available in the artifact");
}

export function setDbOverride(db: Db | null) {
  if (db) setBrowserDb(db);
}

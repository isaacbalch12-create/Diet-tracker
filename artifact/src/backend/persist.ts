/**
 * Durable storage for the artifact: the in-page database is rebuilt on every
 * load from the person's records, which live in the artifact's database
 * (Claude's `db` capability) under their private `data/users/<id>/` subtree.
 *
 * Each table's rows are spread over a few "bucket" documents by a hash of the
 * row id, so a change rewrites only the bucket(s) it touched and every
 * document stays far below the 256 KiB limit. A manifest document records how
 * many buckets each table has.
 */
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { assistantActions, chatConversations, chatMessages, mealImages } from "@/lib/db/schema";
import { BACKUP_VERSION, fullBackup, restoreBackup } from "@/lib/services/export";
import { getDb, type Db } from "../shims/db";
import { caps } from "../runtime";

const FORMAT = 1;
const TARGET_BYTES = 120_000;
const MAX_DOC_BYTES = 230_000;

type Rows = Record<string, unknown>[];
type Tables = Record<string, Rows>;

export type SaveState = "local" | "loading" | "saved" | "saving" | "error";
let state: SaveState = "loading";
let lastError: string | null = null;
const stateListeners = new Set<() => void>();
const setState = (s: SaveState, err: string | null = null) => {
  state = s;
  lastError = err;
  for (const l of stateListeners) l();
};
export const saveState = () => ({ state, error: lastError });
export const onSaveState = (l: () => void) => {
  stateListeners.add(l);
  return () => stateListeners.delete(l);
};

let collectionPath: string | null = null;
/** What the store holds, as last written or read: doc id → JSON body. */
const written = new Map<string, string>();
let bucketsPerTable: Record<string, number> = {};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const rowKey = (r: Record<string, unknown>) => String(r.id ?? r.key ?? JSON.stringify(r));

/** Key-order-independent JSON of a stored document, without the paging `key` field. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => k !== "key" && o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * Photos restored from a backup arrive inside the database; only their
 * metadata is saved here, so move their bytes to artifact assets first.
 */
async function movePhotosToAssets(db: Db) {
  if (!caps.assets) return;
  const rows = await db.select().from(mealImages).where(and(eq(mealImages.storage, "db"), isNotNull(mealImages.data)));
  for (const r of rows) {
    const { uploadPhoto } = await import("../artifact-ui");
    const key = await uploadPhoto(new Uint8Array(r.data!), r.contentType);
    await db.update(mealImages).set({ storage: "artifact", storageKey: key, data: null }).where(eq(mealImages.id, r.id));
  }
}

/** Everything that is the person's own data (USDA reference foods excluded). */
async function snapshot(db: Db): Promise<Tables> {
  const b = (await fullBackup(db, { includeImages: false })) as unknown as Record<string, unknown>;
  const tables: Tables = {};
  for (const [k, v] of Object.entries(b)) if (Array.isArray(v)) tables[k] = JSON.parse(JSON.stringify(v));
  tables.chatConversations = JSON.parse(JSON.stringify(await db.select().from(chatConversations)));
  tables.chatMessages = JSON.parse(JSON.stringify(await db.select().from(chatMessages).orderBy(asc(chatMessages.seq))));
  tables.assistantActions = JSON.parse(JSON.stringify(await db.select().from(assistantActions)));
  return tables;
}

function bucketsFor(table: string, rows: Rows): Map<string, Record<string, unknown>> {
  const bytes = JSON.stringify(rows).length;
  let k = bucketsPerTable[table] ?? 1;
  while (bytes / k > TARGET_BYTES) k *= 2;
  for (;;) {
    const groups: Rows[] = Array.from({ length: k }, () => []);
    for (const r of rows) groups[hash(rowKey(r)) % k].push(r);
    const out = new Map<string, Record<string, unknown>>();
    groups.forEach((g, i) => out.set(`${table}.${k}.${i}`, { table, k, i, rows: g }));
    if ([...out.values()].every((v) => JSON.stringify(v).length < MAX_DOC_BYTES) || k >= 1024) {
      bucketsPerTable[table] = k;
      return out;
    }
    k *= 2;
  }
}

function coll() {
  return caps.db.collection(collectionPath);
}

async function readAll(): Promise<Map<string, Record<string, unknown>>> {
  const docs = new Map<string, Record<string, unknown>>();
  const snap = await coll().limit(1000).get();
  for (const d of snap.docs) if (d.exists) docs.set(d.id, d.data() as Record<string, unknown>);
  // More than 1000 documents: page through by id.
  let last = snap.docs.at(-1)?.id;
  let size = snap.size;
  while (size === 1000 && last) {
    const next = await coll().where("key", ">", last).orderBy("key").limit(1000).get();
    for (const d of next.docs) if (d.exists) docs.set(d.id, d.data() as Record<string, unknown>);
    size = next.size;
    last = next.docs.at(-1)?.id;
  }
  return docs;
}

function assemble(docs: Map<string, Record<string, unknown>>): Tables | null {
  const manifest = docs.get("manifest") as { format?: number; tables?: Record<string, number> } | undefined;
  if (!manifest?.tables) return null;
  bucketsPerTable = { ...manifest.tables };
  const tables: Tables = {};
  for (const [table, k] of Object.entries(manifest.tables)) {
    const rows: Rows = [];
    for (let i = 0; i < k; i++) {
      const d = docs.get(`${table}.${k}.${i}`) as { rows?: Rows } | undefined;
      if (d?.rows) rows.push(...d.rows);
    }
    tables[table] = rows;
  }
  return tables;
}

async function applyTables(db: Db, t: Tables) {
  await restoreBackup(db, { app: "diet-tracker", version: BACKUP_VERSION, ...t });
  const revive = (r: Record<string, unknown>, keys: string[]) => {
    const o = { ...r };
    for (const k of keys) if (typeof o[k] === "string") o[k] = new Date(o[k] as string);
    return o;
  };
  if (t.chatConversations?.length) await db.insert(chatConversations).values(t.chatConversations.map((r) => revive(r, ["createdAt", "updatedAt"])) as never);
  for (let i = 0; i < (t.chatMessages?.length ?? 0); i += 300) await db.insert(chatMessages).values(t.chatMessages.slice(i, i + 300).map((r) => revive(r, ["createdAt"])) as never);
  if (t.assistantActions?.length) await db.insert(assistantActions).values(t.assistantActions.map((r) => revive(r, ["createdAt", "resolvedAt"])) as never);
}

/** Load the person's records into the in-page database. */
export async function loadFromStore(db: Db): Promise<"loaded" | "empty" | "local"> {
  if (!caps.db || !caps.user) {
    setState("local");
    return "local";
  }
  const id = await caps.user.id();
  if (!id) {
    setState("local");
    return "local";
  }
  collectionPath = `data/users/${id}`;
  const docs = await readAll();
  for (const [k, v] of docs) written.set(k, canon(v));
  const tables = assemble(docs);
  if (!tables) {
    setState("saved");
    return "empty";
  }
  await applyTables(db, tables);
  setState("saved");
  return "loaded";
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let dirty = false;

/** Call after every change: saves shortly after the last one. */
export function scheduleSave(delay = 700) {
  if (!collectionPath) return;
  dirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flush(), delay);
}

async function writeDoc(id: string, body: Record<string, unknown> | null) {
  const ref = coll().doc(id);
  for (let attempt = 0; ; attempt++) {
    try {
      if (body === null) await ref.delete();
      else await ref.set({ ...body, key: id });
      if (body === null) written.delete(id);
      else written.set(id, canon(body));
      return;
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (attempt < 2 && (code === "unavailable" || code === "resource_exhausted")) {
        await new Promise((r) => setTimeout(r, 600 + Math.random() * 900 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
}

export async function flush(): Promise<void> {
  if (!collectionPath) return;
  if (running) {
    await running;
    if (!dirty) return;
  }
  dirty = false;
  timer = null;
  running = (async () => {
    setState("saving");
    try {
      const db = await getDb();
      await movePhotosToAssets(db).catch((e) => console.warn("Photo upload failed", e));
      const tables = await snapshot(db);
      const want = new Map<string, Record<string, unknown>>();
      for (const [t, rows] of Object.entries(tables)) for (const [id, body] of bucketsFor(t, rows)) want.set(id, body);
      const manifest = { format: FORMAT, tables: Object.fromEntries(Object.keys(tables).map((t) => [t, bucketsPerTable[t]])) };
      for (const [id, body] of want) if (written.get(id) !== canon(body)) await writeDoc(id, body);
      if (written.get("manifest") !== canon(manifest)) await writeDoc("manifest", manifest);
      // Buckets from an older layout of a table are removed after the manifest points past them.
      for (const id of [...written.keys()]) if (id !== "manifest" && !want.has(id)) await writeDoc(id, null);
      setState(dirty ? "saving" : "saved");
    } catch (e) {
      const code = (e as { code?: string })?.code;
      setState("error", code === "quota_exceeded" ? "Storage is full." : "Couldn't save your latest change. It will retry.");
      dirty = true;
      timer = setTimeout(() => void flush(), 8000);
    }
  })();
  await running;
  running = null;
  if (dirty && !timer) await flush();
}

/** Another device saved: reload everything (after our own pending save). */
export function watchRemote(onReloaded: () => void) {
  if (!collectionPath) return;
  coll().onSnapshot(
    async (snap: { docs: { id: string; data(): Record<string, unknown> }[]; metadata: { hasPendingWrites: boolean; fromCache: boolean } }) => {
      if (snap.metadata.hasPendingWrites || snap.metadata.fromCache || running || dirty) return;
      const changed = snap.docs.some((d) => written.get(d.id) !== canon(d.data())) || snap.docs.length !== written.size;
      if (!changed) return;
      const docs = new Map(snap.docs.map((d) => [d.id, d.data()] as const));
      const tables = assemble(docs);
      if (!tables) return;
      written.clear();
      for (const [k, v] of docs) written.set(k, canon(v));
      const db = await getDb();
      await applyTables(db, tables);
      onReloaded();
    },
    () => undefined,
  );
}

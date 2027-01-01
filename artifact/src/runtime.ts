/**
 * Access to the Claude artifact runtime (window.claude). Every capability can
 * be missing (outside a Claude viewer, declined, signed out): callers check.
 */
type Use = (name: string) => Promise<unknown>;

export interface SampleTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  execute(input: Record<string, unknown>, ctx: { signal: AbortSignal }): unknown;
}
export interface SampleOptions {
  onText?: (u: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  tools?: SampleTool[];
  images?: Blob[];
  webSearch?: boolean;
  modelTier?: "quick" | "default" | "complex";
  effort?: "low" | "medium" | "high";
  cache?: boolean | { gcTime?: number; refresh?: boolean };
}
export interface SampleFn {
  (input: string | { role: "user" | "assistant"; content: string }[], opts?: SampleOptions): Promise<{ text: string; truncated: boolean; sources?: { url: string; title: string }[]; modelTierApplied?: string }>;
  json<T = unknown>(input: string | { role: "user" | "assistant"; content: string }[], opts?: SampleOptions): Promise<T>;
  limits(): Promise<{ maxPromptBytes: number; images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[] }; tools?: { maxCount: number }; webSearch?: { maxSearches: number } }>;
}
export interface SampleError {
  code: string;
  message: string;
  text?: string;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Caps {
  sample: SampleFn | null;
  db: any | null;
  user: any | null;
  assets: { upload(b: Blob): Promise<{ id: string; url: string; sizeBytes: number; contentType: string }>; delete(id: string): Promise<void> } | null;
  downloads: { save(f: { filename: string; data: Blob | string }): Promise<unknown> } | null;
  mcp: McpNs | null;
}

export interface McpResult {
  content?: { type: string; text?: string }[];
  structuredContent?: unknown;
  payload?: unknown;
  cache?: { storedAt: number };
}
export interface McpNs {
  callTool(server: string, tool: string, input?: unknown): Promise<McpResult>;
  watchTool(server: string, tool: string, input: unknown, handler: (e: { type: "data"; result: McpResult } | { type: "error"; error: { code: string; message: string; retryable?: boolean } }) => void, opts?: { refetchInterval?: number }): () => void;
  describeTool(server: string, tool: string): Promise<{ inputSchema: unknown }>;
}

export const caps: Caps = { sample: null, db: null, user: null, assets: null, downloads: null, mcp: null };
export let sampleLimits: Awaited<ReturnType<SampleFn["limits"]>> | null = null;

function claude(): { use: Use } | null {
  return ((globalThis as any).claude as { use: Use } | undefined) ?? null;
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** Resolve every capability the app uses (db first; it decides whether data is saved). */
export async function initCaps(): Promise<void> {
  const c = claude();
  if (!c) return;
  const [db, user, sample, assets, downloads, mcp] = await Promise.all([
    withTimeout(c.use("db"), 30_000),
    withTimeout(c.use("user"), 30_000),
    withTimeout(c.use("sample"), 30_000),
    withTimeout(c.use("assets"), 30_000),
    withTimeout(c.use("downloads"), 30_000),
    withTimeout(c.use("mcp"), 30_000),
  ]);
  caps.mcp = mcp as McpNs | null;
  caps.db = db;
  caps.user = user;
  caps.sample = sample as SampleFn | null;
  caps.assets = assets as Caps["assets"];
  caps.downloads = downloads as Caps["downloads"];
  if (caps.sample) sampleLimits = await caps.sample.limits().catch(() => null);
}

export const isSampleError = (e: unknown): e is SampleError => !!e && typeof e === "object" && typeof (e as SampleError).code === "string";

/**
 * Claude in the artifact: every AI feature runs on the viewer's own Claude
 * account through the `sample` capability, with the same prompts, tools and
 * deterministic checks as the hosted app.
 *
 * - Meal analysis: one sample.json call with the search_foods tool (and the
 *   restaurant lookup tool where web search is available) and the photos.
 * - Restaurant lookup: a separate web-search call; numbers are used only if
 *   the cited page is among the sources the search returned.
 * - Assistant: a chat call with the read-only data tools and propose_action.
 */
import { asc, eq, max } from "drizzle-orm";
import { ASSISTANT_SYSTEM_PROMPT, contextLine, setAssistantRunner, type AssistantEvent } from "@/lib/ai/assistant";
import { ASSISTANT_TOOLS, runAssistantTool } from "@/lib/ai/assistant-tools";
import {
  aiOutputSchema,
  buildUserContent,
  Candidates,
  OUTPUT_SCHEMA,
  RESTAURANT_TOOL,
  runRestaurantTool,
  runSearchTool,
  SEARCH_TOOL,
  setMealModelRunner,
  SYSTEM_PROMPT,
  type AnalyzeInput,
} from "@/lib/ai/meal-analysis";
import { extractJson, LOOKUP_SYSTEM_PROMPT, normalizeUrl, notFound, replySchema, setRestaurantLookupRunner, verifyResult, type RestaurantQuery } from "@/lib/ai/restaurant-lookup";
import { chatConversations, chatMessages, type AssistantAction } from "@/lib/db/schema";
import { AppError, notFound as notFoundError } from "@/lib/errors";
import { env } from "@/lib/env";
import { caps, sampleLimits, type SampleTool } from "../runtime";
import { toAiError } from "../shims/ai-client";
import type { Db, DbOrTx } from "../shims/db";

function sample() {
  if (!caps.sample) throw new AppError(503, "ai_not_configured", "Claude isn't available in this view. Open Momentum in Claude to use AI features.");
  return caps.sample;
}

function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

const cap = (s: string, n = 30_000) => (s.length > n ? `${s.slice(0, n)}… [truncated]` : s);

// ---------------------------------------------------------------- meal analysis

async function runMealSample(db: DbOrTx, input: AnalyzeInput) {
  const cands = new Candidates();
  const usage: Record<string, number> = {};
  const text = buildUserContent(input)
    .filter((b): b is { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("\n\n");
  const images = (input.images ?? []).map((i) => b64ToBlob(i.base64, i.contentType));
  const tools: SampleTool[] = [
    { name: SEARCH_TOOL.name, description: SEARCH_TOOL.description ?? "", inputSchema: SEARCH_TOOL.input_schema as Record<string, unknown>, execute: (inp) => runSearchTool(db, inp, cands) },
  ];
  if (env.aiWebLookup && sampleLimits?.webSearch) {
    tools.push({
      name: RESTAURANT_TOOL.name,
      description: RESTAURANT_TOOL.description ?? "",
      inputSchema: RESTAURANT_TOOL.input_schema as Record<string, unknown>,
      execute: (inp) => runRestaurantTool(inp, cands, { beta: null } as never, usage),
    });
  }
  const prompt = `${SYSTEM_PROMPT}

Reply format: your final message must be only one JSON object that matches this JSON Schema (every listed field present; use null where the schema allows it):
${JSON.stringify(OUTPUT_SCHEMA)}

${text}`;
  let raw: unknown;
  try {
    raw = await sample().json(prompt, { tools, images: images.length ? images : undefined, modelTier: "default" });
  } catch (e) {
    throw toAiError(e);
  }
  const parsed = aiOutputSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(502, "ai_bad_output", "Claude's answer didn't match the expected format. Please try again.");
  return { output: parsed.data, cands, usage };
}

// ---------------------------------------------------------------- restaurant lookup

async function lookupWithSearch(queries: RestaurantQuery[]) {
  const usage: Record<string, number> = {};
  if (!queries.length) return { facts: [], usage };
  const list = queries.map((q, i) => `${i}. ${q.restaurant} — ${q.item}`).join("\n");
  let res: Awaited<ReturnType<NonNullable<typeof caps.sample>>>;
  try {
    res = await sample()(`${LOOKUP_SYSTEM_PROMPT}\n\nFind the published nutrition facts for:\n${list}`, { webSearch: true, modelTier: "default" });
  } catch (e) {
    throw toAiError(e);
  }
  // Only pages the search actually returned count as sources.
  const sources = new Map<string, { url: string; title: string | null }>();
  for (const s of res.sources ?? []) {
    const k = normalizeUrl(s.url);
    if (k) sources.set(k, { url: s.url, title: s.title || null });
  }
  const parsed = replySchema.safeParse(extractJson(res.text));
  if (!parsed.success) return { facts: queries.map((q) => notFound(q, "The lookup didn't return readable results.")), usage };
  const byIndex = new Map(parsed.data.results.map((r) => [r.index, r]));
  return { facts: queries.map((q, i) => verifyResult(q, byIndex.get(i), sources)), usage };
}

// ---------------------------------------------------------------- assistant

const READ_TOOLS = ASSISTANT_TOOLS;

async function runAssistantSample(db: Db, input: { conversationId?: string | null; message: string }, s: Parameters<typeof contextLine>[1], today: Parameters<typeof contextLine>[0], emit: (e: AssistantEvent) => void) {
  let conversationId = input.conversationId ?? null;
  if (conversationId) {
    const [conv] = await db.select().from(chatConversations).where(eq(chatConversations.id, conversationId));
    if (!conv) throw notFoundError("Conversation");
    emit({ type: "conversation", id: conv.id, title: conv.title });
  } else {
    const title = input.message.trim().replace(/\s+/g, " ").slice(0, 60) || "New conversation";
    const [conv] = await db.insert(chatConversations).values({ title }).returning();
    conversationId = conv.id;
    emit({ type: "conversation", id: conv.id, title });
  }
  const cid = conversationId;
  const rows = await db.select().from(chatMessages).where(eq(chatMessages.conversationId, cid)).orderBy(asc(chatMessages.seq));
  const [{ m }] = await db.select({ m: max(chatMessages.seq) }).from(chatMessages).where(eq(chatMessages.conversationId, cid));
  let seq = (m ?? -1) + 1;
  const userText = `${contextLine(today, s)}\n\n${input.message.trim()}`;
  await db.insert(chatMessages).values({ conversationId: cid, seq: seq++, role: "user", content: JSON.stringify([{ type: "text", text: userText }]), displayText: input.message.trim(), visible: true });

  // The page keeps the conversation: instructions first, then the visible turns, newest last.
  let turns = rows.filter((r) => r.visible && r.displayText).map((r) => ({ role: r.role, content: r.displayText }));
  const budget = 200_000;
  while (turns.length && JSON.stringify(turns).length + userText.length + ASSISTANT_SYSTEM_PROMPT.length > budget) turns = turns.slice(1);
  const input2 = [{ role: "user" as const, content: `Standing instructions for this conversation:\n\n${ASSISTANT_SYSTEM_PROMPT}` }, ...turns, { role: "user" as const, content: userText }];

  let tools: SampleTool[] = READ_TOOLS.map((t) => ({
    name: t.name,
    description: (t.description ?? "").slice(0, 1000),
    inputSchema: t.input_schema as Record<string, unknown>,
    execute: async (inp: Record<string, unknown>) => {
      const id = `${t.name}-${Math.random().toString(36).slice(2, 8)}`;
      emit({ type: "tool", id, name: t.name, status: "start" });
      try {
        const out = (await runAssistantTool({ db, settings: s, today, conversationId: cid }, t.name, inp)) as Record<string, unknown>;
        if (t.name === "propose_action" && out && "_action" in out) {
          emit({ type: "action", action: out._action as AssistantAction });
          delete out._action;
        }
        emit({ type: "tool", id, name: t.name, status: "done" });
        return cap(JSON.stringify(out));
      } catch (err) {
        emit({ type: "tool", id, name: t.name, status: "error" });
        throw new Error(err instanceof AppError ? err.message : "Tool failed");
      }
    },
  }));
  const maxTools = sampleLimits?.tools?.maxCount ?? tools.length;
  if (tools.length > maxTools) {
    // Fewer tool slots than tools: offer one dispatcher plus a lookup of the descriptions.
    const byName = new Map(tools.map((t) => [t.name, t]));
    tools = [
      {
        name: "describe_data_tools",
        description: "Lists every Momentum data tool with its description and input schema. Call once before using call_data_tool.",
        execute: () => cap(JSON.stringify(READ_TOOLS.map((t) => ({ name: t.name, description: t.description, input: t.input_schema })))),
      },
      {
        name: "call_data_tool",
        description: `Runs one Momentum data tool by name with its input object. Tools: ${READ_TOOLS.map((t) => t.name).join(", ")}.`,
        inputSchema: { type: "object", properties: { name: { type: "string" }, input: { type: "object" } }, required: ["name", "input"] },
        execute: (inp, ctx) => {
          const t = byName.get(String(inp.name));
          if (!t) throw new Error(`Unknown tool ${String(inp.name)}`);
          return t.execute((inp.input ?? {}) as Record<string, unknown>, ctx);
        },
      },
    ];
  }

  let sent = "";
  try {
    const res = await sample()(input2, {
      tools,
      cache: false,
      modelTier: "default",
      onText: ({ text }) => {
        if (text.startsWith(sent)) {
          const delta = text.slice(sent.length);
          if (delta) emit({ type: "text", delta });
        }
        sent = text;
      },
    });
    const text = res.text.trim();
    await db.insert(chatMessages).values({ conversationId: cid, seq: seq++, role: "assistant", content: JSON.stringify([{ type: "text", text }]), displayText: text, visible: true });
    if (res.truncated) emit({ type: "error", message: "The answer was cut off because it was too long. Ask a narrower question." });
  } catch (e) {
    const partial = (e as { text?: string })?.text?.trim();
    if (partial) await db.insert(chatMessages).values({ conversationId: cid, seq: seq++, role: "assistant", content: JSON.stringify([{ type: "text", text: partial }]), displayText: partial, visible: true });
    emit({ type: "error", message: toAiError(e).message });
  }
  await db.update(chatConversations).set({ updatedAt: new Date() }).where(eq(chatConversations.id, cid));
  emit({ type: "done" });
}

export function installAi() {
  setMealModelRunner(runMealSample);
  setRestaurantLookupRunner(lookupWithSearch);
  setAssistantRunner(runAssistantSample as never);
}

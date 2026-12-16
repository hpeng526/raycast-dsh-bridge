import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDshConfig } from "./config";
import { callEndpoint, DshRpcError } from "./rpc";

export interface DshSessionSummary {
  sessionId: string;
  updatedAt: number;
  running: boolean;
  blank: boolean;
  cwd: string;
  title: string;
  model?: string;
  modelProvider?: string;
  archived: boolean;
}

export interface ChatMessage {
  key: string;
  role: "user" | "assistant";
  seq: number;
  turn: number;
  /** Durable event time (epoch ms) of the message/turn. */
  time: number;
  text: string;
  toolCalls: number;
}

export interface ChatTurn {
  /** Stable list key (user message key when present, otherwise assistant key). */
  key: string;
  turn: number;
  /** Event time (epoch ms) of the turn. */
  time: number;
  user?: ChatMessage;
  assistant?: ChatMessage;
  toolCalls: number;
}

export interface HistoryPage {
  messages: ChatMessage[];
  turns: ChatTurn[];
  hasMore: boolean;
  cursor: number | null;
  lastTurnEndSeq: number | null;
  latestSeq: number;
}

/** Group projected chat messages into user+assistant turns in chronological order. */
export function groupTurns(messages: ChatMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      turns.push({ key: message.key, turn: message.turn, time: message.time, user: message, toolCalls: 0 });
    } else {
      const last = turns[turns.length - 1];
      if (last && last.user && !last.assistant) {
        last.assistant = message;
        last.toolCalls = message.toolCalls;
        last.time = Math.max(last.time, message.time);
      } else {
        turns.push({
          key: message.key,
          turn: message.turn,
          time: message.time,
          assistant: message,
          toolCalls: message.toolCalls,
        });
      }
    }
  }
  return turns;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type WireEvent = { type: string; seq: number; time?: number; data?: any };

/** Fallback title from the local turn-outline projection cache (first user prompt). */
function titleFromProjectionCache(sessionId: string): string {
  try {
    const file = path.join(
      os.homedir(),
      ".dsh",
      "storages",
      "session_projcache",
      "sessions",
      sessionId + ".json",
    );
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      record?: { rows?: { turnOutline?: { val?: { turns?: { prompt?: string }[] } } } };
    };
    const turns = raw.record?.rows?.turnOutline?.val?.turns;
    const prompt = Array.isArray(turns) ? turns[0]?.prompt : undefined;
    if (typeof prompt === "string" && prompt.trim()) return prompt.trim().slice(0, 60);
  } catch {
    // cache absent or unreadable — caller falls back to a generic title
  }
  return "";
}

function asEvents(page: any): WireEvent[] {
  const records: any[] = Array.isArray(page?.records) ? page.records : [];
  return records.map((record) => (record?.event ?? record) as WireEvent);
}

function textParts(content: any): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("")
    .trim();
}

/** List visible sessions from the live DSH host (titles/projections included). */
export async function listSessions(): Promise<DshSessionSummary[]> {
  const config = getDshConfig();
  const value = await callEndpoint<{ items?: any[] }>(config.baseUrl, "session/list", { _request: {} });
  const archived = new Set(config.registry.archivedSessionIds);
  const items = (value.items ?? []).map((item) => {
    const values = item?.projections?.values ?? {};
    const lastUsed = values?.modelSelection?.lastUsed;
    const model = lastUsed?.model;
    const modelProvider = lastUsed?.provider;
    return {
      sessionId: String(item.sessionId),
      updatedAt: Number(item.updatedAt ?? 0),
      running: Boolean(item.running),
      blank: Boolean(item.blank),
      cwd: String(item.cwd ?? values.workingDirectory ?? ""),
      model: typeof model === "string" ? model : undefined,
      modelProvider: typeof modelProvider === "string" ? modelProvider : undefined,
      archived: archived.has(String(item.sessionId)),
      title:
        (typeof values.title === "string" && values.title ? values.title : "") ||
        titleFromProjectionCache(String(item.sessionId)),
    } satisfies DshSessionSummary;
  });
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Create a new ordinary session in the configured default workspace. */
export async function createSession(): Promise<string> {
  const config = getDshConfig();
  const request: Record<string, unknown> = config.defaultWorkspaceId
    ? { workspaceId: config.defaultWorkspaceId }
    : { cwd: config.workspacePath || undefined };
  const value = await callEndpoint<{ sessionId: string }>(config.baseUrl, "session/create", { request });
  return value.sessionId;
}

/** Read the latest message-aligned history page and project it to chat messages. */
export async function getHistory(sessionId: string, maxMessages = 120): Promise<HistoryPage> {
  const config = getDshConfig();
  const page = await callEndpoint<any>(config.baseUrl, "session/events", {
    request: { address: { kind: "session", sessionId }, maxMessages },
  });

  const messages: ChatMessage[] = [];
  const assistantByTurn = new Map<number, ChatMessage>();
  let lastTurnEndSeq: number | null = null;
  let latestSeq = 0;

  for (const event of asEvents(page)) {
    const seq = Number(event.seq ?? 0);
    if (seq > latestSeq) latestSeq = seq;
    if (event.type === "turn/end") {
      lastTurnEndSeq = seq;
      continue;
    }
    const data = event.data ?? {};
    if (event.type === "user/message" && data.role === "user") {
      // Skip injected context messages (time-context, etc.); only real user prompts.
      if (data.source?.kind !== "user") continue;
      const text = textParts(data.content);
      if (!text) continue;
      messages.push({
        key: "user-" + seq,
        role: "user",
        seq,
        turn: Number(data.turn ?? 0),
        time: Number(event.time ?? 0),
        text,
        toolCalls: 0,
      });
    } else if (event.type === "assistant/message") {
      const turn = Number(data.turn ?? 0);
      const eventTime = Number(event.time ?? 0);
      const parts: any[] = Array.isArray(data.message?.content) ? data.message.content : [];
      const text = textParts(parts);
      const toolCalls = parts.filter((part) => part?.type === "tool-call").length;
      const existing = assistantByTurn.get(turn);
      if (existing) {
        if (text) existing.text = existing.text ? existing.text + "\n\n" + text : text;
        existing.toolCalls += toolCalls;
        existing.seq = Math.max(existing.seq, seq);
        existing.time = Math.max(existing.time, eventTime);
      } else {
        const message: ChatMessage = {
          key: "assistant-" + turn + "-" + seq,
          role: "assistant",
          seq,
          turn,
          time: eventTime,
          text,
          toolCalls,
        };
        assistantByTurn.set(turn, message);
        messages.push(message);
      }
    }
  }

  messages.sort((a, b) => a.seq - b.seq);
  const visible = messages.filter((message) => message.role === "user" || message.text.length > 0 || message.toolCalls > 0);
  const turns = groupTurns(visible);

  return {
    messages: visible,
    turns,
    hasMore: Boolean(page?.hasMore),
    cursor: typeof page?.cursor === "number" ? page.cursor : null,
    lastTurnEndSeq,
    latestSeq,
  };
}

/** Admit one user prompt into the live DSH session (the desktop app runs the agent). */
export async function sendPrompt(sessionId: string, text: string): Promise<void> {
  const config = getDshConfig();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  await callEndpoint(config.baseUrl, "session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId,
      mode: "queue",
      content: [{ type: "text", text }],
      clientTimeZone: timeZone,
    },
  });
}

/** Request cancellation of the active turn in a session. */
export async function cancelSession(sessionId: string): Promise<void> {
  const config = getDshConfig();
  await callEndpoint(config.baseUrl, "session/cancel", { request: { sessionId } });
}

/** Archive a session in the workspace registry (reversible from the DSH archived list). */
export async function archiveSession(sessionId: string): Promise<void> {
  const config = getDshConfig();
  await callEndpoint(config.baseUrl, "workspace/archiveSession", { request: { sessionId } });
}

/* ---------- Model catalog & per-session selection ---------- */

export interface ModelSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface ModelReasoningEffort {
  id: string;
  name: string;
  description?: string;
}

export interface ModelCatalogModel {
  id: string;
  name: string;
  description?: string;
  reasoning?: { efforts: ModelReasoningEffort[]; defaultEffort?: string };
}

export interface ModelProviderGroup {
  id: string;
  name: string;
  models: ModelCatalogModel[];
}

export interface ModelCatalogFailure {
  id: string;
  name: string;
  message: string;
}

export interface ModelCatalog {
  default: ModelSelection;
  routableProviders: string[];
  groups: ModelProviderGroup[];
  failures: ModelCatalogFailure[];
}

/** Fetch the host's currently routable provider/model catalog. */
export async function getModelCatalog(): Promise<ModelCatalog> {
  const config = getDshConfig();
  // DSH moved this endpoint in 0.2.3-alpha.4. Only route errors justify a second request.
  try {
    return await callEndpoint<ModelCatalog>(config.baseUrl, "models/catalog");
  } catch (error) {
    if (!(error instanceof DshRpcError)) throw error;
    const { status, code } = error;
    const missingMethod = code === "method-not-found" || code === "METHOD_NOT_FOUND" || code === -32601;
    const missingRoute = status === 404 && code == null;
    if (!missingRoute && !(missingMethod && (status === 200 || status === 404))) throw error;
    return callEndpoint<ModelCatalog>(config.baseUrl, "session/modelCatalog");
  }
}

/** Select a model (and optional reasoning effort) for one session. */
export async function selectSessionModel(
  sessionId: string,
  selection: ModelSelection,
): Promise<ModelSelection> {
  const config = getDshConfig();
  const value = await callEndpoint<{ selected: ModelSelection }>(
    config.baseUrl,
    "session/selectModel",
    { request: { sessionId, ...selection } },
  );
  return value.selected;
}

// Authoritative current model of a session from its live projection.
// Prefers "next" (selected for the next turn) over "lastUsed".
export async function getSessionModel(sessionId: string): Promise<ModelSelection | undefined> {
  const config = getDshConfig();
  const value = await callEndpoint<any>(config.baseUrl, "session/projections", {
    request: { sessionId },
  });
  const ms = value?.values?.modelSelection;
  const sel = ms?.next ?? ms?.lastUsed;
  if (sel && typeof sel.provider === "string" && typeof sel.model === "string") {
    return {
      provider: sel.provider,
      model: sel.model,
      ...(typeof sel.reasoningEffort === "string" ? { reasoningEffort: sel.reasoningEffort } : {}),
    };
  }
  return undefined;
}

/** Short display name for a catalog model (strip a leading provider route prefix). */
export function friendlyModelName(model: ModelCatalogModel | { id: string; name?: string }): string {
  const id = model.id;
  const name = model.name || id;
  if (name === id && id.includes("/")) return id.split("/").slice(1).join("/");
  return name;
}

/** Short display name for a raw "provider/model" route id stored in projections. */
export function friendlyRouteModel(modelId: string): string {
  return modelId.includes("/") ? modelId.split("/").slice(1).join("/") : modelId;
}

/** A turn is finished when a turn/end event sits after the last assistant message. */
export function isHistorySettled(history: HistoryPage): boolean {
  const lastAssistant = [...history.messages].reverse().find((message) => message.role === "assistant");
  if (!lastAssistant || !lastAssistant.text.trim()) return false;
  if (history.lastTurnEndSeq === null) return false;
  return history.lastTurnEndSeq > lastAssistant.seq;
}

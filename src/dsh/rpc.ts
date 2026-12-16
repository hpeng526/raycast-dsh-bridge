import crypto from "node:crypto";
import { buildAuthHeaders } from "./auth";
import { invalidateBaseUrl, resolveBaseUrl } from "./discovery";

export class DshRpcError extends Error {
  status?: number;
  code?: string | number;
  details?: unknown;
}

interface ServerEnvelope {
  type?: string;
  rpcId?: string;
  result?: { ok: true; value?: unknown } | { ok: false; error?: { code?: string | number; message?: string; details?: unknown } };
}

async function rpcOnce<T>(
  baseUrl: string,
  endpoint: string,
  args: Record<string, unknown>,
  timeoutMs: number,
): Promise<T> {
  const headers = buildAuthHeaders(baseUrl);
  const rpcId = "rc-" + crypto.randomUUID();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(baseUrl + "/api/" + endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      redirect: "manual",
      body: JSON.stringify({
        type: "client-request",
        rpcId,
        method: endpoint,
        payload: { args },
      }),
      signal: controller.signal,
    });
    const text = await response.text();
    let envelope: ServerEnvelope | undefined;
    try {
      envelope = JSON.parse(text);
    } catch {
      // An unregistered DSH route returns a plain-text HTTP 404.
    }
    const result = envelope?.type === "server-response" && envelope.rpcId === rpcId
      ? envelope.result
      : undefined;
    if (!response.ok || result?.ok !== true) {
      const failure = result?.ok === false ? result.error : undefined;
      const error = new DshRpcError(
        failure?.message || `DSH RPC 请求失败（HTTP ${response.status}，${endpoint}）`,
      );
      error.status = response.status;
      error.code = failure?.code;
      error.details = failure?.details;
      throw error;
    }
    return result.value as T;
  } catch (error) {
    if (error instanceof DshRpcError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      const timeout = new DshRpcError("连接 DeepSeek Harness 超时，请确认桌面端正在运行。");
      timeout.code = "DSH_TIMEOUT";
      throw timeout;
    }
    const connect = new DshRpcError(
      "无法连接 DeepSeek Harness（" + baseUrl + "）：" + (error instanceof Error ? error.message : String(error)),
    );
    connect.code = "DSH_CONNECT";
    throw connect;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call one canonical Typert endpoint. The DSH port is ephemeral across restarts,
 * so the base URL is auto-discovered (and cached briefly). On a connection
 * failure the cache is invalidated and discovery is retried once.
 */
export async function callEndpoint<T>(
  preferredBaseUrl: string,
  endpoint: string,
  args: Record<string, unknown> = {},
  timeoutMs = 120_000,
): Promise<T> {
  let baseUrl = await resolveBaseUrl(preferredBaseUrl);
  try {
    return await rpcOnce<T>(baseUrl, endpoint, args, timeoutMs);
  } catch (error) {
    if (error instanceof DshRpcError && error.status === undefined && (error.code === "DSH_CONNECT" || error.code === "DSH_TIMEOUT")) {
      invalidateBaseUrl();
      baseUrl = await resolveBaseUrl(preferredBaseUrl, true);
      return rpcOnce<T>(baseUrl, endpoint, args, timeoutMs);
    }
    throw error;
  }
}

import crypto from "node:crypto";
import { buildAuthHeaders } from "./auth";
import { invalidateBaseUrl, resolveBaseUrl } from "./discovery";

export class DshRpcError extends Error {
  code?: string;
  details?: unknown;
}

interface ServerEnvelope {
  type?: string;
  rpcId?: string;
  result?: { ok: true; value?: unknown } | { ok: false; error?: { code?: string; message?: string; details?: unknown } };
}

async function rpcOnce<T>(
  baseUrl: string,
  endpoint: string,
  args: Record<string, unknown>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(baseUrl + "/api/" + endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", ...buildAuthHeaders(baseUrl) },
      body: JSON.stringify({
        type: "client-request",
        rpcId: "rc-" + crypto.randomUUID(),
        method: endpoint,
        payload: { args },
      }),
      signal: controller.signal,
    });
    const text = await response.text();
    let envelope: ServerEnvelope;
    try {
      envelope = JSON.parse(text) as ServerEnvelope;
    } catch {
      throw new DshRpcError("DSH 服务返回了非 JSON 内容（HTTP " + response.status + "）：" + text.slice(0, 200));
    }
    if (!response.ok || envelope.type !== "server-response") {
      throw new DshRpcError("DSH RPC 请求失败（HTTP " + response.status + "）：" + text.slice(0, 300));
    }
    const result = envelope.result;
    if (result && result.ok === false) {
      const error = new DshRpcError(result.error?.message || "DSH RPC 调用失败：" + endpoint);
      error.code = result.error?.code;
      error.details = result.error?.details;
      throw error;
    }
    return (result as { ok: true; value?: T } | undefined)?.value as T;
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
    if (error instanceof DshRpcError && (error.code === "DSH_CONNECT" || error.code === "DSH_TIMEOUT")) {
      invalidateBaseUrl();
      baseUrl = await resolveBaseUrl(preferredBaseUrl, true);
      return rpcOnce<T>(baseUrl, endpoint, args, timeoutMs);
    }
    throw error;
  }
}

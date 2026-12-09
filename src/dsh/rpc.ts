import crypto from "node:crypto";
import { buildAuthHeaders } from "./auth";

export class DshRpcError extends Error {
  code?: string;
  details?: unknown;
}

interface ServerEnvelope {
  type?: string;
  rpcId?: string;
  result?: { ok: true; value?: unknown } | { ok: false; error?: { code?: string; message?: string; details?: unknown } };
}

/**
 * Call one canonical Typert endpoint over the Connection unary RPC carrier:
 * POST /api/<namespace>/<method> with a client-request envelope whose
 * payload is exactly { args: { ...namedParameters } }.
 */
export async function callEndpoint<T>(
  baseUrl: string,
  endpoint: string,
  args: Record<string, unknown> = {},
  timeoutMs = 120_000,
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
      throw new DshRpcError("连接 DeepSeek Harness 超时，请确认桌面端正在运行且端口与偏好设置一致。");
    }
    throw new DshRpcError("无法连接 DeepSeek Harness（" + baseUrl + "）：" + (error instanceof Error ? error.message : String(error)));
  } finally {
    clearTimeout(timer);
  }
}

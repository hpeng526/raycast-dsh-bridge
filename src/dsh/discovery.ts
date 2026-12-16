import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const DSH_AUTH_SIGNATURE = "dsh web authentication required";
const PAIRING_PAGE_TITLES = ["Connect to this Host", "连接到此 Host"];
const PROBE_TIMEOUT_MS = 1200;
const CACHE_TTL_MS = 15_000;

interface LsofPorts {
  deepseek: number[];
  loopback: number[];
}

function isPort(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value < 65536;
}

// Probes are anonymous. A generic HTTP response is never enough to select a host.
async function probe(url: string, init: RequestInit, matches: (response: Response) => Promise<boolean>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, redirect: "manual", signal: controller.signal });
    return await matches(response);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function probeDshPort(port: number): Promise<boolean> {
  const base = "http://127.0.0.1:" + port;
  const rpcId = "rc-probe-" + randomUUID();
  const verified = await probe(base + "/api/session/list", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "client-request",
      rpcId,
      method: "session/list",
      payload: { args: { _request: {} } },
    }),
  }, async (res) => {
    if (res.status === 401) return (await res.text()).includes(DSH_AUTH_SIGNATURE);
    if (!res.ok) return false;
    const reply = await res.json();
    return reply?.type === "server-response" && reply.rpcId === rpcId &&
      reply.result?.ok === true && Array.isArray(reply.result.value?.items);
  });
  if (verified) return true;

  // From 0.2.3-alpha.1, API rejections are generic. Check the DSH login page
  // independently, even if the API probe exhausted its time budget.
  return probe(base + "/", {}, async (res) => {
    if (res.status !== 401 && !res.ok) return false;
    const body = await res.text();
    if (res.status === 401 && body.includes(DSH_AUTH_SIGNATURE)) return true;
    if (res.ok && body.includes("__DSH_BOOT__")) return true;
    const login = body.includes("<dsh-device-pairing") ||
      (body.includes('id="token-form"') && body.includes("dsh-device-pairing")) ||
      (body.includes('id="auth-card"') && body.includes('class="wordmark">HARNESS<'));
    return login && PAIRING_PAGE_TITLES.some((title) => body.includes("<title>" + title + "</title>"));
  });
}

async function probePortsConcurrent(ports: number[]): Promise<number | undefined> {
  const concurrency = 8;
  let index = 0;
  let found: number | undefined;
  const workers = Array.from({ length: Math.min(concurrency, ports.length) }, async () => {
    while (found === undefined && index < ports.length) {
      const port = ports[index++];
      if (await probeDshPort(port)) found ??= port;
    }
  });
  await Promise.all(workers);
  return found;
}

async function lsofLoopbackPorts(): Promise<LsofPorts> {
  const execFileP = promisify(execFile);
  const commands = ["/usr/sbin/lsof", "lsof"];
  let stdout = "";
  for (const cmd of commands) {
    try {
      const result = await execFileP(cmd, ["-nP", "-iTCP", "-sTCP:LISTEN"], {
        timeout: 8000,
        maxBuffer: 4 * 1024 * 1024,
      });
      stdout = result.stdout;
      break;
    } catch {
      // try the next lsof path
    }
  }
  const deepseek = new Set<number>();
  const loopback = new Set<number>();
  for (const line of stdout.split("\n").slice(1)) {
    const match = line.match(/(?:127\.0\.0\.1|localhost|\*|\[::1\]):(\d+)/);
    if (!match) continue;
    const port = Number(match[1]);
    if (!isPort(port)) continue;
    loopback.add(port);
    if (/deepseek/i.test(line.split(/\s+/)[0] ?? "")) deepseek.add(port);
  }
  return { deepseek: [...deepseek], loopback: [...loopback] };
}

function portFromUrl(url: string): number | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
        parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      return undefined;
    }
    return Number(parsed.port || 80);
  } catch {
    return undefined;
  }
}

/** Try the configured loopback port before enumerating local listeners. */
export async function discoverBaseUrl(preferred?: string): Promise<string | undefined> {
  const preferredPort = preferred ? portFromUrl(preferred) : undefined;
  if (preferredPort && await probeDshPort(preferredPort)) return "http://127.0.0.1:" + preferredPort;
  const { deepseek, loopback } = await lsofLoopbackPorts();
  const primary = deepseek.filter((p) => p !== preferredPort);
  const rest = loopback.filter((p) => p !== preferredPort && !deepseek.includes(p));
  const found = await probePortsConcurrent(primary) ?? await probePortsConcurrent(rest);
  return found ? "http://127.0.0.1:" + found : undefined;
}

let cache: { url: string; preferred: string; at: number } | null = null;

/** Cache only verified endpoints, and respect changes to Raycast preferences. */
export async function resolveBaseUrl(preferred = "", force = false): Promise<string> {
  if (!force && cache?.preferred === preferred && Date.now() - cache.at < CACHE_TTL_MS) return cache.url;
  const url = await discoverBaseUrl(preferred);
  if (!url) {
    throw new Error("未找到可验证的 DeepSeek Harness 本地服务。请启动桌面端或检查本地 HTTP 地址。");
  }
  cache = { url, preferred, at: Date.now() };
  return url;
}

/** Drop the cached endpoint after a connection failure so the next call re-discovers. */
export function invalidateBaseUrl(): void {
  cache = null;
}

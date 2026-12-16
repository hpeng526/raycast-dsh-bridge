import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

// Signature returned by the DSH web server on an unauthenticated request.
// Present through the authentication-token gate up to 0.3.x (kept for older hosts).
const DSH_AUTH_SIGNATURE = "dsh web authentication required";
// Titles of the 0.2.2+ pairing page served for unauthenticated GET /. The page
// is locale-rendered, so both variants are accepted; the API-route probe below
// is the locale-independent primary signal.
const PAIRING_PAGE_TITLES = ["Connect to this Host", "\u8fde\u63a5\u5230\u6b64 Host"];
// Plain-text bodies the 0.2.2+ WebServer authorize waterfall answers with on a
// rejected request (401 unauthorized / 403 forbidden / 503 unavailable).
const WATERFALL_REJECTIONS = new Set(["unauthorized", "forbidden", "authentication unavailable"]);
const PROBE_TIMEOUT_MS = 1200;
const CACHE_TTL_MS = 15_000;

interface LsofPorts {
  deepseek: number[];
  loopback: number[];
}

function isPort(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value < 65536;
}

async function probeDshPort(port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // Primary probe (0.2.2+ / 0.3.x): the WebServer authorize waterfall answers
    // an unauthenticated API request with a locale-independent plain-text
    // rejection. An admitted (2xx) response also proves a DSH host answered the
    // canonical route.
    const api = await fetch("http://127.0.0.1:" + port + "/api/session/list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: "rc-probe-" + port,
        method: "session/list",
        payload: { args: { _request: {} } },
      }),
      signal: controller.signal,
    });
    if (api.ok) return true;
    if (api.status === 401 || api.status === 403 || api.status === 503) {
      const text = (await api.text().catch(() => "")).trim();
      if (WATERFALL_REJECTIONS.has(text) || text.includes(DSH_AUTH_SIGNATURE)) return true;
    }
    // Page probe: older hosts (and the 0.2.2+ pairing page) answer GET / with
    // a recognisable body.
    const res = await fetch("http://127.0.0.1:" + port + "/", {
      signal: controller.signal,
      redirect: "manual",
    });
    if (res.status === 401) {
      const body = await res.text().catch(() => "");
      return (
        body.includes(DSH_AUTH_SIGNATURE) ||
        PAIRING_PAGE_TITLES.some((title) => body.includes(title))
      );
    }
    if (res.ok) {
      const body = await res.text().catch(() => "");
      return body.includes("__DSH_BOOT__") || body.includes("DeepSeek");
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function probePortsConcurrent(ports: number[]): Promise<number | undefined> {
  const concurrency = 8;
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, ports.length) }, async () => {
    while (index < ports.length) {
      const port = ports[index++];
      if (await probeDshPort(port)) return port;
    }
    return undefined;
  });
  const results = await Promise.all(workers);
  return results.find((p): p is number => typeof p === "number");
}

async function lsofLoopbackPorts(): Promise<LsofPorts> {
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
    if (parsed.port) return Number(parsed.port);
    return parsed.protocol === "https:" ? 443 : 80;
  } catch {
    return undefined;
  }
}

/**
 * Discover the live DSH web server port. DSH picks an ephemeral loopback port
 * on every launch (e.g. 50019, 64749), so a fixed configured port is only a
 * hint. We verify candidates with the DSH 401 signature before using them.
 */
export async function discoverBaseUrl(preferred?: string): Promise<string | undefined> {
  const preferredPort = preferred ? portFromUrl(preferred) : undefined;
  const { deepseek, loopback } = await lsofLoopbackPorts();

  // Fast path: configured port and ports owned by the DeepSeek process.
  const fastCandidates = [preferredPort, ...deepseek].filter((p): p is number => typeof p === "number" && isPort(p));
  for (const port of [...new Set(fastCandidates)]) {
    if (await probeDshPort(port)) return "http://127.0.0.1:" + port;
  }

  // Slow path: probe every loopback listening port reported by lsof.
  const rest = loopback.filter((p) => !fastCandidates.includes(p));
  const found = await probePortsConcurrent(rest);
  if (found) return "http://127.0.0.1:" + found;
  return undefined;
}

let cache: { url: string; at: number } | null = null;

/** Resolve the base URL, caching the verified endpoint for a short window. */
export async function resolveBaseUrl(preferred?: string, force = false): Promise<string> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.url;
  const discovered = await discoverBaseUrl(preferred);
  const url = discovered ?? preferred?.trim() ?? "http://127.0.0.1:50019";
  cache = { url, at: Date.now() };
  return url;
}

/** Drop the cached endpoint after a connection failure so the next call re-discovers. */
export function invalidateBaseUrl(): void {
  cache = null;
}

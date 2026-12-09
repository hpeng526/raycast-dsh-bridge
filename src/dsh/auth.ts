// DSH web authentication for the Raycast bridge.
// Mirrors @deepseek-ai/dsh-client-connection/src/browser-auth.ts:
// a durable HMAC-SHA256 signing secret lives in ~/.dsh/.credentials.yaml
// (record key "client-connection/browser-session"); we mint a signed v1
// browser cookie for the loopback authority on every request.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface DshAuthHeaders {
  Cookie: string;
}

export function encodeBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function decodeBase64Url(value: string): Buffer {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  return Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/") + padding, "base64");
}

/** Read the durable browser-session HMAC secret (32 bytes) from the DSH credential store. */
export function readBrowserSecret(home: string = os.homedir()): Buffer {
  const file = path.join(home, ".dsh", ".credentials.yaml");
  const raw = fs.readFileSync(file, "utf8");
  const lines = raw.split("\n");
  let inRecord = false;
  for (const line of lines) {
    if (/^  client-connection\/browser-session:/.test(line)) {
      inRecord = true;
      continue;
    }
    if (inRecord && /^  \S/.test(line) && !/^    /.test(line)) {
      inRecord = false;
    }
    if (inRecord) {
      const match = line.match(/^\s+secret:\s*([A-Za-z0-9_-]+)\s*$/);
      if (match) {
        const secret = decodeBase64Url(match[1]);
        if (secret.byteLength === 32) return secret;
      }
    }
  }
  throw new Error(
    "未找到 DSH 浏览器签名密钥（~/.dsh/.credentials.yaml 中的 client-connection/browser-session）。请先打开一次 DeepSeek Harness 桌面端。",
  );
}

export function cookieNameForAuthority(authority: string): string {
  return "dsh-auth-" + encodeBase64Url(crypto.createHash("sha256").update(authority).digest());
}

export interface ForgedCookie {
  name: string;
  value: string;
}

/** Forge a signed v1 browser cookie (the shared owner Peer) for the given host:port authority. */
export function forgeBrowserCookie(
  authority: string,
  secret: Buffer,
  ttlMs: number = 30 * 24 * 60 * 60 * 1000,
  now: number = Date.now(),
): ForgedCookie {
  const payload = { version: 1 as const, authority, issuedAt: now, expiresAt: now + ttlMs };
  const body = encodeBase64Url(Buffer.from(JSON.stringify(payload), "utf8"));
  const signature = encodeBase64Url(crypto.createHmac("sha256", secret).update(body).digest());
  return { name: cookieNameForAuthority(authority), value: "v1." + body + "." + signature };
}

/** Build request headers carrying a valid DSH auth cookie for the configured base URL. */
export function buildAuthHeaders(baseUrl: string): DshAuthHeaders {
  const authority = new URL(baseUrl).host; // host:port — must match the Host header
  const secret = readBrowserSecret();
  const cookie = forgeBrowserCookie(authority, secret);
  return { Cookie: cookie.name + "=" + cookie.value };
}

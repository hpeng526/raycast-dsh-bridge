// Offline only. Replace the Raycast and OS boundaries before loading the bridge.
// The node:test worker owns these mocks. No listeners, credentials or user sessions are opened.
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const childProcess = require("node:child_process");

let listeners, requests, respond;
const preferred = "http://127.0.0.1:12345";
const workspace = randomUUID();
const config = require.resolve("../.test-build/dsh/config");
require.cache[config] = { loaded: true, exports: {
  getDshConfig: () => ({ baseUrl: preferred, defaultWorkspaceId: workspace }),
} };
childProcess.execFile = (_file, _args, _options, done) => done(null, { stdout: "COMMAND\n" + listeners });
require("../.test-build/dsh/auth").buildAuthHeaders = () => ({ Cookie: "mock" });
const discovery = require("../.test-build/dsh/discovery");
const api = require("../.test-build/dsh/api");
const { DshRpcError } = require("../.test-build/dsh/rpc");

global.fetch = async (url, opts) => {
  const body = opts.body ? JSON.parse(opts.body) : {};
  const request = { url, ...opts, ...body };
  requests.push(request);
  return respond(request);
};

const reply = (rpcId, result, status = 200) =>
  Response.json({ type: "server-response", rpcId, result }, { status });
const success = (req, value) => reply(req.rpcId, { ok: true, value });
const methods = () => requests.filter(r => r.headers?.Cookie).map(r => r.method);
const catalog = { groups: [], failures: [], routableProviders: [], default: {
  provider: "fixture", model: randomUUID(), reasoningEffort: "high",
} };

beforeEach(() => {
  listeners = "";
  requests = [];
  discovery.invalidateBaseUrl();
  respond = () => { throw new Error("unexpected request"); };
});

function rpc(handler) {
  respond = req => req.headers?.Cookie ? handler(req) : success(req, { items: [] });
}

test("current catalog goes straight to models/catalog, using cached discovery", async () => {
  rpc(req => success(req, catalog));
  assert.deepEqual(await api.getModelCatalog(), catalog);
  await api.getModelCatalog();
  assert.deepEqual(methods(), ["models/catalog", "models/catalog"]);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(req => req.redirect === "manual"));
});

for (const code of [undefined, "method-not-found", "METHOD_NOT_FOUND", -32601]) {
  test("fallback on " + (code ?? "plain 404"), async () => {
    rpc(req => {
      if (req.method === "session/modelCatalog") return success(req, catalog);
      if (code === undefined) return new Response("not found", { status: 404 });
      return reply(req.rpcId, { ok: false, error: { code } });
    });
    assert.deepEqual(await api.getModelCatalog(), catalog);
    assert.deepEqual(methods(), ["models/catalog", "session/modelCatalog"]);
  });
}

for (const [status, code] of [[401], [403], [503], [302], [200, "provider-error"],
  [404, "provider-not-found"], [403, "method-not-found"], [200, "DSH_CONNECT"]]) {
  test("no fallback on " + status + " " + (code ?? "non-RPC response"), async () => {
    rpc(req => code ? reply(req.rpcId, { ok: false, error: { code, message: "method not found" } }, status)
      : new Response("method not found", { status }));
    await assert.rejects(api.getModelCatalog(), err =>
      err instanceof DshRpcError && err.status === status && err.code === code);
    assert.deepEqual(methods(), ["models/catalog"]);
  });
}

for (const [name, code] of [["AbortError", "DSH_TIMEOUT"], ["TypeError", "DSH_CONNECT"]]) {
  test("rediscover once on " + code + " without switching API", async () => {
    rpc(() => { throw Object.assign(new Error("offline"), { name }); });
    await assert.rejects(api.getModelCatalog(), { code });
    assert.deepEqual(methods(), ["models/catalog", "models/catalog"]);
    assert.equal(requests.length, 4);
  });
}

test("never accept generic pages, rejection text, redirect, or unrelated RPC", async () => {
  for (const [status, text] of [[200, "DeepSeek"], [401, "unauthorized"], [403, "forbidden"],
    [503, "authentication unavailable"], [200, "<title>Connect to this Host</title>"],
    [302, "__DSH_BOOT__"], [200, JSON.stringify({ type: "server-response", rpcId: "wrong",
      result: { ok: true, value: { items: [] } } })]]) {
    respond = () => new Response(text, { status });
    await assert.rejects(api.getModelCatalog(), /未找到可验证/);
  }
  assert.ok(requests.every(r => !r.headers?.Cookie && r.redirect === "manual"));
});

test("legacy signature and bilingual pairing pages verify protected DSH", async () => {
  respond = () => new Response("dsh web authentication required; reopen the URL printed by dsh web.", { status: 401 });
  assert.equal(await discovery.discoverBaseUrl(preferred), preferred);
  for (const title of ["连接到此 Host", "Connect to this Host"]) {
    respond = req => new Response(req.body ? "unauthorized" :
      "<title>" + title + "</title><dsh-device-pairing></dsh-device-pairing>", { status: 401 });
    assert.equal(await discovery.discoverBaseUrl(preferred), preferred);
  }
});

test("a timed-out API probe leaves a fresh time budget for the page", { timeout: 5000 }, async () => {
  respond = req => req.body ? new Promise((_, reject) =>
    req.signal.addEventListener("abort", () => reject(req.signal.reason))) :
    new Response(req.signal.aborted ? "" : "__DSH_BOOT__");
  assert.equal(await discovery.resolveBaseUrl(preferred), preferred);
  assert.notEqual(requests[0].signal, requests[1].signal);
});

test("prefer configured address then DeepSeek process before other listeners", async () => {
  listeners = "Other 1 user TCP 127.0.0.1:4567 (LISTEN)\nDeepSeek 2 user TCP *:3456 (LISTEN)";
  respond = req => req.url.startsWith(preferred) ? new Response("forbidden", { status: 403 })
    : success(req, { items: [] });
  assert.equal(await discovery.resolveBaseUrl(preferred), "http://127.0.0.1:3456");
  assert.deepEqual(requests.map(r => new URL(r.url).port), ["12345", "12345", "3456"]);
  assert.equal(await discovery.resolveBaseUrl("http://localhost:4567"), "http://127.0.0.1:4567");
});

test("no unverified or fixed fallback when discovery fails", async () => {
  await assert.rejects(discovery.resolveBaseUrl("http://example.invalid"), /未找到可验证/);
  await assert.rejects(discovery.resolveBaseUrl(), /未找到可验证/);
  assert.equal(requests.length, 0);
});

test("a token-only DSH login page is recognized without a pairing element", async () => {
  respond = req => new Response(req.body ? "unauthorized" :
    '<title>Connect to this Host</title><form id="token-form"></form>' +
    "<script>document.querySelector('dsh-device-pairing')</script>", { status: 401 });
  assert.equal(await discovery.resolveBaseUrl(preferred), preferred);
});

test("do not retry the old route again if it fails", async () => {
  rpc(req => new Response("not found", { status: req.method === "models/catalog" ? 404 : 403 }));
  await assert.rejects(api.getModelCatalog(), { status: 403 });
  assert.deepEqual(methods(), ["models/catalog", "session/modelCatalog"]);
});

// Replace both machine-local smoke tests with an isolated in-memory session.
// Only the generated session may change, even if a prompt or assertion fails.
async function exerciseConversation(selection) {
  const original = (await api.getModelCatalog()).default;
  const sid = await api.createSession();
  try {
    await api.selectSessionModel(sid, selection);
    await api.sendPrompt(sid, "ping");
    const history = await api.getHistory(sid);
    assert.equal(history.messages.at(-1)?.text, "pong");
  } finally {
    try {
      await api.selectSessionModel(sid, original);
    } finally {
      await api.archiveSession(sid);
    }
  }
}

for (const failure of ["none", "prompt", "assertion", "restore", "archive"]) {
  test("temporary session isolation, failure=" + failure, async () => {
    const sid = randomUUID();
    const selection = { provider: "fixture", model: randomUUID() };
    const writes = [];
    const restored = { sessionId: sid, ...catalog.default };
    rpc(req => {
      const request = req.payload.args.request;
      const error = () => reply(req.rpcId, { ok: false, error: { code: "fixture-" + failure } });
      switch (req.method) {
        case "models/catalog": return success(req, catalog);
        case "session/create":
          assert.deepEqual(request, { workspaceId: workspace });
          return success(req, { sessionId: sid });
        case "session/selectModel":
          writes.push(request);
          if (writes.length === 2 && failure === "restore") return error();
          return success(req, { selected: request });
        case "session/prompt":
          assert.equal(request.sessionId, sid);
          return failure === "prompt" ? error() : success(req, {});
        case "session/events":
          assert.equal(request.address.sessionId, sid);
          return success(req, { records: [{ type: "assistant/message", seq: 1, data: {
            turn: 1, message: { content: [{ type: "text", text: failure === "assertion" ? "wrong" : "pong" }] },
          } }] });
        case "workspace/archiveSession":
          writes.push(request);
          return failure === "archive" ? error() : success(req, {});
        default: assert.fail(req.method);
      }
    });
    const run = exerciseConversation(selection);
    if (failure === "none") await run;
    else await assert.rejects(run, { code: failure === "assertion" ? "ERR_ASSERTION" : "fixture-" + failure });
    assert.deepEqual(writes, [{ sessionId: sid, ...selection }, restored, { sessionId: sid }]);
  });
}

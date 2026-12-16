# DSH Bridge for Raycast

[![Build](https://github.com/hpeng526/raycast-dsh-bridge/actions/workflows/build.yml/badge.svg)](https://github.com/hpeng526/raycast-dsh-bridge/actions/workflows/build.yml)

![DSH Bridge icon](assets/icon.png)

A [Raycast](https://www.raycast.com) extension that bridges the **DeepSeek Harness (DSH) desktop app** workspace into Raycast. Browse every conversation of your DSH workspace, read full histories, switch models, and send new messages — all without leaving the keyboard. Messages are executed by the DSH agent in the same workspace, so Raycast and the DSH desktop app share the exact same conversations.

> Community project, not affiliated with DeepSeek or Raycast.

## Features

- **Conversation history** — list sessions across workspaces by default with titles, relative times, running status, model and archived state; search by title or content.
- **Two reading modes**
  - *Turn list* (default): a Raycast master-detail list that opens on the **latest turn** (Raycast selects and scrolls to it automatically), with per-turn full Markdown.
  - *Continuous transcript*: the whole conversation as one Markdown view, defaulting to newest-first (Raycast's Detail view has no programmatic scroll-to-bottom), with a newest-first / chronological toggle.
- **Continue any conversation** — send a message from any session; the composer's model dropdown defaults to the session's current model and only calls the model API when you explicitly change it.
- **New conversation** — create a session in the default workspace and send the first message; the session is created lazily on first submit, so merely opening the command never leaves an empty session.
- **Model selection** — pick from the live provider/model catalog (grouped by provider), with reasoning-effort selection (low / medium / high) for models that support it.
- **Live updates** — polling refreshes the open conversation while a turn is running (1.5 s) and when idle (4 s); stop an active turn, copy a turn or the full transcript, copy the session id, or jump back to the DSH desktop app via the dsh://open URL scheme.
- **No API keys in the extension** — it reuses the local DSH credential store and talks only to loopback.

## How it works

The DSH desktop app runs a local web/RPC server on a port that can change at each launch. The web client talks to a Typert-style JSON RPC over HTTP:

    POST /api/<namespace>/<method>
    Content-Type: application/json

    { "type": "client-request", "rpcId": "...", "method": "session/list",
      "payload": { "args": { } } }

Relevant endpoints used by this extension:

| Endpoint | Purpose |
| --- | --- |
| session/list | List sessions with titles, projections, running/archived state |
| session/projections | Authoritative current model selection for a session |
| session/events | Message-aligned history pages (user/assistant/tool events) |
| session/create | Create a session in a workspace |
| session/prompt | Admit a user prompt into a session |
| session/cancel | Cancel the active turn |
| models/catalog | Live provider/model catalog, with session/modelCatalog as the legacy fallback |
| session/selectModel | Select a model (and optional reasoning effort) |
| workspace/archiveSession | Archive a session |

### Authentication

The DSH web server protects /api with a signed browser cookie. On first launch DSH creates a durable HMAC-SHA256 signing secret in ~/.dsh/.credentials.yaml (record client-connection/browser-session). This extension reads that secret locally and mints a signed v1 cookie for the loopback authority — the same cookie the DSH web UI uses. Nothing is sent anywhere except 127.0.0.1, and no credential is ever written into the repository or transmitted off-machine.

The default workspace is resolved from ~/.dsh/storages/workspace.json (override the path in preferences if needed).

### Compatibility

The version boundaries below come from upstream source tags. The offline tests use simulated responses. This patch has not been tested against a running DSH instance.

- DSH 0.2.3-alpha.1 introduced web authorization and the pairing page. Discovery checks the configured loopback HTTP port, DeepSeek listeners, then remaining local listeners. It verifies a matching session-list RPC reply, a legacy DSH authentication marker or a DSH page signature. Generic HTTP status codes and login messages are insufficient. Redirects are disabled.
- DSH 0.2.3-alpha.4 moved the catalog to `models/catalog`. The bridge tries `session/modelCatalog` only for a missing route (HTTP 404) or an explicit method-not-found code. Authentication, provider and transport errors propagate.
- Both probes have separate 1.2-second timeouts. A verified address is cached for 15 seconds. Connection failures trigger one rediscovery. If no host can be verified, check that DSH is running and the optional address is current.

## Requirements

- macOS with the **DeepSeek Harness desktop app** installed and running (the local server must be reachable).
- [Raycast](https://www.raycast.com) (built against @raycast/api 2.x).
- Node.js **>= 22.22.2** and npm, only if you build/run from source.

## Getting started (development)

    git clone git@github.com:hpeng526/raycast-dsh-bridge.git
    cd raycast-dsh-bridge
    npm install
    npm run dev

npm run dev runs ray develop: Raycast loads the extension from this folder, and saving a file hot-reloads it. The two commands appear in Raycast search as **DSH 对话历史** and **DSH 发起新对话**.

Make sure the DSH desktop app is running before opening a command. The extension **auto-discovers the ephemeral DSH port** (the port changes on every DSH restart); only set **DSH 本地服务地址** in Raycast → Settings → Extensions → DSH Bridge → Preferences if auto-discovery fails.

## Offline checks

    npm test

This compiles TypeScript and runs Node tests against a mock transport. Tests replace Raycast preferences, listener enumeration and authentication, and keep session and model changes in memory. No running DSH or model provider is required.

## Build a package

    npm run bundle   # produces dsh-bridge.rayext
    npm run build    # type-check + build only
    npm run lint     # validate manifest and lint source

On public Raycast builds, importing a .rayext bundle via *Import Extension* may be restricted to internal builds; the supported local workflow is npm run dev. You can also import the compiled extension **folder** (the unzipped bundle containing package.json and the compiled sessions.js / new-chat.js) through the *Import Extension* command, which opens a directory picker.

## Commands & shortcuts

| Command | Description |
| --- | --- |
| **DSH 对话历史** (sessions) | Searchable session list; enter a session to browse turns |
| **DSH 发起新对话** (new-chat) | Compose the first message of a new workspace session |

Inside a session:

- **⌘N** — open the message composer (model dropdown defaults to the session model)
- **⌘M** — open the model picker (with reasoning effort)
- **⌘R** — refresh history
- **⌘K** — all actions (copy turn/transcript/session id, stop generation, open DSH)

## Preferences

| Key | Default | Description |
| --- | --- | --- |
| baseUrl | empty (auto-detect) | DSH local web server address; leave empty to auto-discover the changing port |
| workspacePath | empty | Override the default workspace path; empty reads ~/.dsh/storages/workspace.json |
| showAllWorkspaces | true | Show sessions from all workspaces; non-default-workspace conversations appear under a separate section (turn off for a default-workspace-only list) |

## Privacy & security

- All network traffic is loopback (127.0.0.1).
- The extension reads ~/.dsh/.credentials.yaml (signing secret) and ~/.dsh/storages/workspace.json (workspace registry) and local session title caches.
- No telemetry, no analytics, no third-party network calls.
- The repository contains no secrets, personal paths, or session data; offline tests are tracked under `tests/`. Machine-specific scripts and screenshots stay local.

## Project structure

    src/
      dsh/
        auth.ts      # local HMAC cookie signing for the DSH web transport
        config.ts    # preferences + workspace registry
        discovery.ts # loopback discovery and verified endpoint cache
        rpc.ts       # Typert-over-Connection unary RPC client
        api.ts       # session/history/model domain API and turn grouping
        format.ts    # Markdown rendering (turns / continuous transcript)
      sessions.tsx   # command: session list + turn master-detail ChatView
      new-chat.tsx   # command: new conversation flow
      compose.tsx    # message composer with controlled model dropdown
      model-picker.tsx
      transcript.tsx # continuous Markdown transcript view
    icon.png         # extension icon
    assets/icon.png  # bundled icon asset

## Troubleshooting

- **Cannot connect to DeepSeek Harness** — start the DSH desktop app and confirm its local server port; update the baseUrl preference if needed.
- **401 / authentication required** — open the DSH desktop app once so it creates ~/.dsh/.credentials.yaml; the extension signs cookies with that secret.
- **Empty session list** — check that the DSH workspace path matches the preference/registry; enable *show all workspaces* to debug.
- **Missing executable after folder import** — import a folder that contains the compiled sessions.js / new-chat.js (or use npm run dev from the source project).

## License

[MIT](LICENSE)

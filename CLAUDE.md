# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Panorama is a **multi-user** project management and notes application built with **Meteor 3** and **React 18**. It features semantic search via Qdrant, AI integration (DeepSeek chat, OpenAI embeddings, optional local Ollama), budget imports, in-app alarms, and Electron desktop support.

**Stack**: Meteor standard structure (imports/api for server, imports/ui for client, server/main.js, client/main.jsx, electron/ for desktop, docs/ for documentation). Commands: see package.json.

## Deployment Architecture

Two instances (local Electron + remote VPS at `panorama.mickaelfm.me`) share the **same remote MongoDB** on the VPS. All ~35 collections live in the remote DB. Qdrant also runs on the VPS. See `start-local.sh` for local setup, `.deploy/mup.js` for remote config.

### Known Limitations

- **No EMAIL_URL**: verification and reset password emails print to server console only
- **Client errors are never persisted**: the `errors` collection is fed only by the server `console.error` override (`imports/api/errors/serverConsoleOverride.js`). The `errors.insert` method has no caller anywhere, so a toast shown in the UI leaves no trace in the DB.

### Local Crash Diagnosis ("Panorama went down")

- **Where to read**: `~/Library/Logs/Panorama/lifecycle.log`, written by `start-local.sh` and kept across launches. It records `START`, `WATCHDOG` restarts (server died, usually on wake from sleep), `LOOP EXIT` (which process died, with exit code/signal), plus `MEM` lines every 15 min of awake time and `REBUILD` lines on wake-recovery restarts (memory footprint of the meteor tool and of the whole tree). The macOS crash reports are in `~/Library/Logs/DiagnosticReports/node-*.ips`; filter on `coalitionName: com.mickaelfm.panorama` (as of 2026-09-29, the other `node-*` reports were node processes started from a Kova terminal, not Panorama). Since v1.4.1 (2026-10-12), the same folder also keeps timestamped `server.log` (Meteor stdout/stderr) and `electron.log` (Electron main process), both teed by `start-local.sh`, and `renderer.log` (window console warnings/errors, did-fail-load, render-process-gone, unresponsive), written by `electron/main.js`. Files over 20 MB are rotated to `.1` at launch. The `errors` collection only holds server `console.error`, and its timestamps are UTC.
- **Meteor tool memory leak (found 2026-12-22, fixed 2026-12-23)**: the linker caches one parsed copy of the server bundle per content hash (`getPrelinkedOutputCached` in meteor-tool `isobuild/linker.js`, 4096 entries, no size limit), about 119 MB each. The restart timestamp was inside the bundle, so every wake-recovery restart added a copy (4.2 GB after 11 days). The trigger now lives in `private/devRestartTrigger.txt`, watched by Meteor but not bundled: never import it. After the fix, three restarts gave an unchanged bundle hash and +90, +4, +10 MB. Real server code edits still add one copy each. **Measure with `footprint <pid>`, never RSS**: RSS ignores swapped and compressed memory (98 MB RSS for 4202 MB of footprint), and the `MEM`/`REBUILD` lines of `lifecycle.log` logged RSS until 2026-12-23 (`tool_rss`, now `tool_footprint`).
- **Earlier OOM history (2026-07 to 2026-10, RSS-based)**: the meteor tool (the node process that is the direct child of npm, not the app server) died of a V8 OOM (`FatalProcessOutOfMemory`, exit 134) on 2026-07-18, 2026-09-29 07:22 and 2026-09-30 10:42. **Leak hypothesis ruled out at the time, wrongly** (2026-09-30): over a 21 h session the tool's baseline RSS stayed flat at ~125-130 MB between rebuilds. **What the log shows instead**: each wake-recovery rebuild alone spikes the tool (1.2, 5.0, 6.6, 5.0, 2.0, 3.3 GB RSS sampled within 5 s of the trigger on the morning of 2026-09-30), and a spike can cross the 8 GB heap cap (`TOOL_NODE_FLAGS`): the 10:42 OOM hit 30 s after a `REBUILD` sampled at 3.3 GB. Every sleep, even a one-minute DarkWake, triggers one (6 rebuilds that morning, 3 of them within 7 min). **Likely cause (2026-09-30)**: the rspack server bundle `_build/main-dev/server-rspack.js` was 40 MB with a 46 MB source map, 32 of its 36 MB of sources being `googleapis` (every Google API). On each server rebuild the meteor tool re-reads that bundle and parses its map (`babel-compiler` skips transpiling rspack output but still `JSON.parse`s the `.map`); the OOM stack goes through a WASM call, consistent with source-map processing. **Fix applied**: `rspack.config.js` externalizes `googleapis` (`Meteor.compileWithMeteor`); a one-off build gave a 7.4 MB bundle and a 6.9 MB map. **First results** (session started 2026-10-02 15:38 with the fix, 7.4 MB bundle): the two wake-recovery `REBUILD`s sampled 755 MB and 1040 MB tool RSS (vs 2-6.6 GB before), no OOM after 27 h. **Check of 2026-10-08**: no Panorama OOM in 6 days with the fix (the `node-*` OOM reports of 10-06 and 10-08 are Kova), 18 rebuilds in the session started 2026-10-05 22:21. Tool peaks mostly 0.8-2.4 GB, highest 2.77 GB (2026-10-08 20:37), vs 2-6.6 GB before. To watch: on the night of 10-05, six rebuilds in 2 h climbed 0.77 -> 1.6 GB and the tool stayed at ~1.35 GB for 6 h before falling back to 271 MB at 08:44; rapid rebuilds still stack up. Raising the heap cap would only move the threshold.
- **Separate, known issue**: the app server dies on wake (the Mongo connection breaks while the Mac sleeps). `server/wakeRecovery.js` and the watchdog in `start-local.sh` restart it by rewriting `private/devRestartTrigger.txt`, which is why that file shows up as modified in git.
- **Network drop without sleep (2026-10-12, cause not found)**: two Wi-Fi switches (08:02-08:09, 08:24 to a captive-portal network) dropped the Mongo tunnel; autossh reopened it at 08:26 and the server's Mongo sockets came back, but the Panorama page stayed on its loading bar ("0 projects") until the app was closed at 12:23. Wake-recovery (clock drift) and the curl-only watchdog could not see it. Ruled out by the `errors` collection: a write fence stuck in `_waitUntilCaughtUp` (it logs "change stream catching up took too long" every 10 s; none). Still open, read in code but not measured: a presence method without `unblock()` holding the DDP session queue (fixed in v1.4.1), or `panorama.getOverview` alone stuck. What v1.4.1 adds so the next occurrence is diagnosable and self-healing: the logs above, a 20 s timeout + Retry on the Panorama page, a 60 s periodic `ddp.ping` probe in `imports/ui/ddpKeepAlive.js`, and `GET /healthz` (`server/healthCheck.js`, dev only: upserts a doc in the `healthBeats` collection and waits for its own observer to see it), polled every 15 s by the watchdog, which restarts the server after 60 s of failure if the VPS answers on port 22. Next time: read `renderer.log` and `server.log` around the drop, and `lifecycle.log` for `WATCHDOG Mongo round-trip` lines.

### File Storage

Files are stored on the VPS filesystem (`/var/www/panorama/files/`). Two modes:
- **VPS (remote)**: files written directly to disk. Internal HTTP API (`/api/files/*`) serves requests from the local instance, protected by `X-API-Key` header.
- **Local (Electron)**: `PANORAMA_FILES_URL` + `PANORAMA_FILES_API_KEY` env vars set → file operations delegated to VPS via HTTP (`remoteFileClient.js`).
- **Dev/Test**: no env vars → local filesystem (`~/PanoramaFiles`).

Key files: `imports/api/files/methods.js` (branching logic), `imports/api/files/remoteFileClient.js` (HTTP client), `imports/api/files/internalRoutes.js` (VPS routes).

### Direct Database Access (fallback)

If MCP tools are insufficient, you can access the DB directly via mongosh. Credentials in `~/.env.secrets`. Use **string IDs** (not `ObjectId`) for Meteor compatibility. Since 2026-08-15 Mongo listens only on the VPS loopback (`start-local.sh:7-8`): go through the SSH tunnel that `start-local.sh` opens on `localhost:27018`, without TLS. The old public URL `panorama.mickaelfm.me:27018` times out (checked 2026-10-12). The `errors` collection is not exposed by `tool_collectionQuery`, so this is the way to read it.
```bash
source ~/.env.secrets; mongosh "mongodb://$PANORAMA_MONGO_USER:$PANORAMA_MONGO_PASS@localhost:27018/panorama?authSource=admin&directConnection=true"
```

## Architecture Overview

### Data Layer (Meteor Collections)

- Server methods are **async** and use `insertAsync`, `updateAsync`, `removeAsync`, `findOneAsync`, `countAsync`
- **All collections** have `userId` field. Auth helpers in `imports/api/_shared/auth.js`: `ensureLoggedIn(userId)`, `ensureOwner(collection, docId, userId)`. Publications filter by `this.userId`. Exception: `appPreferences` is a global singleton (no userId)
- Client uses `useTracker`, `useFind`, and custom hooks like `useSingle()` for reactive queries
- **`tasks.author` is required** (free text, since 2026-12-05): `tasks.insert` throws `author-required` without it. The app's own create paths send `'UI Pano'`; MCP callers (`tool_createTask`) and `pano add` name the skill, agent or session creating the task. Older tasks have no author.
- **A task an agent creates is never lost nor doubled**: `tool_createTask` dedupes on `requestId` (stored as `clientRequestId`) and on same title + author + project within 10 min (`deduplicated: true`); `tool_createTask`/`tool_updateTask` answer success with `indexWarning` when only search indexing failed (the write is saved, `vectorStore.js` queues the index retry). `pano` sends a `requestId` on every creation and, when the server is unreachable, queues it in `~/.local/state/pano/pending-tasks.jsonl` (exit 5) and replays it on its next call.
- Collections: see imports/api/* (projects, tasks, notes, noteSessions, noteLines, situations, people, teams, budget, calendar, alarms, files, links, chats, userLogs, emails, appPreferences, userPreferences, errors)

### AI Integration

Uses a **proxy pattern** — import from `imports/api/_shared/llmProxy.js`: `chatComplete({system, messages, temperature, maxTokens})`, `embed([texts])`. Do NOT call a provider directly. Providers live in `imports/api/_shared/aiCore.js` (`providers`: `ollama`, `openai`, `deepseek`), config resolution in `imports/api/_shared/config.js`, health-check/fallback routing in `llmProxy.js`. All chat goes to DeepSeek (`deepseek/deepseek-v4.1-flash-1017`, same model as the omp config via OpenRouter; key from `settings.deepseek.apiKey` or `OPENROUTER_API_KEY`), including the chat agent (`imports/api/chat/chatAgent.js`), unless the mode is local (Ollama). Embeddings stay on OpenAI (`text-embedding-3-large`). The Web page stays on Perplexity (`sonar-pro`), because it needs live web search.

### Semantic Search (Qdrant)

- Abstractions in `imports/api/search/vectorStore.js`: `embedText(text)`, `upsertDoc({kind, id, text, projectId})`, `deleteDoc(kind, id)`
- Qdrant payloads include `userId`, all searches filter by userId
- **Manual reindexing required** when switching embedding models (Preferences > Qdrant > Rebuild)
- Fallback to `search.instant` when Qdrant unavailable
- **URLs**: Local (Mick): `http://localhost:16333` via autossh tunnel (port 16333 → VPS 6333), configuré dans `start-local.sh`. Production (VPS): `http://organizer-qdrant:6333` (Docker internal, env `QDRANT_URL` in `.deploy/mup.js`). Version VPS: v1.16.3. Qdrant REST API accessible via curl sur ces URLs.
- **Collection naming**: `panorama` (remote mode) or `panorama_<model_name>` (local mode)
- **Client lib**: `@qdrant/js-client-rest` v1.15+
- **Quality loop**: `tool_searchHealth`, `tool_searchQualityTest` (async, returns a `runId` to poll), `tool_searchQualityRun`/`tool_searchQualityRuns`, `tool_searchDiagnoseIndexing`, `tool_searchAutoFix`, `tool_searchReindex`/`tool_searchIndexStatus`. Runs are persisted in `searchQualityRuns` (UI runs included). See `docs/features/13-feat-search.md`

### UI Component Patterns

- **One component = one directory**: `ComponentName/ComponentName.jsx` + `ComponentName.css`
- **No inline styles**: All styling via CSS classes
- **Always use CSS variables** (`var(--panel)`, `var(--text)`, `var(--border)`, etc.) — never hardcode hex/rgb (light/dark theme support)
- **Never use `window.alert`/`window.confirm`** — use `Modal` component for confirmations, `Notify` for toasts
- Other reusable components: `Card`, `InlineEditable`, `Collapsible`, `.scrollArea` utility class
- Follow spacing tokens: 8, 12, 16, 24px

### React Hooks

- **Always call hooks at top-level** (never conditionally)
- Use `useSingle(getCursor)` for queries returning one document
- Use neutral selectors (`{_id: '__none__'}`) when params are absent to maintain stable hook order
- **`useSubscribe` returns isLoading, not isReady**: `sub()` returns `true` while loading. Use `!sub()` for ready check.

### Configuration System

Two preference collections:
- **`userPreferences`** (per-user): `theme`, `openaiApiKey`, `anthropicApiKey`, `perplexityApiKey`, `ai` (mode, fallback, models, timeouts)
- **`appPreferences`** (instance-level): `filesDir`, `qdrantUrl`, `devUrlMode`, `localUserId`, `pennylaneBaseUrl`, `pennylaneToken`, `slack`, `googleCalendar`, `cta`

Resolution order: User Preferences > App Preferences > Env vars > Meteor settings > Safe defaults. Config helpers in `imports/api/_shared/config.js` (sync getters for server code, async getters for methods with `this.userId`).

### Routing and Navigation

- Hash-based routing (e.g., `#/project/abc123`, `#/help`)
- Deep-link highlighting: `useHashHighlight(paramKey, clearToHash)` and `useRowHighlight(id, selector, onClear)`

## Code Style and Conventions

### Error Handling Policy
- **Default: no try/catch** (prefer fail-fast)
- **Never silent catches**: Never `catch (_e) {}`
- If try/catch needed: log errors or re-throw explicit `Meteor.Error`
- **Always use optional chaining**: `obj?.property` instead of `obj && obj.property`
- Example: `data?.user?.name ?? 'default'`

### String Normalization
- Trim short text fields (name, title) on **server save**, not at display time
- Do NOT trim rich text/markdown `content` fields
- Helpers: `imports/ui/utils/strings.js` (client), `imports/api/_shared/strings.js` (server)

### Security Policy
- **All collections** (except appPreferences): `ensureLoggedIn` + `ensureOwner` on methods, publications filter by `userId`
- **MCP tools**: use `localUserId` from `appPreferences` for server-to-server calls (no DDP session)
- **API keys**: store in User Preferences or env vars, no format validation

## Key Features

- **In-App Alarms**: Client-side scheduler, multi-tab coordination (BroadcastChannel), catch-up on startup, snooze. See `docs/features/12-feature-alarms.md`
- **Files and Links**: Files stored on VPS via internal HTTP API (see File Storage above), served via `/files/<storedFileName>` (authenticated)
- **Budget Imports**: Import from Pennylane CSV or API. See `imports/ui/Budget/import/parseWorkbook.js`
- **Export/Import**: JSON or NDJSON archive. Calendar events excluded. Qdrant vectors: recompute on import.
- **Gmail Integration**: OAuth2 for reading emails. See `docs/gmail-setup.md`
- **Claude Code**: In-app Claude CLI integration. UI: `imports/ui/ClaudeCode/`, API: `imports/api/claudeSessions/`. See `docs/features/23-feature-claude-code.md`

## Deployment

Deploy via `./deploy.sh` (Meteor Up). First-time setup: `source ~/.env.secrets && cd .deploy && nvm exec 20.9.0 mup setup`

## Testing

Run with: `meteor test --once --driver-package meteortesting:mocha`. Test files: `**/__tests__/**/*.js` or `**/*.test.js`

The `pano` CLI (`cli/pano`, Python stdlib, symlinked as `~/.local/bin/pano`) is a thin client of the MCP endpoint for scripts; its tests run without Meteor against an in-process fake: `python3 cli/test_pano.py`.

### Verifying a UI Change in the Running Client

Grepping the client bundle is a dead end: `client-rspack.js` — at `/__rspack__/client-rspack.js` on the app and
`/client-rspack.js` on the rspack dev server (:8081) — serves the same ~196 KB "No code generated" stub, and
`_build/main-dev/client-*` are entry files that keep the date of the last full build. Client code lives in the
dev server's memory, so neither a file on disk nor a fetched URL carries a component's text.

Two things that do measure a UI change:

- **Render the component itself**: bundle it with the app's own `@rspack/core` (there is no babel/esbuild binary in
  `node_modules/.bin`), aliasing `/imports` to `imports/` and stubbing `meteor/meteor` and `meteor/mongo`, then print
  `renderToStaticMarkup(...)`. That runs the real JSX through the project's own React.
- **Look at the window after a reload**: `screencapture -x -o -l <windowid>` (window id from
  `CGWindowListCopyWindowInfo`), then crop the region with PIL. The Electron app runs without a remote-debugging
  port, so CDP is not an option there.

## Common Patterns and Gotchas

### When Adding a New Collection
1. Create `imports/api/resourceName/collections.js`, `methods.js`, `publications.js`
2. Import all three in `server/main.js`
3. Add `userId` to inserts, `ensureLoggedIn` + `ensureOwner` to update/remove, filter publications by `userId`, add MongoDB index `{ userId: 1 }` in `server/main.js` startup
4. If searchable: register in `vectorStore.js` and call `upsertDoc`/`deleteDoc` in methods

### Cutting Text Bound for Qdrant
- Never `slice` a string at an arbitrary UTF-16 index: cutting an emoji in two leaves a lone surrogate, `JSON.stringify` emits `\ud83d`, and Qdrant rejects the upsert with "lone leading surrogate" (the note is saved, indexing fails with `vectorization-failed`). Use `safeEnd`/`safeStart` in `vectorStore.js` or `Array.from`. Guard: `imports/api/search/__tests__/chunking.server.test.js`.

### When Adding AI Features
- Use `chatComplete()` or `embed()` from `llmProxy.js` — do NOT call a provider directly
- Handle both streaming and non-streaming responses

### When Writing Note Content From a Tool
- A note lock (`lockedBy`) means an editor tab holds unsaved changes: the UI takes it on the first keystroke and releases it on save. The editor saves its whole buffer, so a tool write in between is erased by the next Save, even for the same user (whom `notes.update` lets through). Tool handlers refuse with `NOTE_HAS_UNSAVED_EDITS` via `unsavedEditsError` (`imports/api/tools/handlers.js`); guarded by `editNote.server.test.js` § "tool writes into a note with unsaved editor changes".
- Tool descriptions in `definitions.js` are single-quoted strings: an English contraction (`editor's`, `anyone's`) ends the string and breaks the whole server. Rephrase without the apostrophe, then `node --input-type=module --check < imports/api/tools/definitions.js`.

### CLI-First Policy (When Working with Panorama Data)

**Use the `pano` CLI first** (`pano --help`), even for a single read or write: it calls the same MCP tools (`pano call <tool> '<json>'` reaches every one of them) and prints compact one-line-per-object output, a fraction of the context an MCP call costs (2026-12-01: 61 KB vs 945 KB for the open tasks of every project). `mcp__panorama__*` only when Bash is unavailable. Never bypass to mongosh without exhausting these options. MCP tools support partial updates, batch operations, and specialized filters. Use `tool_collectionQuery` with `COMMON_QUERIES` from `imports/api/tools/helpers.js` for advanced patterns. If no tool fits, create one (see `docs/panorama_mcp_tool_creation.md`).

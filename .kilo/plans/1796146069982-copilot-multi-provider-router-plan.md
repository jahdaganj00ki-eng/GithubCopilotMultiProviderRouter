# Plan: Copilot Multi-Provider Router (VSIX)

A **web-only** VS Code extension that contributes models from **Kilo Gateway, OpenRouter, NVIDIA NIM,
and any OpenAI-compatible endpoint** into the GitHub Copilot Chat model picker, with multi-account
management and **Manual / Automatic-on-Error / Round-Robin** routing. Built **only** in GitHub Actions.

## 1. Verified technical basis (do not re-litigate)

- **API**: `LanguageModelChatProvider` (proposed `chatProvider`). Declare in `package.json` →
  `contributes.languageModelChatProviders` (`vendor`, `displayName`, optional `managementCommand`),
  then `vscode.lm.registerLanguageModelChatProvider(vendor, provider)` in `activate()`.
  - Methods: `provideLanguageModelChatInformation(options{silent}, token)`,
    `provideLanguageModelChatResponse(model, messages, options, progress, token)`,
    `provideTokenCount(model, text, token)`.
  - `progress.report(...)` accepts `LanguageModelTextPart` | `LanguageModelToolCallPart`
    (+ `LanguageModelDataPart`/`ThinkingPart` behind extra proposals — out of scope).
  - Picker enable step is `Chat: Manage Language Models` (eye toggle); `managementCommand` adds the
    gear that opens our sidebar. `isUserSelectable`/`isDefault` exist but are "NOT BEING FINALIZED" —
    treat as best-effort, always document the manual enable step.
- **Runtime**: `engines.vscode >= 1.104.0`, `enabledApiProposals: ["chatProvider"]`.
- **Codespaces/web**: web-only (`browser` entry, **no** `main`) → always loads in the web extension
  host locally, in browser Codespaces, and desktop→Codespace (extension-host matrix). Web host has
  `SecretStorage`, `globalState`, `WebviewViewProvider`, `vscode.lm`. Decision: web-only over dual
  build to guarantee identical behavior in all 3 environments.
- **Bundling**: single file via **esbuild** → `dist/extension.js` (platform `browser`, format `iife`,
  `external: ['vscode']`). No Node built-ins in runtime code. **`Buffer` is unavailable in web** — use
  `Uint8Array` + `btoa(String.fromCharCode(...))` for image data URLs (see §7).
- **Packaging**: `npx @vscode/vsce package --allow-proposed-apis chatProvider` (vsce refuses
  proposed-API extensions otherwise). **CI only.**
- **Secrets**: keys in `SecretStorage` keyed `acct:<accountId>`; non-secret in `globalState`.
- **Version-sensitivity**: sample uses `LanguageModelChatProvider2`/`registerChatModelProvider`; doc
  uses `LanguageModelChatProvider`/`registerLanguageModelChatProvider`. Implementer MUST match the
  installed `@types/vscode` and the vendored `vscode.proposed.chatProvider.d.ts` (`@vscode/dts`).

## 2. Architecture (single vendor, many models, accounts are internal)

One vendor `multiprovider` ("Multi-Provider Router"). Model `id = "<providerKey>:<upstreamModelId>"`
(globally unique). Persisted `modelId -> { providerKey, upstreamId, caps, servingAccountIds[] }`.
Account is a routing concern, never a model identity. When the user picks a model, the router chooses
an account **that actually offers that model** (§4).

Layers: `AccountStore` (providers/accounts/mode/active/rr/cooldown; secrets+state) ·
`ModelCache` (`GET {baseUrl}/models` per enabled account → normalized, deduped, persisted) ·
`AccountRouter` (selection + failover, §4) · `OpenAIClient` (`fetch`+SSE, open/pump split, §5) ·
`RouterProvider` (interface impl) · `SidebarProvider` (webview).

## 3. File structure

```
package.json            # browser entry, contributes, enabledApiProposals, engines
package-lock.json       # REQUIRED for npm ci in CI
tsconfig.json
esbuild.js              # CI build (browser bundle)
.vscodeignore           # ship dist/**, media/**, README, LICENSE, package.json
.gitignore
README.md               # per-env install; "no local builds" policy
LICENSE
media/icon.svg          # activity-bar icon
src/
  extension.ts                 # activate(): register provider, sidebar, commands, managementCommand
  provider/
    routerProvider.ts          # LanguageModelChatProvider implementation
    accountRouter.ts           # selection strategies + failover  (core, §4)
    openaiClient.ts            # fetch + SSE; open()/pump() split (§5)
    messageConverter.ts        # request messages <-> OpenAI + tools (§7)
    tokenCounter.ts            # provideTokenCount (estimate len/4; never throws)
  providers/
    types.ts                   # ProviderConfig, AccountConfig, ModelInfo, SelectionMode, Cooldown
    registry.ts                # presets: kilo-gateway, openrouter, nvidia-nim, custom-openai
  accounts/
    accountStore.ts            # SecretStorage + globalState; CRUD; mode/active/rr/cooldown
  models/
    modelCache.ts              # refresh + normalize /models -> LanguageModelChatInformation
  ui/
    sidebarProvider.ts         # WebviewViewProvider (primary sidebar)
    webview/                   # index.html, main.js, styles.css
  util/
    logger.ts, errors.ts       # error classification (auth/rate/server/request/cancel)
.github/workflows/ci.yml       # build + package + release (§10)
.devcontainer/devcontainer.json  # REQUIRED: auto-install latest VSIX in Codespaces (§10.5)
scripts/install-latest-vsix.sh   # REQUIRED: download+install latest release VSIX (§10.5)
```

## 3.5 Concrete skeletons & data shapes (implementer: copy, don't guess)

`package.json` (web-only; note **no `main`**, `browser` → bundle; `enabledApiProposals` top-level):
```json
{
  "name": "copilot-multi-provider-router",
  "displayName": "Copilot Multi-Provider Router",
  "version": "0.0.1",
  "publisher": "<your-publisher>",
  "license": "MIT",
  "engines": { "vscode": "^1.104.0" },
  "browser": "./dist/extension.js",
  "activationEvents": ["onStartupFinished"],
  "enabledApiProposals": ["chatProvider"],
  "contributes": {
    "languageModelChatProviders": [
      { "vendor": "multiprovider", "displayName": "Multi-Provider Router", "managementCommand": "multiprovider.manage" }
    ],
    "viewsContainers": { "activitybar": [
      { "id": "multiprovider", "title": "Multi-Provider Router", "icon": "media/icon.svg" }
    ]},
    "views": { "multiprovider": [
      { "type": "webview", "id": "multiprovider.sidebar", "name": "Router" }
    ]},
    "commands": [
      { "command": "multiprovider.manage",        "title": "Multi-Provider Router: Manage" },
      { "command": "multiprovider.refreshModels", "title": "Multi-Provider Router: Refresh Models" },
      { "command": "multiprovider.addAccount",    "title": "Multi-Provider Router: Add Account" },
      { "command": "multiprovider.setMode",       "title": "Multi-Provider Router: Set Selection Mode" }
    ]
  },
  "scripts": { "lint": "eslint .", "typecheck": "tsc --noEmit", "test": "vitest run", "build": "node esbuild.js" }
}
```

`esbuild.js` (CI bundle → single browser file; also copies webview assets into `dist/` so they ship):
```js
const esbuild = require('esbuild');
const fs = require('fs');
fs.mkdirSync('dist/webview', { recursive: true });
fs.cpSync('src/ui/webview', 'dist/webview', { recursive: true });
esbuild.build({
  entryPoints: ['src/extension.ts'], bundle: true, outfile: 'dist/extension.js',
  platform: 'browser', format: 'iife', target: 'es2022', external: ['vscode'],
  sourcemap: true, logLevel: 'info',
}).catch(() => process.exit(1));
```

`tsconfig.json`: `target ES2022`, `module ESNext`, `moduleResolution Bundler`,
`lib ["ES2022","WebWorker"]`, `strict`, `noEmit`, `skipLibCheck`, `types ["vscode"]`,
`include ["src","vscode.proposed.chatProvider.d.ts"]`.

Persisted shapes (`providers/types.ts`; state in `globalState` key `state`, keys in `SecretStorage`):
```ts
type SelectionMode = 'manual' | 'auto-on-error' | 'round-robin';
interface AccountConfig { id: string; providerKey: string; label: string; baseUrl: string;
  enabled: boolean; userDisabled: boolean; cooldownUntil: number; }   // cooldownUntil epoch ms, 0=none
interface ProviderConfig { key: string; displayName: string; baseUrl: string;
  mode: SelectionMode; activeAccountId?: string; rrIndex: number; }
interface ModelInfo { modelId: string; providerKey: string; upstreamId: string; name: string;
  family: string; version: string; maxInputTokens: number; maxOutputTokens: number;
  imageInput: boolean; toolCalling: boolean; servingAccountIds: string[]; }
interface PersistedState { providers: Record<string, ProviderConfig>; accounts: AccountConfig[]; models: ModelInfo[]; }
```

Request lifecycle: picker → `provideLanguageModelChatInformation` (cache) → user sends →
`provideLanguageModelChatResponse` → `router.orderedCandidates` → `openaiClient.open` (failover
window) → `pump` → `progress.report` → Copilot renders.

## 4. Core logic — account switching (`accountRouter.ts`)

Per-provider state: `accounts[]`, `mode`, `activeAccountId`, `rrIndex`, per-account `cooldownUntil`,
`disabled` (user) vs `cooling` (auto). Selection is **per (provider, model)**:

```
candidates(provider, model) = accounts.filter(a =>
    a.enabled && !a.userDisabled && now >= a.cooldownUntil && a.offers(model.upstreamId))

orderedCandidates(provider, model):
  manual        -> [activeAccountId if in candidates else first]        // length 1, no failover
  round-robin   -> rotate(candidates, rrIndex); persist rrIndex=(rrIndex+1)%n
  auto-on-error -> [activeAccountId if in candidates] ++ rest           // active first, then others

async provideResponse(model, messages, options, progress, token):
  provider = lookup(model.providerKey); accts = orderedCandidates(provider, model)
  if empty: throw AllAccountsUnavailable(model)
  lastErr
  for acct in accts:
     handle = await openaiClient.open(acct, model, messages, options, token)   // AWAIT connect+status
        // failover ONLY here: connect refused / non-2xx / error before first byte
     committed = false
     try:
        await openaiClient.pump(handle, progress, token, () => committed = true) // marks on 1st part
        if mode==auto-on-error: activeAccountId = acct   // sticky to working account
        return
     catch e:
        if !committed && e.kind in {auth,rate,server} && mode!=manual:
            markCooling(acct, e); lastErr=e; continue     // safe: nothing streamed yet
        throw e                                            // mid-stream or manual or 400/cancel
  throw lastErr
```

Rules:
- **Failover window = before first streamed part.** Once `pump` reports anything, the stream is
  committed; later errors surface (no duplicate partial output). This is the key correctness rule.
- Error kinds (`errors.ts`): `401/403→auth`, `429→rate`, `5xx`/network→`server`, `400/422→request`,
  `AbortError→cancel`. Only `auth|rate|server` fail over; `request`/`cancel` never do.
- `markCooling`: `auth` → `cooldownUntil = now+5m` (recoverable; do NOT auto-delete key);
  `rate` → `now+30s`; `server` → `now+15s`. User "deactivate" is separate (`userDisabled=true`).
- **Concurrency**: JS single-thread makes `rrIndex`/`activeAccountId` updates atomic enough; concurrent
  requests may each advance rr (acceptable). Each request recomputes candidates from current state.
- Manual mode: exactly one candidate, never fails over (matches "user selects the specific account").

## 5. Streaming & cancellation contract (`openaiClient.ts`)

- `open(acct, model, messages, options, token)`: build URL `{baseUrl}/chat/completions`, headers
  (`Authorization: Bearer <key>` from SecretStorage; preset extras), JSON body (model, messages,
  tools, `stream:true`); `await fetch`; if `!res.ok` classify by status and throw; else return
  `{ res, reader, buf }`. Any throw here is failover-eligible.
- `pump(handle, progress, token, onFirst)`: read SSE, split on `\n\n`, parse `data:` lines, `[DONE]`
  ends. For each `choices[0].delta`: `content` → `progress.report(new LanguageModelTextPart(t))`;
  `tool_calls` → accumulate fragments by index `{id,name,args}`; on finish/`[DONE]` emit one
  `LanguageModelToolCallPart(id,name,JSON.parse(args))` per call (skip unparseable). `onFirst()` fires
  before the first `progress.report`. Honor `token` (throw `cancel`); abort reader on cancel.
- Reference: `Cerebras/vscode-cerebras-chat/src/provider.ts` (delta/tool_calls handling) and
  `microsoft/vscode` `mainThreadLanguageModels.ts` (`$reportResponseDone` rejects stream on error).

### 5.5 Streaming hardening & edge cases (must handle)

- **Cancellation**: create one `AbortController` per request; register `token.onCancellationRequested →
  controller.abort()`; pass `controller.signal` to `fetch` (covers both `open` and `pump` body read).
  On abort throw `cancel` (no failover).
- **SSE buffering**: keep a `buffer` string across `reader.read()` chunks; split on blank-line `\n\n`,
  process complete events, retain the trailing partial event. Tolerate `\r\n`. Ignore non-`data:` lines.
- **Tool-call fragments**: first fragment usually carries `id`+`name`; later fragments append to
  `function.arguments`. Concatenate by `index`; emit `LanguageModelToolCallPart` only at `[DONE]`/finish.
  Some gateways (e.g. via LiteLLM) set `finish_reason:"tool_calls"` with empty args on early chunks —
  never emit on `finish_reason` alone; require a `name`; if args empty emit `{}`.
- **Error bodies**: on `!res.ok`, read `res.text()` (bounded) and include a trimmed snippet in the thrown
  error message; still classify by HTTP status.
- **Base URL normalize**: strip trailing `/`; expect user to include version segment (e.g. `.../v1`);
  append `/chat/completions` and `/models`. Do not auto-insert `/v1` (avoid double-version).
- **Empty/again**: no accounts or empty model list → return `[]` (picker empty) + sidebar prompt; never throw
  from `provideLanguageModelChatInformation`.

## 6. Provider presets (`registry.ts`) — base URLs are USER-CONFIG, never hardcoded/guessed

| key           | displayName            | baseUrl (config, default blank) | auth / extras |
|---------------|------------------------|---------------------------------|---------------|
| kilo-gateway  | Kilo Gateway           | user-supplied (OpenAI-compat)   | `Authorization: Bearer` |
| openrouter    | OpenRouter             | user-supplied                   | Bearer + optional `HTTP-Referer`,`X-Title` |
| nvidia-nim    | NVIDIA NIM             | user-supplied                   | Bearer |
| custom-openai | Custom OpenAI-compatible | user-supplied                  | Bearer or none |

All speak OpenAI `/v1/chat/completions` + `/v1/models`; presets differ only by default headers.
Implementer leaves `baseUrl` empty and requires user input (no URL guessing). **Required config the
implementer must set before packaging**: real `publisher`, `repository`, and (if publishing) tokens;
`version` bumped per release. vsce errors without `publisher`.

## 7. Message conversion (`messageConverter.ts`)

`LanguageModelChatRequestMessage[]` → OpenAI messages:
- `User`→`user`, `Assistant`→`assistant`, `System`→`system` (name passthrough).
- Parts: `LanguageModelTextPart`→text; `LanguageModelDataPart` w/ `image/*`→`image_url` data URL
  (**web-safe**: `data:${mime};base64,${btoa(Uint8Array→binary)}`); `LanguageModelToolCallPart`→
  assistant `tool_calls[{id,type:'function',function:{name,arguments:JSON.stringify(input)}}]`;
  `LanguageModelToolResultPart`→`{role:'tool',tool_call_id,content}`.
- `options.tools` → `tools[]` (only if `caps.toolCalling`); `options.toolMode===Required`→
  `tool_choice:'required'` else `'auto'`.

## 8. Model discovery, activation, token count

- `provideLanguageModelChatInformation({silent})`: if `silent` → return **persisted cache immediately**
  (never block activation, never prompt). If not silent → return cache, then trigger async refresh and
  fire `onDidChangeLanguageModelChatInformation` when done.
- `ModelCache.refresh(provider)`: for each enabled account `GET /models`; normalize to
  `LanguageModelChatInformation` (`maxInputTokens`/`maxOutputTokens` from metadata or sane defaults,
  `capabilities.imageInput/toolCalling`), dedupe by `upstreamId`, record `servingAccountIds`. Field map:
  OpenRouter `data[]` `{id,name,context_length,supported_parameters[]}` (`'tools'`→toolCalling);
  NVIDIA NIM `data[]` `{id}` (toolCalling if model advertises it); generic OpenAI `data[]` `{id}`.
- Refresh is async + cancellable; N refreshes coalesce (single in-flight, latest wins) to avoid pile-up.
- `package.json` `activationEvents: ["onStartupFinished"]` so the provider/sidebar register without
  opening chat first.
- `provideTokenCount`: accept `string | LanguageModelChatRequestMessage` (stringify messages via
  `messageToString`), return `Math.ceil(len/4)` in try/catch with fallback; never throws.

## 9. UI / UX + webview security

- `contributes.viewsContainers.activitybar` (icon `media/icon.svg`) + `contributes.views` →
  `WebviewViewProvider` in primary sidebar.
- Sections: Providers (add/remove, baseUrl, enable), Accounts per provider (add/remove/activate/
  deactivate, key via SecretStorage), Selection mode radio, **Refresh Models**, status/log line.
- Commands: `multiprovider.refreshModels`, `multiprovider.addAccount`, `multiprovider.manage`
  (=`managementCommand`), `multiprovider.setMode`.
- `multiprovider.manage` reveals the container via
  `vscode.commands.executeCommand('workbench.view.extension.multiprovider')` then focuses
  `multiprovider.sidebar.focus` (auto-generated `<viewId>.focus`).
- **Security**: webview never receives raw keys; all key entry/CRUD round-trips through extension host
  via `postMessage` → `AccountStore`/`SecretStorage`. Set an explicit CSP
  (`default-src 'none'; script-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'`);
  load assets via `webview.asWebviewUri(...)`. **Packaging**: `src/**` is `.vscodeignore`d, so the
  esbuild step must COPY `src/ui/webview/*` into `dist/webview/` and the provider must reference them
  there (else the webview is blank in the installed VSIX).

## 10. GitHub Actions (`.github/workflows/ci.yml`) — the ONLY builder

```yaml
name: ci
on:
  push: { branches: [main], tags: ['v*'] }
  workflow_dispatch:
permissions: { contents: write }
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - run: npm run lint        # eslint
      - run: npm run typecheck   # tsc --noEmit
      - run: npm test            # vitest: accountRouter (3 modes + failover matrix), accountStore
      - run: node esbuild.js     # dist/extension.js (browser bundle)
      - run: npx @vscode/vsce package --allow-proposed-apis chatProvider
      - uses: actions/upload-artifact@v4
        with: { name: vsix, path: '*.vsix' }
  release:
    if: startsWith(github.ref, 'refs/tags/v')
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v4
        with: { name: vsix }
      - uses: softprops/action-gh-release@v2
        with: { files: '*.vsix' }
```

Policy: README states builds are produced **exclusively** by CI; contributors must not run
`vsce package` locally. vsce requires `publisher`+`name`+`version` (else it errors); add
`repository`+`license` (recommended). `--allow-proposed-apis chatProvider` is mandatory. Optional/
out-of-scope: Open VSX/Marketplace publish with `--allow-proposed-apis chatProvider` +
`MARKETPLACE_TOKEN`/`OPENVSX_TOKEN`.

### 10.5 Distribution: GitHub Release + Codespace auto-install (DECIDED)

- **Release job** (tag `v*`) publishes the `*.vsix` to a GitHub Release (already in §10).
- **Codespaces (browser + desktop→Codespace)** get the extension automatically via devcontainer.
  `.devcontainer/devcontainer.json`:
  ```jsonc
  { "name": "Copilot Multi-Provider Router",
    "image": "mcr.microsoft.com/devcontainers/universal:2",
    "postCreateCommand": "bash scripts/install-latest-vsix.sh" }
  ```
  `scripts/install-latest-vsix.sh` (gh + code are preinstalled/authed in Codespaces; re-runs on rebuild):
  ```bash
  #!/usr/bin/env bash
  set -euo pipefail
  mkdir -p /tmp/vsix && rm -f /tmp/vsix/*.vsix
  if gh release download --clobber -D /tmp/vsix -p '*.vsix' 2>/dev/null; then
    for f in /tmp/vsix/*.vsix; do code --install-extension "$f" || true; done
  else echo "No VSIX release yet; skipping auto-install."; fi
  ```
- **Local Windows**: manual — Extensions view → "Install from VSIX" (or `code --install-extension <vsix>`).
  README documents all three paths. No local build is ever required.

## 11. Ordered implementation tasks

1. Scaffold: `package.json` (browser entry, `enabledApiProposals:["chatProvider"]`,
   `engines.vscode>=1.104.0`, `activationEvents:["onStartupFinished"]`, contributes
   provider/view/commands), `tsconfig`, `esbuild.js`, `.vscodeignore`, eslint+vitest, `media/icon.svg`.
2. `providers/types.ts` + `registry.ts` (4 presets, blank baseUrls).
3. `accounts/accountStore.ts` (SecretStorage + globalState; CRUD; mode/active/rr/cooldown).
4. `models/modelCache.ts` + `openaiClient.ts` (`/models`; `open`/`pump` SSE; cancel).
5. `provider/accountRouter.ts` (§4) + `util/errors.ts`.
6. `provider/messageConverter.ts` (§7) + `tokenCounter.ts`.
7. `provider/routerProvider.ts` (wire interface; `onDidChangeLanguageModelChatInformation`).
8. `extension.ts` activate (register provider, sidebar, commands, managementCommand).
9. `ui/sidebarProvider.ts` + `ui/webview/*` (accounts, modes, Refresh Models; secure messaging).
10. `.github/workflows/ci.yml` (build+package+release); `.devcontainer/devcontainer.json` +
    `scripts/install-latest-vsix.sh` (§10.5); README per-env install (§12).
11. Tests: `accountRouter` all modes + failover matrix (auth/rate/server/request/cancel, mid-stream
    no-failover), `accountStore` persistence, `messageConverter` tool/image mapping.

## 12. Validation plan

- CI green: `npm run lint && npm run typecheck && npm test`; `*.vsix` artifact built with
  `--allow-proposed-apis chatProvider`.
- Per-env manual matrix: install VSIX → provider in `Chat: Manage Language Models` → add account →
  Refresh Models → model selectable → send request (text + a tool-call turn).
  - Local Windows (desktop web host).
  - Browser Codespace (Extensions → "Install from VSIX", or `code --install-extension <vsix>`).
  - Desktop VS Code → Codespace.
- Codespace rebuild: `postCreateCommand` auto-installs the latest release VSIX (verify it lands in
  the extension list); local Windows uses manual "Install from VSIX".
- Routing: Manual sticks (no failover); Auto-on-Error fails over on 401/429/5xx, **not** on 400, and
  **not** after first token; Round-Robin distributes and persists `rrIndex` across reloads.
- Cancellation: cancel mid-stream aborts reader, surfaces `cancel`, no failover.

## 13. Risks / open items (non-blocking; confirm during impl)

- **#1 gate — web-host `chatProvider` in Codespaces**: expected to work (web host has full API) but
  verify first; fallback = dual `main`+`browser` build if provider registration is rejected.
- **Kilo Gateway base URL / auth**: unknown → required user config (not guessed).
- **Distribution (RESOLVED)**: GitHub Release on tag + `.devcontainer` `postCreateCommand`
  auto-install for Codespaces; local Windows manual "Install from VSIX" (§10.5). Open VSX/Marketplace
  remains out of scope.
- **Proposed-API churn**: pin `@types/vscode`, vendor `vscode.proposed.chatProvider.d.ts`, re-sync on
  `engines.vscode` bump.
- **Per-account model metadata skew**: model caps taken from cache (primary account); minor.
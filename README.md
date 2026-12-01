# Copilot Multi-Provider Router

Route **GitHub Copilot Chat** to models from **Kilo Gateway**, **OpenRouter**,
**NVIDIA NIM**, and **any OpenAI-compatible endpoint** — with multi-account
management and **Manual / Automatic-on-Error / Round-Robin** account selection.

The extension contributes a single language-model vendor (`multiprovider`) to
VS Code's model picker. Every configured provider's models appear there; the
router picks an account per request and fails over between accounts on error.

> **Builds are produced exclusively by GitHub Actions.** Do not run `vsce
> package` locally. See [CI](#ci--build).

## Features

- Providers: Kilo Gateway, OpenRouter, NVIDIA NIM, custom OpenAI-compatible.
- Multiple accounts per provider (add / remove / activate / deactivate).
- Selection modes: Manual, Automatic on Error, Round Robin.
- Activity-bar icon + primary-sidebar management UI with **Refresh Models**.
- API keys stored in VS Code `SecretStorage` (never in settings, never sent to
  the webview).
- Web-only extension: runs identically in local VS Code (Windows), browser
  Codespaces, and desktop VS Code connected to a Codespace.

## Install

### Local VS Code (Windows)

1. Download the `*.vsix` from the latest [GitHub Release](../../releases).
2. Extensions view → `…` menu → **Install from VSIX…** (or
   `code --install-extension <file>.vsix`).

### GitHub Codespaces (browser or desktop→Codespace)

Codespaces auto-installs the latest release VSIX via the devcontainer
`postCreateCommand` (`scripts/install-latest-vsix.sh`). Rebuild the container to
pick up a newer release.

### First-time setup

1. Open the **Multi-Provider Router** view in the Activity Bar.
2. Set the provider **Base URL** (e.g. `https://host/v1`) and add an account
   with its API key.
3. Click **Refresh Models**.
4. In Copilot Chat, open the model picker → **Chat: Manage Language Models** and
   enable the models you want (eye toggle). The gear next to the provider opens
   this view.

## Configuration

| Field | Meaning |
| --- | --- |
| Base URL | OpenAI-compatible root, including version segment (e.g. `…/v1`). |
| Account | One credential set; keys go to SecretStorage. |
| Mode | `Manual` (fixed account), `Automatic on Error` (fail over on 401/429/5xx), `Round Robin` (cycle). |

Failover happens **only before the first streamed token** and never on `400`/cancel.

## CI / build

`.github/workflows/ci.yml` runs `npm ci → lint → typecheck → test → esbuild →
vsce package --allow-proposed-apis chatProvider`, uploads the VSIX artifact, and
publishes it to a GitHub Release on `v*` tags.

## Architecture

`extension.ts` (activate) · `provider/routerProvider.ts` (LanguageModelChatProvider)
· `provider/accountRouter.ts` (selection + failover) · `provider/openaiClient.ts`
(fetch + SSE) · `models/modelCache.ts` (`/models`) · `accounts/accountStore.ts`
(SecretStorage + globalState) · `ui/sidebarProvider.ts` (webview).

## Security

- Keys live in `SecretStorage`; the webview only ever sends/receives non-secret
  state.
- Webviews use an explicit CSP and `asWebviewUri` for assets.
- No telemetry; no Node built-ins in the runtime bundle.

## License

MIT — see [LICENSE](LICENSE).
import * as vscode from 'vscode';
import type { AccountStore } from '../accounts/accountStore';
import type { ModelCache } from '../models/modelCache';
import type { RouterProvider } from '../provider/routerProvider';
import type { Logger } from '../util/logger';
import { SELECTION_MODE_LABELS } from '../providers/types';

interface WebviewMessage {
  type: string;
  [key: string]: unknown;
}

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export class SidebarProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;

  constructor(
    private readonly store: AccountStore,
    private readonly cache: ModelCache,
    private readonly provider: RouterProvider,
    private readonly logger: Logger,
    private readonly extensionUri: vscode.Uri,
  ) {}

  dispose(): void {
    this.view = undefined;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((msg) => {
      void this.handle(msg as WebviewMessage, view);
    });
    this.store.onDidChange(() => this.post(view));
    this.post(view);
  }

  private async handle(msg: WebviewMessage, view: vscode.WebviewView): Promise<void> {
    try {
      switch (msg.type) {
        case 'refresh':
          for (const p of this.store.listProviders()) {
            await this.cache.refresh(p.key);
          }
          this.provider.fireChange();
          break;
        case 'setProviderBaseUrl':
          this.store.setProviderBaseUrl(String(msg.key), String(msg.baseUrl ?? ''));
          break;
        case 'addAccount':
          this.store.addAccount(
            String(msg.providerKey),
            String(msg.label ?? 'Account'),
            String(msg.baseUrl ?? ''),
            msg.key ? String(msg.key) : undefined,
          );
          await this.cache.refresh(String(msg.providerKey));
          this.provider.fireChange();
          break;
        case 'removeAccount':
          this.store.removeAccount(String(msg.id));
          this.provider.fireChange();
          break;
        case 'setKey':
          await this.store.setAccountKey(String(msg.id), String(msg.key ?? ''));
          break;
        case 'setUserDisabled':
          this.store.setUserDisabled(String(msg.id), Boolean(msg.disabled));
          this.provider.fireChange();
          break;
        case 'setMode':
          this.store.setMode(String(msg.key), msg.mode as never);
          this.provider.fireChange();
          break;
        case 'setActive':
          this.store.setActiveAccount(String(msg.key), String(msg.id));
          this.provider.fireChange();
          break;
        default:
          break;
      }
    } catch (e) {
      this.logger.error('webview message failed', e);
      void view.webview.postMessage({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
    this.post(view);
  }

  private post(view: vscode.WebviewView): void {
    void view.webview.postMessage({ type: 'state', state: this.snapshot() });
  }

  private snapshot(): unknown {
    const providers = this.store.listProviders().map((p) => ({
      key: p.key,
      displayName: p.displayName,
      baseUrl: p.baseUrl,
      mode: p.mode,
      activeAccountId: p.activeAccountId,
      accounts: this.store.listAccounts(p.key).map((a) => ({
        id: a.id,
        label: a.label,
        baseUrl: a.baseUrl,
        enabled: a.enabled,
        userDisabled: a.userDisabled,
        cooling: a.cooldownUntil > Date.now(),
      })),
      models: this.store.modelsForProvider(p.key).length,
    }));
    return { providers, modeLabels: SELECTION_MODE_LABELS };
  }

  private html(webview: vscode.Webview): string {
    const base = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(base, 'main.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(base, 'styles.css'));
    const n = nonce();
    const csp = `default-src 'none'; script-src ${webview.cspSource} 'nonce-${n}'; style-src ${webview.cspSource} 'unsafe-inline';`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link href="${styleUri}" rel="stylesheet" />
<title>Multi-Provider Router</title>
</head>
<body>
<div id="app">Loading…</div>
<script nonce="${n}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
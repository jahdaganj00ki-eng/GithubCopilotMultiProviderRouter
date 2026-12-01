import * as vscode from 'vscode';
import { AccountStore } from './accounts/accountStore';
import { OpenAIClient } from './provider/openaiClient';
import { ModelCache } from './models/modelCache';
import { RouterProvider } from './provider/routerProvider';
import { SidebarProvider } from './ui/sidebarProvider';
import { toLogger } from './util/logger';
import { PROVIDER_PRESETS, defaultHeadersFor } from './providers/registry';
import { SELECTION_MODES, SELECTION_MODE_LABELS } from './providers/types';

const VENDOR = 'multiprovider';
const VIEW_ID = 'multiprovider.sidebar';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const channel = vscode.window.createOutputChannel('Multi-Provider Router', { log: true });
  const logger = toLogger(channel);

  const store = new AccountStore(context.secrets, context.globalState);
  const client = new OpenAIClient({
    getKey: (id) => store.getAccountKey(id),
    defaultHeadersFor,
    logger,
  });
  const cache = new ModelCache({
    store,
    logger,
    getKey: (id) => store.getAccountKey(id),
    defaultHeadersFor,
  });
  const provider = new RouterProvider({ store, client, cache, logger });
  const sidebar = new SidebarProvider(store, cache, provider, logger, context.extensionUri);

  for (const preset of PROVIDER_PRESETS) {
    store.ensureProvider(preset.key, preset.displayName);
  }

  const providerReg = vscode.lm.registerLanguageModelChatProvider(VENDOR, provider);
  const viewReg = vscode.window.registerWebviewViewProvider(VIEW_ID, sidebar, {
    webviewOptions: { retainContextWhenHidden: true },
  });

  const manage = vscode.commands.registerCommand('multiprovider.manage', async () => {
    await vscode.commands.executeCommand('workbench.view.extension.multiprovider');
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
  });

  const refresh = vscode.commands.registerCommand('multiprovider.refreshModels', async () => {
    for (const p of store.listProviders()) {
      await cache.refresh(p.key);
    }
    provider.fireChange();
  });

  const addAccount = vscode.commands.registerCommand('multiprovider.addAccount', async () => {
    const pick = await vscode.window.showQuickPick(
      PROVIDER_PRESETS.map((p) => ({ label: p.displayName, key: p.key })),
      { placeHolder: 'Select provider' },
    );
    if (!pick) {
      return;
    }
    const label = await vscode.window.showInputBox({ prompt: 'Account label', placeHolder: 'e.g. work' });
    const baseUrl = await vscode.window.showInputBox({
      prompt: 'Base URL (e.g. https://host/v1)',
      placeHolder: store.getProvider(pick.key)?.baseUrl || '',
    });
    const key = await vscode.window.showInputBox({ prompt: 'API key', password: true });
    store.addAccount(pick.key, label ?? 'Account', baseUrl ?? '', key);
    await cache.refresh(pick.key);
    provider.fireChange();
  });

  const setMode = vscode.commands.registerCommand('multiprovider.setMode', async () => {
    const pick = await vscode.window.showQuickPick(
      store.listProviders().map((p) => ({ label: p.displayName, key: p.key })),
      { placeHolder: 'Select provider' },
    );
    if (!pick) {
      return;
    }
    const mode = await vscode.window.showQuickPick(
      SELECTION_MODES.map((m) => ({ label: SELECTION_MODE_LABELS[m], mode: m })),
      { placeHolder: 'Selection mode' },
    );
    if (!mode) {
      return;
    }
    store.setMode(pick.key, mode.mode);
    provider.fireChange();
  });

  context.subscriptions.push(
    providerReg,
    viewReg,
    manage,
    refresh,
    addAccount,
    setMode,
    provider,
    sidebar,
    channel,
  );
}

export function deactivate(): void {
  // no-op
}
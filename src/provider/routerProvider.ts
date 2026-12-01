import * as vscode from 'vscode';
import type { AccountStore } from '../accounts/accountStore';
import type { ModelInfo } from '../providers/types';
import type { OpenAIClient } from './openaiClient';
import type { ModelCache } from '../models/modelCache';
import type { Logger } from '../util/logger';
import { RouterError } from '../util/errors';
import { cooldownForKind, orderedCandidates, runWithFailover } from './accountRouter';
import { countTokens } from './tokenCounter';

export interface RouterProviderDeps {
  store: AccountStore;
  client: OpenAIClient;
  cache: ModelCache;
  logger: Logger;
}

/**
 * LanguageModelChatProvider that exposes every configured provider's models under
 * the single `multiprovider` vendor and routes each request through the account
 * router (manual / auto-on-error / round-robin).
 */
export class RouterProvider implements vscode.LanguageModelChatProvider {
  private readonly change = new vscode.EventEmitter<void>();
  readonly onDidChangeLanguageModelChatInformation = this.change.event;
  private readonly storeSub: { dispose(): void };

  constructor(private readonly deps: RouterProviderDeps) {
    this.storeSub = deps.store.onDidChange(() => this.change.fire());
  }

  dispose(): void {
    this.storeSub.dispose();
    this.change.dispose();
  }

  fireChange(): void {
    this.change.fire();
  }

  provideLanguageModelChatInformation(
    options: vscode.PrepareLanguageModelChatModelOptions,
    _token: vscode.CancellationToken,
  ): vscode.ProviderResult<vscode.LanguageModelChatInformation[]> {
    if (!options.silent) {
      for (const p of this.deps.store.listProviders()) {
        void this.deps.cache.refresh(p.key).catch((e) => this.deps.logger.warn('refresh failed', e));
      }
    }
    return this.deps.store.getModels().map((m) => this.toInformation(m));
  }

  private toInformation(m: ModelInfo): vscode.LanguageModelChatInformation {
    const provider = this.deps.store.getProvider(m.providerKey);
    const label = provider?.displayName ?? m.providerKey;
    return {
      id: m.modelId,
      name: m.name,
      family: m.family,
      version: m.version,
      maxInputTokens: m.maxInputTokens,
      maxOutputTokens: m.maxOutputTokens,
      capabilities: { imageInput: m.imageInput, toolCalling: m.toolCalling },
      detail: label,
      tooltip: `${label} · ${m.servingAccountIds.length} account(s)`,
    };
  }

  async provideLanguageModelChatResponse(
    model: vscode.LanguageModelChatInformation,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart2>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const info = this.deps.store.getModel(model.id);
    if (!info) {
      progress.report(new vscode.LanguageModelTextPart(`Unknown model: ${model.id}`));
      return;
    }
    const provider = this.deps.store.getProvider(info.providerKey);
    if (!provider) {
      progress.report(new vscode.LanguageModelTextPart(`Provider "${info.providerKey}" is not configured.`));
      return;
    }

    const { ordered, nextRrIndex } = orderedCandidates({
      provider,
      model: info,
      accounts: this.deps.store.listAccounts(),
      now: Date.now(),
    });

    if (provider.mode === 'round-robin') {
      this.deps.store.setRrIndex(provider.key, nextRrIndex);
    }

    await runWithFailover({
      ordered,
      mode: provider.mode,
      attempt: async (acct, markCommitted) => {
        const handle = await this.deps.client.open({
          acct,
          providerBaseUrl: provider.baseUrl,
          model: info,
          messages,
          options: options as unknown as { tools?: unknown; toolMode?: unknown },
          token,
        });
        await this.deps.client.pump(handle, progress, token, markCommitted);
      },
      onError: (acct, err) => {
        const kind = err instanceof RouterError ? err.kind : 'server';
        this.deps.store.setAccountCooldown(acct.id, cooldownForKind(kind));
        this.deps.logger.warn(`Account "${acct.label}" failed (${kind}); cooling down.`, err);
      },
      onSuccess: (acct) => {
        if (provider.mode === 'auto-on-error' && provider.activeAccountId !== acct.id) {
          this.deps.store.setActiveAccount(provider.key, acct.id);
        }
      },
    });
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
    _token: vscode.CancellationToken,
  ): Promise<number> {
    return countTokens(text);
  }
}
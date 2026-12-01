import type { AccountConfig, ModelInfo } from '../providers/types';
import type { AccountStore } from '../accounts/accountStore';
import type { Logger } from '../util/logger';
import { RouterError } from '../util/errors';

export interface ModelCacheDeps {
  store: AccountStore;
  logger: Logger;
  getKey(accountId: string): Promise<string | undefined>;
  defaultHeadersFor(providerKey: string): Record<string, string>;
  fetchImpl?: typeof fetch;
}

const DEFAULT_MAX_INPUT = 128_000;
const DEFAULT_MAX_OUTPUT = 4_096;

interface UpstreamModel {
  id?: string;
  name?: string;
  context_length?: number;
  max_context_length?: number;
  max_input_tokens?: number;
  max_output_tokens?: number;
  supported_parameters?: string[];
  architecture?: { input_modalities?: string[]; modality?: string };
}

/**
 * Fetches and normalizes `/models` per enabled account. Refreshes coalesce so
 * concurrent callers share one in-flight refresh.
 */
export class ModelCache {
  private inFlight: Promise<void> | null = null;

  constructor(private readonly deps: ModelCacheDeps) {}

  refresh(providerKey: string): Promise<void> {
    if (this.inFlight) {
      return this.inFlight;
    }
    const run = this.doRefresh(providerKey).finally(() => {
      if (this.inFlight === run) {
        this.inFlight = null;
      }
    });
    this.inFlight = run;
    return run;
  }

  private async doRefresh(providerKey: string): Promise<void> {
    const provider = this.deps.store.getProvider(providerKey);
    if (!provider) {
      return;
    }
    const accounts = this.deps.store.enabledAccounts(providerKey);
    const byUpstream = new Map<string, ModelInfo>();

    for (const acct of accounts) {
      try {
        const upstream = await this.fetchModels(acct, provider.baseUrl);
        for (const m of upstream) {
          const existing = byUpstream.get(m.upstreamId);
          if (existing) {
            if (!existing.servingAccountIds.includes(acct.id)) {
              existing.servingAccountIds.push(acct.id);
            }
          } else {
            byUpstream.set(m.upstreamId, { ...m, servingAccountIds: [acct.id] });
          }
        }
      } catch (e) {
        this.deps.logger.warn(`Failed to list models for account "${acct.label}":`, e);
      }
    }

    const models = [...byUpstream.values()];
    this.deps.store.setModels(models);
    this.deps.logger.info(`Refreshed ${models.length} model(s) for provider ${providerKey}`);
  }

  private async fetchModels(acct: AccountConfig, providerBaseUrl: string): Promise<ModelInfo[]> {
    const base = (acct.baseUrl || providerBaseUrl).trim().replace(/\/+$/, '');
    if (!base) {
      throw new RouterError('request', `No base URL for account "${acct.label}"`, { accountId: acct.id });
    }
    const key = await this.deps.getKey(acct.id);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.deps.defaultHeadersFor(acct.providerKey),
    };
    if (key) {
      headers['Authorization'] = `Bearer ${key}`;
    }
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const res = await fetchImpl(`${base}/models`, { method: 'GET', headers });
    if (!res.ok) {
      let text = '';
      try {
        text = await res.text();
      } catch {
        // ignore
      }
      throw new RouterError(res.status === 401 || res.status === 403 ? 'auth' : 'server', `List models failed (${res.status}) ${text}`.trim(), {
        accountId: acct.id,
        status: res.status,
      });
    }
    const json = (await res.json()) as { data?: UpstreamModel[]; models?: UpstreamModel[] };
    const list = json.data ?? json.models ?? [];
    return list
      .map((m) => this.normalize(acct.providerKey, m))
      .filter((m): m is ModelInfo => m !== null);
  }

  private normalize(providerKey: string, m: UpstreamModel): ModelInfo | null {
    const upstreamId = m.id ?? m.name;
    if (!upstreamId) {
      return null;
    }
    const contextLength = m.context_length ?? m.max_context_length ?? m.max_input_tokens ?? DEFAULT_MAX_INPUT;
    const maxOutput = m.max_output_tokens ?? DEFAULT_MAX_OUTPUT;
    const params = m.supported_parameters ?? [];
    const modalities = m.architecture?.input_modalities ?? [];
    const modality = m.architecture?.modality ?? '';
    return {
      modelId: `${providerKey}:${upstreamId}`,
      providerKey,
      upstreamId,
      name: m.name ?? upstreamId,
      family: upstreamId.split('/')[0] || providerKey,
      version: '1.0.0',
      maxInputTokens: Math.max(1, Math.floor(contextLength)),
      maxOutputTokens: Math.max(1, Math.floor(maxOutput)),
      imageInput: modalities.includes('image') || modality.includes('image') || modality === 'multimodal',
      toolCalling: params.includes('tools') || params.includes('tool_choice'),
      servingAccountIds: [],
    };
  }
}
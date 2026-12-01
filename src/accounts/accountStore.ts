import type {
  AccountConfig,
  MementoLike,
  ModelInfo,
  PersistedState,
  ProviderConfig,
  SecretStorageLike,
  SelectionMode,
} from '../providers/types';
import { emptyPersistedState } from '../providers/types';
import { presetDisplayName } from '../providers/registry';

const STATE_KEY = 'state';
const SECRET_PREFIX = 'acct:';

type Listener = () => void;

function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }
  return `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Persists providers/accounts/models. Non-secret data goes to globalState; API keys
 * go to SecretStorage keyed `acct:<id>`. Storage is injected for testability.
 */
export class AccountStore {
  private state: PersistedState;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly secrets: SecretStorageLike,
    private readonly globalState: MementoLike,
  ) {
    this.state = this.readState();
  }

  private readState(): PersistedState {
    const raw = this.globalState.get<PersistedState>(STATE_KEY) as PersistedState | undefined;
    if (!raw || typeof raw !== 'object') {
      return emptyPersistedState();
    }
    return {
      providers: raw.providers ?? {},
      accounts: Array.isArray(raw.accounts) ? raw.accounts : [],
      models: Array.isArray(raw.models) ? raw.models : [],
    };
  }

  private persist(): void {
    void this.globalState.update(STATE_KEY, this.state);
  }

  private emit(): void {
    this.persist();
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // listener errors must not break persistence
      }
    }
  }

  onDidChange(listener: Listener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  getState(): PersistedState {
    return this.state;
  }

  // ---- providers -----------------------------------------------------------

  ensureProvider(key: string, displayName?: string, baseUrl = ''): ProviderConfig {
    let p = this.state.providers[key];
    if (!p) {
      p = {
        key,
        displayName: displayName ?? presetDisplayName(key),
        baseUrl,
        mode: 'auto-on-error',
        rrIndex: 0,
      };
      this.state.providers[key] = p;
      this.emit();
    }
    return p;
  }

  getProvider(key: string): ProviderConfig | undefined {
    return this.state.providers[key];
  }

  listProviders(): ProviderConfig[] {
    return Object.values(this.state.providers);
  }

  setProviderBaseUrl(key: string, baseUrl: string): void {
    const p = this.ensureProvider(key);
    p.baseUrl = baseUrl;
    this.emit();
  }

  setMode(key: string, mode: SelectionMode): void {
    const p = this.ensureProvider(key);
    p.mode = mode;
    this.emit();
  }

  setActiveAccount(key: string, accountId: string | undefined): void {
    const p = this.ensureProvider(key);
    p.activeAccountId = accountId;
    this.emit();
  }

  setRrIndex(key: string, rrIndex: number): void {
    const p = this.ensureProvider(key);
    p.rrIndex = rrIndex;
    this.persist();
  }

  // ---- accounts ------------------------------------------------------------

  listAccounts(providerKey?: string): AccountConfig[] {
    return providerKey
      ? this.state.accounts.filter((a) => a.providerKey === providerKey)
      : this.state.accounts;
  }

  getAccount(id: string): AccountConfig | undefined {
    return this.state.accounts.find((a) => a.id === id);
  }

  addAccount(providerKey: string, label: string, baseUrl: string, key?: string): AccountConfig {
    const acct: AccountConfig = {
      id: newId(),
      providerKey,
      label: label || 'Account',
      baseUrl,
      enabled: true,
      userDisabled: false,
      cooldownUntil: 0,
    };
    this.state.accounts.push(acct);
    this.ensureProvider(providerKey);
    this.emit();
    if (key !== undefined) {
      void this.setAccountKey(acct.id, key);
    }
    return acct;
  }

  updateAccount(id: string, patch: Partial<Omit<AccountConfig, 'id' | 'providerKey'>>): void {
    const acct = this.getAccount(id);
    if (!acct) {
      return;
    }
    Object.assign(acct, patch);
    this.emit();
  }

  removeAccount(id: string): void {
    this.state.accounts = this.state.accounts.filter((a) => a.id !== id);
    for (const p of Object.values(this.state.providers)) {
      if (p.activeAccountId === id) {
        p.activeAccountId = undefined;
      }
    }
    this.emit();
    void this.secrets.delete(SECRET_PREFIX + id);
  }

  setUserDisabled(id: string, disabled: boolean): void {
    this.updateAccount(id, { userDisabled: disabled });
  }

  setAccountCooldown(id: string, until: number): void {
    this.updateAccount(id, { cooldownUntil: until });
  }

  enabledAccounts(providerKey: string): AccountConfig[] {
    return this.state.accounts.filter((a) => a.providerKey === providerKey && a.enabled && !a.userDisabled);
  }

  async setAccountKey(id: string, key: string): Promise<void> {
    await this.secrets.store(SECRET_PREFIX + id, key);
  }

  async getAccountKey(id: string): Promise<string | undefined> {
    return this.secrets.get(SECRET_PREFIX + id);
  }

  async deleteAccountKey(id: string): Promise<void> {
    await this.secrets.delete(SECRET_PREFIX + id);
  }

  // ---- models --------------------------------------------------------------

  getModels(): ModelInfo[] {
    return this.state.models;
  }

  getModel(modelId: string): ModelInfo | undefined {
    return this.state.models.find((m) => m.modelId === modelId);
  }

  setModels(models: ModelInfo[]): void {
    this.state.models = models;
    this.emit();
  }

  modelsForProvider(providerKey: string): ModelInfo[] {
    return this.state.models.filter((m) => m.providerKey === providerKey);
  }
}
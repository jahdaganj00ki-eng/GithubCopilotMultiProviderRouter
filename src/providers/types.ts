export type SelectionMode = 'manual' | 'auto-on-error' | 'round-robin';

export const SELECTION_MODES: readonly SelectionMode[] = ['manual', 'auto-on-error', 'round-robin'];

export const SELECTION_MODE_LABELS: Record<SelectionMode, string> = {
  manual: 'Manual',
  'auto-on-error': 'Automatic on Error',
  'round-robin': 'Round Robin',
};

export interface AccountConfig {
  id: string;
  providerKey: string;
  label: string;
  /** Per-account override; falls back to the provider baseUrl when empty. */
  baseUrl: string;
  enabled: boolean;
  /** User explicitly deactivated the account. */
  userDisabled: boolean;
  /** Epoch ms until which the account is skipped after an auto error; 0 = none. */
  cooldownUntil: number;
}

export interface ProviderConfig {
  key: string;
  displayName: string;
  baseUrl: string;
  mode: SelectionMode;
  activeAccountId?: string;
  rrIndex: number;
}

export interface ModelInfo {
  /** Globally unique: "<providerKey>:<upstreamId>". */
  modelId: string;
  providerKey: string;
  upstreamId: string;
  name: string;
  family: string;
  version: string;
  maxInputTokens: number;
  maxOutputTokens: number;
  imageInput: boolean;
  toolCalling: boolean;
  /** Accounts (ids) that reported offering this upstream model. */
  servingAccountIds: string[];
}

export interface PersistedState {
  providers: Record<string, ProviderConfig>;
  accounts: AccountConfig[];
  models: ModelInfo[];
}

export function emptyPersistedState(): PersistedState {
  return { providers: {}, accounts: [], models: [] };
}

export interface ProviderPreset {
  key: string;
  displayName: string;
  /** Optional default headers merged into every request for the preset. */
  defaultHeaders?: Record<string, string>;
}

/** Minimal storage contracts so the store is unit-testable without the vscode runtime. */
export interface SecretStorageLike {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

export interface MementoLike {
  get<T>(key: string, defaultValue?: T): Thenable<T | undefined> | T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}
import { describe, it, expect } from 'vitest';
import { AccountStore } from './accountStore';
import type { MementoLike, SecretStorageLike } from '../providers/types';

class FakeSecrets implements SecretStorageLike {
  m = new Map<string, string>();
  get(key: string): Thenable<string | undefined> {
    return Promise.resolve(this.m.get(key));
  }
  store(key: string, value: string): Thenable<void> {
    this.m.set(key, value);
    return Promise.resolve();
  }
  delete(key: string): Thenable<void> {
    this.m.delete(key);
    return Promise.resolve();
  }
}

class FakeMemento implements MementoLike {
  s = new Map<string, unknown>();
  get<T>(key: string, defaultValue?: T): T | undefined {
    const v = this.s.get(key);
    return (v as T) ?? defaultValue;
  }
  update(key: string, value: unknown): Thenable<void> {
    this.s.set(key, value);
    return Promise.resolve();
  }
}

function makeStore(): { store: AccountStore; secrets: FakeSecrets; memento: FakeMemento } {
  const secrets = new FakeSecrets();
  const memento = new FakeMemento();
  return { store: new AccountStore(secrets, memento), secrets, memento };
}

describe('AccountStore', () => {
  it('adds an account and stores its key in SecretStorage', async () => {
    const { store, secrets } = makeStore();
    const a = store.addAccount('openrouter', 'work', 'http://x', 'sk-1');
    expect(store.getAccount(a.id)?.label).toBe('work');
    expect(secrets.m.get('acct:' + a.id)).toBe('sk-1');
    expect(await store.getAccountKey(a.id)).toBe('sk-1');
  });

  it('removes an account and deletes its key', async () => {
    const { store, secrets } = makeStore();
    const a = store.addAccount('openrouter', 'work', 'http://x', 'sk-1');
    store.removeAccount(a.id);
    expect(store.getAccount(a.id)).toBeUndefined();
    expect(secrets.m.has('acct:' + a.id)).toBe(false);
  });

  it('persists mode and active account', () => {
    const { store } = makeStore();
    store.ensureProvider('openrouter');
    store.setMode('openrouter', 'round-robin');
    store.setActiveAccount('openrouter', 'zzz');
    const p = store.getProvider('openrouter');
    expect(p?.mode).toBe('round-robin');
    expect(p?.activeAccountId).toBe('zzz');
  });

  it('excludes user-disabled accounts from enabledAccounts', () => {
    const { store } = makeStore();
    const a = store.addAccount('openrouter', 'work', 'http://x');
    const b = store.addAccount('openrouter', 'other', 'http://y');
    store.setUserDisabled(a.id, true);
    expect(store.enabledAccounts('openrouter').map((x) => x.id)).toEqual([b.id]);
  });

  it('stores and looks up models', () => {
    const { store } = makeStore();
    store.setModels([
      {
        modelId: 'openrouter:m',
        providerKey: 'openrouter',
        upstreamId: 'm',
        name: 'm',
        family: 'f',
        version: '1',
        maxInputTokens: 1,
        maxOutputTokens: 1,
        imageInput: false,
        toolCalling: true,
        servingAccountIds: [],
      },
    ]);
    expect(store.getModel('openrouter:m')?.toolCalling).toBe(true);
    expect(store.modelsForProvider('openrouter')).toHaveLength(1);
  });

  it('reloads persisted state on construction', () => {
    const { store, memento } = makeStore();
    store.ensureProvider('openrouter');
    store.setMode('openrouter', 'manual');
    const reloaded = new AccountStore(new FakeSecrets(), memento);
    expect(reloaded.getProvider('openrouter')?.mode).toBe('manual');
  });
});
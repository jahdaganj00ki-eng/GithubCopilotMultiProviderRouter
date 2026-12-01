import { describe, it, expect, vi } from 'vitest';
import { orderedCandidates, runWithFailover } from './accountRouter';
import type { AccountConfig, ModelInfo, ProviderConfig } from '../providers/types';
import { RouterError } from '../util/errors';

function acct(id: string, over: Partial<AccountConfig> = {}): AccountConfig {
  return {
    id,
    providerKey: 'p',
    label: id,
    baseUrl: 'http://x',
    enabled: true,
    userDisabled: false,
    cooldownUntil: 0,
    ...over,
  };
}

function provider(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return { key: 'p', displayName: 'P', baseUrl: '', mode: 'auto-on-error', rrIndex: 0, ...over };
}

function model(serving: string[]): ModelInfo {
  return {
    modelId: 'p:m',
    providerKey: 'p',
    upstreamId: 'm',
    name: 'm',
    family: 'f',
    version: '1',
    maxInputTokens: 1,
    maxOutputTokens: 1,
    imageInput: false,
    toolCalling: false,
    servingAccountIds: serving,
  };
}

describe('candidates', () => {
  it('filters by enabled, userDisabled, cooldown and serving', () => {
    const accounts = [
      acct('a1'),
      acct('a2', { userDisabled: true }),
      acct('a3', { cooldownUntil: Date.now() + 10_000 }),
      acct('a4', { enabled: false }),
    ];
    const ctx = { provider: provider(), model: model(['a1', 'a2', 'a3', 'a4']), accounts, now: Date.now() };
    const { ordered } = orderedCandidates(ctx);
    expect(ordered.map((a) => a.id)).toEqual(['a1']);
  });

  it('falls back to all enabled accounts when serving list is empty', () => {
    const accounts = [acct('a1'), acct('a2')];
    const ctx = { provider: provider(), model: model([]), accounts, now: Date.now() };
    const { ordered } = orderedCandidates(ctx);
    expect(ordered.map((a) => a.id)).toEqual(['a1', 'a2']);
  });
});

describe('orderedCandidates', () => {
  it('manual picks the active account only', () => {
    const accounts = [acct('a1'), acct('a2')];
    const ctx = { provider: provider({ mode: 'manual', activeAccountId: 'a2' }), model: model([]), accounts, now: Date.now() };
    const { ordered } = orderedCandidates(ctx);
    expect(ordered.map((a) => a.id)).toEqual(['a2']);
  });

  it('round-robin rotates and advances rrIndex', () => {
    const accounts = [acct('a1'), acct('a2'), acct('a3')];
    const ctx = { provider: provider({ mode: 'round-robin', rrIndex: 1 }), model: model([]), accounts, now: Date.now() };
    const { ordered, nextRrIndex } = orderedCandidates(ctx);
    expect(ordered.map((a) => a.id)).toEqual(['a2', 'a3', 'a1']);
    expect(nextRrIndex).toBe(2);
  });

  it('auto-on-error puts active first then the rest', () => {
    const accounts = [acct('a1'), acct('a2'), acct('a3')];
    const ctx = { provider: provider({ mode: 'auto-on-error', activeAccountId: 'a3' }), model: model([]), accounts, now: Date.now() };
    const { ordered } = orderedCandidates(ctx);
    expect(ordered.map((a) => a.id)).toEqual(['a3', 'a1', 'a2']);
  });
});

describe('runWithFailover', () => {
  it('fails over on auth before commit, then succeeds', async () => {
    const a1 = acct('a1');
    const a2 = acct('a2');
    const onError = vi.fn();
    const onSuccess = vi.fn();
    const attempt = vi.fn(async (a: AccountConfig) => {
      if (a.id === 'a1') {
        throw new RouterError('auth', 'nope');
      }
    });
    await runWithFailover({ ordered: [a1, a2], mode: 'auto-on-error', attempt, onError, onSuccess });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(a2);
  });

  it('does not fail over on request errors', async () => {
    const a1 = acct('a1');
    const onError = vi.fn();
    const attempt = vi.fn(async () => {
      throw new RouterError('request', 'bad');
    });
    await expect(
      runWithFailover({ ordered: [a1], mode: 'auto-on-error', attempt, onError, onSuccess: vi.fn() }),
    ).rejects.toBeInstanceOf(RouterError);
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not fail over after the stream is committed', async () => {
    const a1 = acct('a1');
    const onError = vi.fn();
    const attempt = vi.fn(async (_a: AccountConfig, markCommitted: () => void) => {
      markCommitted();
      throw new RouterError('auth', 'late');
    });
    await expect(
      runWithFailover({ ordered: [a1], mode: 'auto-on-error', attempt, onError, onSuccess: vi.fn() }),
    ).rejects.toBeInstanceOf(RouterError);
    expect(onError).not.toHaveBeenCalled();
  });

  it('manual mode never fails over', async () => {
    const a1 = acct('a1');
    const onError = vi.fn();
    const attempt = vi.fn(async () => {
      throw new RouterError('server', 'boom');
    });
    await expect(
      runWithFailover({ ordered: [a1], mode: 'manual', attempt, onError, onSuccess: vi.fn() }),
    ).rejects.toBeInstanceOf(RouterError);
    expect(onError).not.toHaveBeenCalled();
  });

  it('throws when no candidates are available', async () => {
    await expect(
      runWithFailover({ ordered: [], mode: 'auto-on-error', attempt: vi.fn(), onError: vi.fn(), onSuccess: vi.fn() }),
    ).rejects.toBeInstanceOf(RouterError);
  });
});
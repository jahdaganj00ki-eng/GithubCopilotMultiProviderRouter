import type { AccountConfig, ModelInfo, ProviderConfig, SelectionMode } from '../providers/types';
import { RouterError, isFailoverEligible } from '../util/errors';

export interface RouteContext {
  provider: ProviderConfig;
  model: ModelInfo;
  accounts: readonly AccountConfig[];
  now: number;
}

export interface OrderedResult {
  ordered: AccountConfig[];
  nextRrIndex: number;
}

/** Accounts that are enabled, not user-disabled, past cooldown, and offer the model. */
export function candidates(ctx: RouteContext): AccountConfig[] {
  const { provider, model, accounts, now } = ctx;
  const pool = accounts.filter(
    (a) => a.providerKey === provider.key && a.enabled && !a.userDisabled && a.cooldownUntil <= now,
  );
  if (model.servingAccountIds.length > 0) {
    const serving = new Set(model.servingAccountIds);
    return pool.filter((a) => serving.has(a.id));
  }
  return pool;
}

function rotate<T>(items: T[], by: number): T[] {
  if (items.length === 0) {
    return items;
  }
  const k = ((by % items.length) + items.length) % items.length;
  return [...items.slice(k), ...items.slice(0, k)];
}

/**
 * Ordered candidate list per selection mode.
 * - manual: exactly one (the active account, else the first) — never fails over.
 * - round-robin: all, rotated by rrIndex; returns the next persisted rrIndex.
 * - auto-on-error: active first, then the rest.
 */
export function orderedCandidates(ctx: RouteContext): OrderedResult {
  const { provider } = ctx;
  const pool = candidates(ctx);
  const mode: SelectionMode = provider.mode;

  if (pool.length === 0) {
    return { ordered: [], nextRrIndex: provider.rrIndex };
  }

  if (mode === 'manual') {
    const active = pool.find((a) => a.id === provider.activeAccountId) ?? pool[0];
    return { ordered: [active], nextRrIndex: provider.rrIndex };
  }

  if (mode === 'round-robin') {
    const ordered = rotate(pool, provider.rrIndex);
    const nextRrIndex = (provider.rrIndex + 1) % pool.length;
    return { ordered, nextRrIndex };
  }

  // auto-on-error
  const active = pool.find((a) => a.id === provider.activeAccountId);
  const rest = pool.filter((a) => a.id !== active?.id);
  return { ordered: active ? [active, ...rest] : rest, nextRrIndex: provider.rrIndex };
}

export function cooldownForKind(kind: RouterError['kind']): number {
  const now = Date.now();
  switch (kind) {
    case 'auth':
      return now + 5 * 60_000;
    case 'rate':
      return now + 30_000;
    case 'server':
      return now + 15_000;
    default:
      return now;
  }
}

export interface FailoverDeps {
  ordered: AccountConfig[];
  mode: SelectionMode;
  /** Run one attempt. Call markCommitted() before the first streamed part. */
  attempt(acct: AccountConfig, markCommitted: () => void): Promise<void>;
  onError(acct: AccountConfig, err: unknown): void;
  onSuccess(acct: AccountConfig): void;
}

/**
 * Core failover loop. Failover happens only before the first streamed part and only
 * for auth/rate/server errors in non-manual modes. `request`/`cancel` always surface.
 */
export async function runWithFailover(deps: FailoverDeps): Promise<void> {
  const { ordered, mode } = deps;
  let lastErr: unknown;

  for (const acct of ordered) {
    let committed = false;
    const markCommitted = () => {
      committed = true;
    };
    try {
      await deps.attempt(acct, markCommitted);
      deps.onSuccess(acct);
      return;
    } catch (e) {
      lastErr = e;
      const kind = e instanceof RouterError ? e.kind : 'server';
      if (!committed && mode !== 'manual' && isFailoverEligible(kind)) {
        deps.onError(acct, e);
        continue;
      }
      throw e;
    }
  }

  throw lastErr ?? new RouterError('request', 'No available accounts for this model');
}
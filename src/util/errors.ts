export type RouterErrorKind = 'auth' | 'rate' | 'server' | 'request' | 'cancel';

export class RouterError extends Error {
  readonly kind: RouterErrorKind;
  readonly status?: number;
  readonly accountId?: string;

  constructor(kind: RouterErrorKind, message: string, opts?: { status?: number; accountId?: string; cause?: unknown }) {
    super(message);
    this.name = 'RouterError';
    this.kind = kind;
    this.status = opts?.status;
    this.accountId = opts?.accountId;
    if (opts?.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export function isAbortError(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === 'AbortError' || (e as { code?: number }).code === 20 || e.message.toLowerCase().includes('aborted'))
  );
}

/** Classify an HTTP status (and optional body text) into a failover-eligible error kind. */
export function classifyStatus(status: number, bodyText?: string, accountId?: string): RouterError {
  const snippet = (bodyText ?? '').trim().slice(0, 300);
  const suffix = snippet ? ` - ${snippet}` : '';
  if (status === 401 || status === 403) {
    return new RouterError('auth', `Authentication failed (${status})${suffix}`, { status, accountId });
  }
  if (status === 429) {
    return new RouterError('rate', `Rate limited (429)${suffix}`, { status, accountId });
  }
  if (status >= 500) {
    return new RouterError('server', `Upstream server error (${status})${suffix}`, { status, accountId });
  }
  if (status >= 400) {
    return new RouterError('request', `Bad request (${status})${suffix}`, { status, accountId });
  }
  return new RouterError('server', `Unexpected status (${status})${suffix}`, { status, accountId });
}

export function isFailoverEligible(kind: RouterErrorKind): boolean {
  return kind === 'auth' || kind === 'rate' || kind === 'server';
}
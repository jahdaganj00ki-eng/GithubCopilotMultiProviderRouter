import type { LogOutputChannel } from 'vscode';

/** Thin wrapper over a LogOutputChannel so the rest of the code has a tiny, mockable surface. */
export interface Logger {
  trace(message: string, ...args: unknown[]): void;
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

const noop: Logger = {
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export function toLogger(channel: LogOutputChannel | undefined): Logger {
  if (!channel) {
    return noop;
  }
  const fmt = (message: string, args: unknown[]): string =>
    args.length ? `${message} ${args.map((a) => safeStringify(a)).join(' ')}` : message;
  return {
    trace: (m, ...a) => channel.trace(fmt(m, a)),
    debug: (m, ...a) => channel.debug(fmt(m, a)),
    info: (m, ...a) => channel.info(fmt(m, a)),
    warn: (m, ...a) => channel.warn(fmt(m, a)),
    error: (m, ...a) => channel.error(fmt(m, a)),
  };
}

export function safeStringify(value: unknown): string {
  try {
    if (typeof value === 'string') {
      return value;
    }
    if (value instanceof Error) {
      return `${value.name}: ${value.message}`;
    }
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
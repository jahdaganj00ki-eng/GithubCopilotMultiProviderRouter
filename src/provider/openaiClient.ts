import * as vscode from 'vscode';
import type { AccountConfig, ModelInfo } from '../providers/types';
import { convertMessages } from './messageConverter';
import { RouterError, classifyStatus, isAbortError } from '../util/errors';
import type { Logger } from '../util/logger';

export interface OpenHandle {
  accountId: string;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  buffer: string;
  dispose(): void;
}

export interface OpenAIClientDeps {
  getKey(accountId: string): Promise<string | undefined>;
  defaultHeadersFor(providerKey: string): Record<string, string>;
  logger: Logger;
  fetchImpl?: typeof fetch;
}

interface ToolCallAccum {
  id?: string;
  name?: string;
  args: string;
}

function normalizeBase(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/**
 * OpenAI-compatible streaming client. `open()` covers connect + HTTP status (the
 * failover-eligible window); `pump()` streams the body and marks the stream
 * committed on the first reported part.
 */
export class OpenAIClient {
  constructor(private readonly deps: OpenAIClientDeps) {}

  async open(args: {
    acct: AccountConfig;
    providerBaseUrl: string;
    model: ModelInfo;
    messages: readonly unknown[];
    options: { tools?: unknown; toolMode?: unknown };
    token: vscode.CancellationToken;
  }): Promise<OpenHandle> {
    const { acct, providerBaseUrl, model, messages, options, token } = args;
    const controller = new AbortController();
    const onCancel = () => controller.abort();
    const cancelSub = token.onCancellationRequested(onCancel);

    try {
      const base = normalizeBase(acct.baseUrl || providerBaseUrl);
      if (!base) {
        throw new RouterError('request', `No base URL configured for account "${acct.label}"`, {
          accountId: acct.id,
        });
      }
      const key = await this.deps.getKey(acct.id);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...this.deps.defaultHeadersFor(acct.providerKey),
      };
      if (key) {
        headers['Authorization'] = `Bearer ${key}`;
      }

      const converted = convertMessages(messages, options);
      const body: Record<string, unknown> = {
        model: model.upstreamId,
        messages: converted.messages,
        stream: true,
      };
      if (converted.tools) {
        body.tools = converted.tools;
        body.tool_choice = converted.tool_choice ?? 'auto';
      }

      const fetchImpl = this.deps.fetchImpl ?? fetch;
      const res = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        let text = '';
        try {
          text = await res.text();
        } catch {
          // ignore body read failure
        }
        throw classifyStatus(res.status, text, acct.id);
      }
      if (!res.body) {
        throw new RouterError('server', 'Response has no body', { accountId: acct.id });
      }

      const reader = res.body.getReader();
      return {
        accountId: acct.id,
        reader,
        buffer: '',
        dispose: () => {
          cancelSub.dispose();
          try {
            void reader.cancel();
          } catch {
            // ignore
          }
        },
      };
    } catch (e) {
      cancelSub.dispose();
      if (isAbortError(e)) {
        throw new RouterError('cancel', 'Request cancelled', { accountId: acct.id });
      }
      if (e instanceof RouterError) {
        throw e;
      }
      throw new RouterError('server', e instanceof Error ? e.message : String(e), { accountId: acct.id });
    }
  }

  async pump(
    handle: OpenHandle,
    progress: vscode.Progress<vscode.LanguageModelResponsePart2>,
    token: vscode.CancellationToken,
    onFirst: () => void,
  ): Promise<void> {
    const decoder = new TextDecoder();
    const toolCalls = new Map<number, ToolCallAccum>();
    let first = false;
    const emitFirst = () => {
      if (!first) {
        first = true;
        onFirst();
      }
    };

    try {
      for (;;) {
        if (token.isCancellationRequested) {
          throw new RouterError('cancel', 'Request cancelled', { accountId: handle.accountId });
        }
        const { done, value } = await handle.reader.read();
        if (done) {
          break;
        }
        handle.buffer += decoder.decode(value, { stream: true });

        let sep = handle.buffer.indexOf('\n\n');
        while (sep >= 0) {
          const raw = handle.buffer.slice(0, sep);
          handle.buffer = handle.buffer.slice(sep + 2);
          this.handleEvent(raw, progress, toolCalls, emitFirst);
          sep = handle.buffer.indexOf('\n\n');
        }
      }

      if (handle.buffer.trim()) {
        this.handleEvent(handle.buffer, progress, toolCalls, emitFirst);
      }
      this.finalizeToolCalls(toolCalls, progress, emitFirst);
    } catch (e) {
      if (isAbortError(e)) {
        throw new RouterError('cancel', 'Request cancelled', { accountId: handle.accountId });
      }
      if (e instanceof RouterError) {
        throw e;
      }
      throw new RouterError('server', e instanceof Error ? e.message : String(e), {
        accountId: handle.accountId,
      });
    } finally {
      handle.dispose();
    }
  }

  private handleEvent(
    raw: string,
    progress: vscode.Progress<vscode.LanguageModelResponsePart2>,
    toolCalls: Map<number, ToolCallAccum>,
    emitFirst: () => void,
  ): void {
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        continue;
      }
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') {
        continue;
      }
      let json: any;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      const choice = json?.choices?.[0];
      if (!choice) {
        continue;
      }
      const delta = choice.delta ?? {};

      if (typeof delta.content === 'string' && delta.content.length > 0) {
        emitFirst();
        progress.report(new vscode.LanguageModelTextPart(delta.content));
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : 0;
          let entry = toolCalls.get(idx);
          if (!entry) {
            entry = { args: '' };
            toolCalls.set(idx, entry);
          }
          if (typeof tc.id === 'string' && tc.id) {
            entry.id = tc.id;
          }
          if (typeof tc.function?.name === 'string' && tc.function.name) {
            entry.name = tc.function.name;
          }
          if (typeof tc.function?.arguments === 'string') {
            entry.args += tc.function.arguments;
          }
        }
      }
    }
  }

  private finalizeToolCalls(
    toolCalls: Map<number, ToolCallAccum>,
    progress: vscode.Progress<vscode.LanguageModelResponsePart2>,
    emitFirst: () => void,
  ): void {
    let n = 0;
    for (const [, tc] of toolCalls) {
      if (!tc.name) {
        continue;
      }
      let args: unknown = {};
      if (tc.args.trim()) {
        try {
          args = JSON.parse(tc.args);
        } catch {
          continue;
        }
      }
      emitFirst();
      const id = tc.id ?? `call_${Date.now().toString(36)}_${n++}`;
      progress.report(new vscode.LanguageModelToolCallPart(id, tc.name, args as object));
    }
  }
}
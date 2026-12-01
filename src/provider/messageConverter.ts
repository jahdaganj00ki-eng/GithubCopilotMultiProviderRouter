/**
 * Convert VS Code LanguageModelChatRequestMessage[] into OpenAI chat-completions
 * messages. Duck-typed (no `instanceof vscode.*`) so it is unit-testable without
 * the vscode runtime.
 */

export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content?: string | Array<Record<string, unknown>>;
  name?: string;
  tool_calls?: Array<Record<string, unknown>>;
  tool_call_id?: string;
}

export interface ConvertedRequest {
  messages: OpenAIChatMessage[];
  tools?: Array<Record<string, unknown>>;
  tool_choice?: 'auto' | 'required' | 'none';
}

type Part = Record<string, unknown>;

function isToolCallPart(p: Part): boolean {
  return p.callId !== undefined && p.name !== undefined && p.input !== undefined;
}
function isToolResultPart(p: Part): boolean {
  return p.callId !== undefined && p.content !== undefined && p.input === undefined;
}
function isDataPart(p: Part): boolean {
  return p.mimeType !== undefined && p.data !== undefined;
}
function isTextPart(p: Part): boolean {
  return typeof p.value === 'string';
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function dataUrl(mime: string, data: unknown): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);
  return `data:${mime};base64,${toBase64(bytes)}`;
}

function textOfToolResult(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((c) => (isTextPart(c as Part) ? String((c as Part).value) : ''))
      .join('');
  }
  return '';
}

function roleToOpenAI(role: unknown): 'system' | 'user' | 'assistant' {
  // LanguageModelChatMessageRole: User = 1, Assistant = 2, System = 3
  if (role === 2) {
    return 'assistant';
  }
  if (role === 3) {
    return 'system';
  }
  return 'user';
}

export function convertMessages(
  messages: readonly unknown[],
  options?: { tools?: unknown; toolMode?: unknown },
): ConvertedRequest {
  const out: OpenAIChatMessage[] = [];

  for (const raw of messages) {
    const msg = raw as { role?: unknown; name?: string; content?: unknown };
    const role = roleToOpenAI(msg.role);
    const parts = Array.isArray(msg.content) ? (msg.content as Part[]) : [];

    if (role === 'assistant') {
      const text = parts.filter(isTextPart).map((p) => String(p.value)).join('');
      const toolCalls = parts.filter(isToolCallPart).map((p) => ({
        id: String(p.callId),
        type: 'function',
        function: { name: String(p.name), arguments: JSON.stringify(p.input ?? {}) },
      }));
      const assistant: OpenAIChatMessage = { role: 'assistant' };
      if (text) {
        assistant.content = text;
      }
      if (toolCalls.length) {
        assistant.tool_calls = toolCalls;
      }
      if (msg.name) {
        assistant.name = msg.name;
      }
      out.push(assistant);
      continue;
    }

    // user / system: emit tool results as separate `tool` messages
    for (const p of parts) {
      if (isToolResultPart(p)) {
        out.push({
          role: 'tool',
          tool_call_id: String(p.callId),
          content: textOfToolResult(p.content),
        });
      }
    }

    const contentParts: Array<Record<string, unknown>> = [];
    for (const p of parts) {
      if (isTextPart(p)) {
        contentParts.push({ type: 'text', text: String(p.value) });
      } else if (isDataPart(p) && String(p.mimeType).startsWith('image/')) {
        contentParts.push({ type: 'image_url', image_url: { url: dataUrl(String(p.mimeType), p.data) } });
      }
    }

    if (role === 'system') {
      const text = contentParts
        .filter((c) => c.type === 'text')
        .map((c) => String(c.text))
        .join('');
      out.push({ role: 'system', content: text, ...(msg.name ? { name: msg.name } : {}) });
      continue;
    }

    if (contentParts.length === 0) {
      out.push({ role: 'user', content: '' });
    } else if (contentParts.every((c) => c.type === 'text')) {
      out.push({ role: 'user', content: contentParts.map((c) => String(c.text)).join('') });
    } else {
      out.push({ role: 'user', content: contentParts });
    }
  }

  const result: ConvertedRequest = { messages: out };

  const tools = Array.isArray(options?.tools) ? (options?.tools as unknown[]) : [];
  if (tools.length) {
    result.tools = tools.map((t) => {
      const tool = t as { name?: string; description?: string; inputSchema?: unknown };
      return {
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema ?? { type: 'object', properties: {} },
        },
      };
    });
    const mode = options?.toolMode;
    result.tool_choice = mode === 1 || mode === 'required' ? 'required' : 'auto';
  }

  return result;
}
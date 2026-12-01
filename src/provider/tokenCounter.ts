/**
 * Token estimation. Never throws. Accepts a string or a LanguageModelChatRequestMessage.
 */

export function messageToString(message: unknown): string {
  if (typeof message === 'string') {
    return message;
  }
  const msg = message as { content?: unknown; value?: unknown };
  if (typeof msg?.value === 'string') {
    return msg.value;
  }
  if (Array.isArray(msg?.content)) {
    return (msg.content as Array<Record<string, unknown>>)
      .map((p) => (typeof p?.value === 'string' ? p.value : ''))
      .join('');
  }
  return '';
}

export function countTokens(text: string | unknown): number {
  try {
    const s = messageToString(text);
    return Math.ceil(s.length / 4);
  } catch {
    return 0;
  }
}
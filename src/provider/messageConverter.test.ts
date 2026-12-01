import { describe, it, expect } from 'vitest';
import { convertMessages } from './messageConverter';

describe('convertMessages', () => {
  it('maps user text and system roles', () => {
    const out = convertMessages([
      { role: 3, content: [{ value: 'sys' }] },
      { role: 1, content: [{ value: 'hi' }] },
    ]);
    expect(out.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(out.messages[1]).toEqual({ role: 'user', content: 'hi' });
  });

  it('maps image data parts to data URLs', () => {
    const out = convertMessages([
      { role: 1, content: [{ value: 'look' }, { mimeType: 'image/png', data: new Uint8Array([1, 2, 3]) }] },
    ]);
    const content = out.messages[0].content as Array<Record<string, any>>;
    expect(content[0]).toEqual({ type: 'text', text: 'look' });
    expect(content[1].type).toBe('image_url');
    expect(content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
  });

  it('maps tool results to tool messages', () => {
    const out = convertMessages([{ role: 1, content: [{ callId: 'c1', content: [{ value: 'result' }] }] }]);
    expect(out.messages[0]).toEqual({ role: 'tool', tool_call_id: 'c1', content: 'result' });
  });

  it('maps assistant tool calls', () => {
    const out = convertMessages([{ role: 2, content: [{ callId: 'c1', name: 'fn', input: { a: 1 } }] }]);
    const msg = out.messages[0];
    expect(msg.role).toBe('assistant');
    expect(msg.tool_calls?.[0]).toEqual({
      id: 'c1',
      type: 'function',
      function: { name: 'fn', arguments: JSON.stringify({ a: 1 }) },
    });
  });

  it('maps tools and tool_choice', () => {
    const out = convertMessages([{ role: 1, content: [{ value: 'x' }] }], {
      tools: [{ name: 'fn', description: 'd', inputSchema: { type: 'object' } }],
      toolMode: 1,
    });
    expect(out.tools?.[0]).toEqual({
      type: 'function',
      function: { name: 'fn', description: 'd', parameters: { type: 'object' } },
    });
    expect(out.tool_choice).toBe('required');
  });
});
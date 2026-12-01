import type { ProviderPreset } from './types';

/**
 * Provider presets. Base URLs are intentionally blank: the user must supply them
 * (never guess/hardcode endpoints). Presets differ only by default headers.
 */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    key: 'kilo-gateway',
    displayName: 'Kilo Gateway',
    defaultHeaders: {},
  },
  {
    key: 'openrouter',
    displayName: 'OpenRouter',
    defaultHeaders: {},
  },
  {
    key: 'nvidia-nim',
    displayName: 'NVIDIA NIM',
    defaultHeaders: {},
  },
  {
    key: 'custom-openai',
    displayName: 'Custom OpenAI-compatible',
    defaultHeaders: {},
  },
];

const PRESET_MAP = new Map(PROVIDER_PRESETS.map((p) => [p.key, p]));

export function getPreset(key: string): ProviderPreset | undefined {
  return PRESET_MAP.get(key);
}

export function presetDisplayName(key: string): string {
  return PRESET_MAP.get(key)?.displayName ?? key;
}

export function defaultHeadersFor(key: string): Record<string, string> {
  return { ...(PRESET_MAP.get(key)?.defaultHeaders ?? {}) };
}
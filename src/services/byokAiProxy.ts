export type ByokAgentId = 'gemini' | 'chatgpt' | 'claude';

export interface ByokAgentCatalogEntry {
  id: ByokAgentId;
  name: string;
  providerLabel: string;
  defaultModel: string;
}

export const BYOK_AGENT_CATALOG: readonly ByokAgentCatalogEntry[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    providerLabel: 'Google AI Studio',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    providerLabel: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'claude',
    name: 'Claude',
    providerLabel: 'Anthropic',
    defaultModel: 'claude-3-7-sonnet-latest',
  },
] as const;

export function isByokAgentId(value: unknown): value is ByokAgentId {
  return value === 'gemini' || value === 'chatgpt' || value === 'claude';
}

export function getByokCatalogEntry(agentId: ByokAgentId): ByokAgentCatalogEntry {
  return BYOK_AGENT_CATALOG.find((item) => item.id === agentId) ?? BYOK_AGENT_CATALOG[0]!;
}

/**
 * Returns only the last 4 characters of a raw key so the browser can indicate a key is stored
 * without ever exposing full secret material.
 */
export function maskByokKeySuffix(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 4) return '••••';
  return trimmed.slice(-4);
}

/**
 * Invokes the user's selected BYOK provider directly from Cloud Run server memory.
 * Self-contained copy of `@helm/core/src/ai/byok.ts` so `Helm Website/Dockerfile` stays standalone.
 */
export async function callByokAiProvider(
  agentId: ByokAgentId,
  apiKey: string,
  model: string,
  prompt: string,
  maxTokens = 1000,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const boundedTokens = Math.max(64, Math.min(4000, Math.round(maxTokens)));
  const resolvedModel = model.trim() || getByokCatalogEntry(agentId).defaultModel;
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(30_000)
      : undefined;

  if (agentId === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolvedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: timeoutSignal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: boundedTokens,
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Gemini request failed (${res.status}): ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (
      json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? ''
    );
  }

  if (agentId === 'chatgpt') {
    const res = await fetchFn('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: timeoutSignal,
      body: JSON.stringify({
        model: resolvedModel,
        temperature: 0.3,
        max_tokens: boundedTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`ChatGPT request failed (${res.status}): ${errText.slice(0, 180)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return (json.choices?.[0]?.message?.content ?? '').trim();
  }

  const res = await fetchFn('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    signal: timeoutSignal,
    body: JSON.stringify({
      model: resolvedModel,
      max_tokens: boundedTokens,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Claude request failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  const json = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
  const block = json.content?.find((b) => b.type === 'text');
  return (block?.text ?? '').trim();
}

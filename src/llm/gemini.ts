import type { LlmPort } from './port.js';

export interface GeminiOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Entfernt Markdown-Zäune, falls das Modell trotz JSON-Modus welche liefert. */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(t);
}

export class GeminiClient implements LlmPort {
  readonly model: string;
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly o: GeminiOptions) {
    this.model = o.model;
    this.base = (o.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    this.doFetch = o.fetch ?? fetch;
  }

  async generateJson(req: { system: string; prompt: string }): Promise<unknown> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.o.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.8, maxOutputTokens: 32768 },
        }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 120_000),
      });
    } catch {
      throw new Error('Gemini nicht erreichbar oder zu langsam');
    }
    if (!res.ok) {
      if (res.status === 429) throw new Error('Gemini: Kontingent oder Rate-Limit erreicht, bitte später erneut versuchen');
      if (res.status === 400 || res.status === 403) throw new Error(`Gemini lehnt die Anfrage ab (HTTP ${res.status}); API-Key, Modellname und Region prüfen`);
      throw new Error(`Gemini: HTTP ${res.status}`);
    }
    const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    if (!text) throw new Error(`Gemini lieferte keine Antwort${j.promptFeedback?.blockReason ? ` (blockiert: ${j.promptFeedback.blockReason})` : ''}`);
    try {
      return parseJsonLoose(text);
    } catch {
      throw new Error(`Gemini lieferte kein gültiges JSON${cand?.finishReason === 'MAX_TOKENS' ? ' (Antwort abgeschnitten)' : ''}`);
    }
  }
}

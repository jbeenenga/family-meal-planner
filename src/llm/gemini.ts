import type { LlmPort } from './port.js';

export interface GeminiOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Wartezeiten (ms) vor Wiederholungen bei 503 (Überlastung); Standard 2 s und 6 s */
  retryDelaysMs?: number[];
  /** Höchstens so viele Anfragen pro Minute und Modell (Free-Tier oft 5); 0 = unbegrenzt. Standard 5 */
  requestsPerMinute?: number;
  /** Für Tests: Uhr und Wartefunktion */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Denktiefe bei Gemini-3-Modellen (minimal|low|medium|high); leer = Modellstandard. Standard low */
  thinkingLevel?: string;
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
  private readonly sent: number[] = [];
  private gate: Promise<void> = Promise.resolve();

  constructor(private readonly o: GeminiOptions) {
    this.model = o.model;
    this.base = (o.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    this.doFetch = o.fetch ?? fetch;
  }

  async generateJson(req: { system: string; prompt: string }): Promise<unknown> {
    const delays = this.o.retryDelaysMs ?? [2000, 6000];
    let res: Response | undefined;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      res = await this.post(req);
      if (res.status !== 503 || attempt === delays.length) break;
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
    return this.read(res!);
  }

  /** Hält das Limit „Anfragen pro Minute“ ein: wartet, bis im letzten 60-s-Fenster wieder Platz ist. Aufrufe werden der Reihe nach bedient. */
  private throttle(): Promise<void> {
    const limit = this.o.requestsPerMinute ?? 5;
    if (limit <= 0) return Promise.resolve();
    const now = this.o.now ?? Date.now;
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const turn = this.gate.then(async () => {
      for (;;) {
        const t = now();
        while (this.sent.length && (this.sent[0] ?? 0) <= t - 60_000) this.sent.shift();
        if (this.sent.length < limit) {
          this.sent.push(t);
          return;
        }
        await sleep((this.sent[0] ?? t) + 60_000 - t + 50);
      }
    });
    this.gate = turn.catch(() => undefined);
    return turn;
  }

  private thinking(): { thinkingConfig?: { thinkingLevel: string } } {
    const level = this.o.thinkingLevel ?? 'low';
    return level && /^gemini-3/.test(this.model) ? { thinkingConfig: { thinkingLevel: level } } : {};
  }

  private async post(req: { system: string; prompt: string }): Promise<Response> {
    await this.throttle();
    try {
      return await this.doFetch(`${this.base}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.o.apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: req.system }] },
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.8, maxOutputTokens: 32768, ...this.thinking() },
        }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 120_000),
      });
    } catch {
      throw new Error('Gemini nicht erreichbar oder zu langsam');
    }
  }

  private async read(res: Response): Promise<unknown> {
    if (!res.ok) {
      if (res.status === 404) throw new Error('Gemini kennt das Modell nicht oder bietet es neuen Nutzern nicht mehr an; GEMINI_MODEL anpassen (z. B. gemini-flash-latest)');
      if (res.status === 503) throw new Error('Gemini ist gerade überlastet, bitte in einer Minute erneut versuchen');
      if (res.status === 402) throw new Error('Gemini: Das Guthaben des Google-Projekts ist aufgebraucht (aistudio.google.com/billing)');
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

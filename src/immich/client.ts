export interface ImmichOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Nur lesender Zugriff auf Immich: Favoriten auflisten und Vorschaubilder holen. */
export class ImmichClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private cache: { at: number; ids: string[] } | null = null;

  constructor(private readonly o: ImmichOptions) {
    this.base = o.baseUrl.replace(/\/+$/, '');
    this.doFetch = o.fetch ?? fetch;
  }

  private async req(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: { 'x-api-key': this.o.apiKey, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
    } catch {
      throw new Error('Immich nicht erreichbar');
    }
    if (!res.ok) throw new Error(`Immich ${method} ${path.split('?')[0]}: HTTP ${res.status}`);
    return res;
  }

  /** IDs der favorisierten Bilder (höchstens `max`), eine Stunde zwischengespeichert. */
  async favoriteIds(max = 1000, maxAgeMs = 3_600_000): Promise<string[]> {
    if (this.cache && Date.now() - this.cache.at < maxAgeMs) return this.cache.ids;
    const ids: string[] = [];
    for (let page = 1; ids.length < max && page <= 20; page++) {
      const r = await this.req('POST', '/api/search/metadata', { isFavorite: true, type: 'IMAGE', size: 250, page, withDeleted: false });
      const j = (await r.json()) as { assets?: { items?: { id: string }[]; nextPage?: string | null } };
      ids.push(...(j.assets?.items ?? []).map((a) => a.id));
      if (!j.assets?.nextPage) break;
    }
    this.cache = { at: Date.now(), ids: ids.slice(0, max) };
    return this.cache.ids;
  }

  /** Vorschaubild (nicht das Original). */
  async preview(id: string): Promise<Response> {
    return this.req('GET', `/api/assets/${encodeURIComponent(id)}/thumbnail?size=preview`);
  }
}

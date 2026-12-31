export interface ImmichOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface ImmichAlbum {
  id: string;
  name: string;
  count: number;
}

interface AlbumAsset {
  id: string;
  type: string;
  isTrashed?: boolean;
  visibility?: string;
}

/** Nur lesender Zugriff auf Immich: Favoriten und Alben auflisten, Vorschaubilder holen. */
export class ImmichClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private cache: { key: string; at: number; ids: string[] } | null = null;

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
    return this.cached('favorites', maxAgeMs, () => this.searchIds({ isFavorite: true }, max));
  }

  /**
   * IDs der Bilder eines Albums, auch die von anderen Mitgliedern; zehn Minuten zwischengespeichert.
   * Immich bis v2 liefert sie am Album selbst (die Suche fände dort nur eigene Bilder und die von Partnern),
   * ab v3 gibt es sie nur noch über die Suche.
   */
  async albumImageIds(albumId: string, max = 1000, maxAgeMs = 600_000): Promise<string[]> {
    return this.cached(`album:${albumId}`, maxAgeMs, async () => {
      const r = await this.req('GET', `/api/albums/${encodeURIComponent(albumId)}`);
      const { assets } = (await r.json()) as { assets?: AlbumAsset[] };
      if (!assets) return this.searchIds({ albumIds: [albumId] }, max);
      return assets
        .filter((a) => a.type === 'IMAGE' && !a.isTrashed && a.visibility !== 'hidden' && a.visibility !== 'locked')
        .map((a) => a.id)
        .slice(0, max);
    });
  }

  /** Eigene und mit dem Benutzer des API-Keys geteilte Alben, nach Namen sortiert. */
  async albums(): Promise<ImmichAlbum[]> {
    const list = async (query: string) => (await (await this.req('GET', `/api/albums${query}`)).json()) as { id: string; albumName: string; assetCount?: number }[];
    // Bis v2 liefert die Liste ohne Parameter nur eigene Alben, geteilte kommen mit ?shared=true dazu
    const all = [...(await list('')), ...(await list('?shared=true'))];
    const byId = new Map(all.map((a) => [a.id, { id: a.id, name: a.albumName, count: a.assetCount ?? 0 }]));
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  private async cached(key: string, maxAgeMs: number, load: () => Promise<string[]>): Promise<string[]> {
    if (this.cache?.key === key && Date.now() - this.cache.at < maxAgeMs) return this.cache.ids;
    const ids = await load();
    this.cache = { key, at: Date.now(), ids };
    return ids;
  }

  private async searchIds(filter: Record<string, unknown>, max: number): Promise<string[]> {
    const ids: string[] = [];
    for (let page = 1; ids.length < max && page <= 20; page++) {
      const r = await this.req('POST', '/api/search/metadata', { ...filter, type: 'IMAGE', size: 250, page, withDeleted: false });
      const j = (await r.json()) as { assets?: { items?: { id: string }[]; nextPage?: string | null } };
      ids.push(...(j.assets?.items ?? []).map((a) => a.id));
      if (!j.assets?.nextPage) break;
    }
    return ids.slice(0, max);
  }

  /** Vorschaubild (nicht das Original). */
  async preview(id: string): Promise<Response> {
    return this.req('GET', `/api/assets/${encodeURIComponent(id)}/thumbnail?size=preview`);
  }
}

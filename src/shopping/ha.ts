import type { ListItem, ShoppingPort } from './port.js';

/*
 * Home-Assistant-Anbindung über die REST-API (Doku: contributors.home-assistant.io/core/internals/rest-api).
 *  - POST /api/services/todo/add_item        { entity_id, item, description }
 *  - POST /api/services/todo/get_items?return_response   { entity_id, status }  -> { service_response: { <entity>: { items } } }
 * Nicht dokumentiert und am echten Konto zu prüfen: wie Bring! "description" anzeigt und wie es Dubletten behandelt.
 */
export interface HaOptions {
  baseUrl: string;
  token: string;
  entityId: string;
  allowWrite: boolean;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class HaShopping implements ShoppingPort {
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly o: HaOptions) {
    this.base = o.baseUrl.replace(/\/+$/, '');
    this.doFetch = o.fetch ?? fetch;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.o.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
    } catch {
      throw new Error('Home Assistant nicht erreichbar');
    }
    if (!res.ok) throw new Error(`Home Assistant ${path.split('?')[0]}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async listOpenItems(): Promise<ListItem[]> {
    const r = await this.post<{ service_response?: Record<string, { items?: { uid?: string; summary: string; description?: string | null }[] }> }>(
      '/api/services/todo/get_items?return_response',
      { entity_id: this.o.entityId, status: ['needs_action'] },
    );
    const items = r.service_response?.[this.o.entityId]?.items;
    if (!items) throw new Error(`Home Assistant kennt die Liste ${this.o.entityId} nicht oder liefert keine Artikel`);
    return items.map((i) => ({ uid: i.uid, name: i.summary, description: i.description || null }));
  }

  async addItem(name: string, description: string | null): Promise<void> {
    if (!this.o.allowWrite) throw new Error('Schreibzugriff gesperrt (HA_WRITE=false)');
    await this.post('/api/services/todo/add_item', {
      entity_id: this.o.entityId,
      item: name,
      ...(description ? { description } : {}),
    });
  }
}

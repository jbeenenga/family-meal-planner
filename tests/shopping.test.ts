import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import type { WeekPlan } from '../src/domain/types.js';
import { HaShopping } from '../src/shopping/ha.js';
import { MockShopping } from '../src/shopping/mock.js';
import { ShoppingService } from '../src/shopping/service.js';
import { openDb, type Db } from '../src/store/db.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const W = '2027-01-04';

let db: Db;
let plans: PlanService;
let mock: MockShopping;
const svc = (write = true) => new ShoppingService(db, plans, mock, write);

beforeEach(() => {
  db = openDb(':memory:');
  plans = new PlanService(db);
  mock = new MockShopping();
  plans.import(example());
});

describe('Bring!-Übertragung (Mock)', () => {
  it('Vorschau: nur Artikel zum Kaufen, nicht "vermutlich im Haus"', async () => {
    const p = (await svc().preview(W))!;
    expect(p.items.length).toBe(example().shoppingList!.filter((i) => !i.pantry).length);
    expect(p.items.every((i) => i.status === 'new')).toBe(true);
    expect(p.items.some((i) => i.name === 'Salz')).toBe(false);
  });

  it('sendet die gewählten Artikel mit Menge als Beschreibung', async () => {
    const r = await svc().send(W, ['Milch', 'Eier']);
    expect(r).toMatchObject({ dryRun: false, sent: ['Milch', 'Eier'], failed: [] });
    expect(mock.items).toEqual([
      { name: 'Milch', description: '1 l' },
      { name: 'Eier', description: '6 Stück' },
    ]);
  });

  it('doppeltes Senden: zweiter Versuch sendet nichts mehr', async () => {
    await svc().send(W, ['Milch']);
    const r = (await svc().send(W, ['Milch'])) as { sent: string[]; skipped: { reason: string }[] };
    expect(r.sent).toEqual([]);
    expect(r.skipped).toEqual([{ name: 'Milch', reason: 'sent' }]);
    expect(mock.added).toEqual(['Milch']);
  });

  it('gleichzeitiges Senden wird abgewiesen', async () => {
    const s = svc();
    const [a, b] = await Promise.all([s.send(W, ['Milch']), s.send(W, ['Milch'])]);
    const errors = [a, b].filter((x) => 'error' in x);
    expect(errors).toHaveLength(1);
    expect(mock.added).toEqual(['Milch']);
  });

  it('Artikel, die schon auf der Liste stehen, werden angezeigt und nicht überschrieben', async () => {
    mock.items.push({ name: 'milch', description: '2 Liter' });
    const pv = (await svc().preview(W))!;
    expect(pv.items.find((i) => i.name === 'Milch')).toMatchObject({ status: 'on_list', existing: '2 Liter' });
    const r = (await svc().send(W, ['Milch', 'Eier'])) as { sent: string[]; skipped: { name: string; reason: string }[] };
    expect(r.sent).toEqual(['Eier']);
    expect(r.skipped).toEqual([{ name: 'Milch', reason: 'on_list' }]);
    expect(mock.items.find((i) => i.name === 'milch')!.description).toBe('2 Liter');
  });

  it('Probelauf (HA_WRITE=false) sendet nichts und merkt sich nichts', async () => {
    const r = await svc(false).send(W, ['Milch']);
    expect(r).toMatchObject({ dryRun: true, sent: ['Milch'] });
    expect(mock.added).toEqual([]);
    expect((await svc(false).preview(W))!.items.find((i) => i.name === 'Milch')!.status).toBe('new');
  });

  it('Home Assistant nicht erreichbar: Senden gesperrt, App weiter nutzbar', async () => {
    mock.down = true;
    const pv = (await svc().preview(W))!;
    expect(pv.listError).toBe('Home Assistant nicht erreichbar');
    expect(await svc().send(W, ['Milch'])).toMatchObject({ error: 'list_unreadable' });
  });

  it('Fehler bei einem Artikel stoppt die anderen nicht und wird nicht als gesendet gemerkt', async () => {
    mock.failFor.add('Eier');
    const r = (await svc().send(W, ['Eier', 'Milch'])) as { sent: string[]; failed: { name: string }[] };
    expect(r.sent).toEqual(['Milch']);
    expect(r.failed.map((f) => f.name)).toEqual(['Eier']);
    mock.failFor.clear();
    const again = (await svc().send(W, ['Eier'])) as { sent: string[] };
    expect(again.sent).toEqual(['Eier']);
  });

  it('unbekannte Namen werden gemeldet, nicht gesendet', async () => {
    const r = (await svc().send(W, ['Gibt es nicht'])) as { skipped: { reason: string }[] };
    expect(r.skipped[0]!.reason).toBe('unknown');
    expect(mock.added).toEqual([]);
  });
});

describe('Home-Assistant-Client', () => {
  let server: Server;
  let base: string;
  let hits: { url: string; auth?: string; body: unknown }[];
  let reply: (url: string) => { status?: number; json: unknown };

  beforeEach(async () => {
    hits = [];
    reply = () => ({ json: [] });
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      hits.push({ url: req.url!, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') });
      const out = reply(req.url!);
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise<void>((r) => server.close(() => r())));

  const ha = (allowWrite = true) => new HaShopping({ baseUrl: base, token: 'ha_geheim', entityId: 'todo.einkaufen', allowWrite });

  it('add_item: Name als item, Menge als description', async () => {
    await ha().addItem('Milch', '1 l');
    expect(hits[0]).toMatchObject({ url: '/api/services/todo/add_item', auth: 'Bearer ha_geheim', body: { entity_id: 'todo.einkaufen', item: 'Milch', description: '1 l' } });
  });

  it('get_items: liest offene Artikel aus service_response', async () => {
    reply = () => ({ json: { changed_states: [], service_response: { 'todo.einkaufen': { items: [{ uid: 'u1', summary: 'Butter', description: '250 g' }, { summary: 'Brot' }] } } } });
    expect(await ha().listOpenItems()).toEqual([
      { uid: 'u1', name: 'Butter', description: '250 g' },
      { uid: undefined, name: 'Brot', description: null },
    ]);
    expect(hits[0]!.url).toBe('/api/services/todo/get_items?return_response');
  });

  it('falsche Entität: klare Meldung', async () => {
    reply = () => ({ json: { service_response: {} } });
    await expect(ha().listOpenItems()).rejects.toThrow('kennt die Liste todo.einkaufen nicht');
  });

  it('Schreibzugriff gesperrt', async () => {
    await expect(ha(false).addItem('Milch', null)).rejects.toThrow('Schreibzugriff gesperrt');
    expect(hits).toHaveLength(0);
  });

  it('Fehlermeldung ohne Token', async () => {
    reply = () => ({ status: 401, json: {} });
    const e = (await ha().listOpenItems().catch((x: Error) => x)) as Error;
    expect(e.message).toBe('Home Assistant /api/services/todo/get_items: HTTP 401');
    expect(e.message).not.toContain('ha_geheim');
  });
});

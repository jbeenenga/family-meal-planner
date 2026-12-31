import { describe, expect, it } from 'vitest';
import { DEFAULT_SLIDESHOW, normalizeSlideshow, slideshowAllowedNow } from '../src/domain/slideshow.js';
import { ImmichClient } from '../src/immich/client.js';
import { SettingsStore } from '../src/domain/settings.js';
import { openDb } from '../src/store/db.js';

// Mittwoch, 6. Januar 2027, 10:00 MEZ = 09:00 UTC
const at = (iso: string) => new Date(iso);

describe('Zeitplan', () => {
  const s = { ...DEFAULT_SLIDESHOW, from: '06:00', to: '22:00' };
  it('innerhalb und außerhalb des Fensters', () => {
    expect(slideshowAllowedNow(s, at('2027-01-06T09:00:00Z'))).toBe(true);
    expect(slideshowAllowedNow(s, at('2027-01-06T04:30:00Z'))).toBe(false); // 05:30 Berlin
    expect(slideshowAllowedNow(s, at('2027-01-06T21:00:00Z'))).toBe(false); // 22:00 Berlin = Ende exklusiv
  });
  it('Wochentage und Aus-Schalter', () => {
    expect(slideshowAllowedNow({ ...s, days: [1, 2] }, at('2027-01-06T09:00:00Z'))).toBe(false);
    expect(slideshowAllowedNow({ ...s, enabled: false }, at('2027-01-06T09:00:00Z'))).toBe(false);
  });
  it('über Mitternacht: nach Mitternacht zählt der Vortag', () => {
    const n = { ...s, from: '20:00', to: '02:00', days: [3] }; // nur Mittwoch-Abend
    expect(slideshowAllowedNow(n, at('2027-01-06T20:00:00Z'))).toBe(true); // Mi 21:00
    expect(slideshowAllowedNow(n, at('2027-01-06T23:30:00Z'))).toBe(true); // Do 00:30 (zählt zu Mi)
    expect(slideshowAllowedNow(n, at('2027-01-07T20:00:00Z'))).toBe(false); // Do 21:00
  });
  it('Sommerzeit: Berlin-Uhrzeit, nicht UTC', () => {
    expect(slideshowAllowedNow(s, at('2027-07-07T04:30:00Z'))).toBe(true); // 06:30 MESZ
    expect(slideshowAllowedNow(s, at('2027-07-07T03:30:00Z'))).toBe(false); // 05:30 MESZ
  });
  it('gleiche Zeiten = ganztägig', () => {
    expect(slideshowAllowedNow({ ...s, from: '00:00', to: '00:00' }, at('2027-01-06T01:00:00Z'))).toBe(true);
  });
});

describe('Einstellungen', () => {
  it('begrenzt und verwirft Unsinn', () => {
    const n = normalizeSlideshow({ idleSeconds: 1, secondsPerImage: 99999, days: [0, 3, 3, 9, 'x'], from: '25:00', to: '07:30', enabled: 'ja' });
    expect(normalizeSlideshow({ albumId: '../x' }).albumId).toBe('');
    const id = '33333333-3333-3333-3333-333333333333';
    expect(normalizeSlideshow({ albumId: id }).albumId).toBe(id);
    expect(normalizeSlideshow({ albumId: '' }, { ...DEFAULT_SLIDESHOW, albumId: id }).albumId).toBe('');
    expect(n).toMatchObject({ idleSeconds: 3, secondsPerImage: 300, days: [3], from: DEFAULT_SLIDESHOW.from, to: '07:30', enabled: true });
  });
  it('wird in SQLite gespeichert und teilweise aktualisiert', () => {
    const db = openDb(':memory:');
    const st = new SettingsStore(db);
    expect(st.slideshow()).toEqual(DEFAULT_SLIDESHOW);
    st.setSlideshow({ idleSeconds: 300 });
    st.setSlideshow({ enabled: false });
    expect(new SettingsStore(db).slideshow()).toMatchObject({ idleSeconds: 300, enabled: false });
  });
});

describe('Immich-Client', () => {
  it('liest Favoriten seitenweise mit API-Key und holt Vorschaubilder', async () => {
    const calls: { url: string; key: string | null; body?: string }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      calls.push({ url, key: h['x-api-key'] ?? null, body: init.body as string | undefined });
      if (url.endsWith('/api/search/metadata')) {
        const page = JSON.parse(init.body as string).page;
        return new Response(JSON.stringify({ assets: { items: [{ id: `a${page}` }], nextPage: page < 2 ? String(page + 1) : null } }), { status: 200 });
      }
      return new Response('bild', { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as unknown as typeof fetch;
    const c = new ImmichClient({ baseUrl: 'http://immich/', apiKey: 'k', fetch: f });
    expect(await c.favoriteIds()).toEqual(['a1', 'a2']);
    expect(JSON.parse(calls[0]!.body!)).toMatchObject({ isFavorite: true, type: 'IMAGE' });
    await c.favoriteIds();
    expect(calls).toHaveLength(2); // zweiter Aufruf aus dem Zwischenspeicher
    const r = await c.preview('abc');
    expect(await r.text()).toBe('bild');
    expect(calls.at(-1)).toMatchObject({ url: 'http://immich/api/assets/abc/thumbnail?size=preview', key: 'k' });
  });

  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it('Album bis v2: nimmt die Bilder am Album, auch fremde, ohne Videos, Papierkorb und Verstecktes', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return json({
        assets: [
          { id: 'eigen', type: 'IMAGE', ownerId: 'ich', visibility: 'timeline' },
          { id: 'fremd', type: 'IMAGE', ownerId: 'andere', visibility: 'archive' },
          { id: 'video', type: 'VIDEO' },
          { id: 'weg', type: 'IMAGE', isTrashed: true },
          { id: 'versteckt', type: 'IMAGE', visibility: 'hidden' },
        ],
      });
    }) as unknown as typeof fetch;
    const c = new ImmichClient({ baseUrl: 'http://immich', apiKey: 'k', fetch: f });
    expect(await c.albumImageIds('album-1')).toEqual(['eigen', 'fremd']);
    await c.albumImageIds('album-1');
    expect(urls).toEqual(['http://immich/api/albums/album-1']); // zweiter Aufruf aus dem Zwischenspeicher
  });

  it('Album ab v3: sucht nach albumIds; ein Wechsel der Quelle nutzt nicht den alten Zwischenspeicher', async () => {
    const bodies: unknown[] = [];
    const f = (async (url: string, init: RequestInit) => {
      if (url.includes('/api/albums/')) return json({ id: 'album-1', assetCount: 1 });
      const body = JSON.parse(init.body as string);
      bodies.push(body);
      return json({ assets: { items: [{ id: body.isFavorite ? 'favorit' : 'aus-album' }], nextPage: null } });
    }) as unknown as typeof fetch;
    const c = new ImmichClient({ baseUrl: 'http://immich', apiKey: 'k', fetch: f });
    expect(await c.favoriteIds()).toEqual(['favorit']);
    expect(await c.albumImageIds('album-1')).toEqual(['aus-album']);
    expect(bodies[1]).toMatchObject({ albumIds: ['album-1'], type: 'IMAGE' });
    expect(bodies[1]).not.toHaveProperty('isFavorite');
  });

  it('Alben: eigene und geteilte zusammen, ohne Doppelte, nach Namen sortiert', async () => {
    const f = (async (url: string) =>
      json(url.endsWith('?shared=true')
        ? [{ id: '2', albumName: 'Familie', assetCount: 3 }, { id: '3', albumName: 'Zoo', assetCount: 1 }]
        : [{ id: '2', albumName: 'Familie', assetCount: 3 }, { id: '1', albumName: 'Urlaub', assetCount: 5 }])) as unknown as typeof fetch;
    const c = new ImmichClient({ baseUrl: 'http://immich', apiKey: 'k', fetch: f });
    expect(await c.albums()).toEqual([
      { id: '2', name: 'Familie', count: 3 },
      { id: '1', name: 'Urlaub', count: 5 },
      { id: '3', name: 'Zoo', count: 1 },
    ]);
  });

  it('Fehler enthalten keinen Key', async () => {
    const f = (async () => new Response('x', { status: 401 })) as unknown as typeof fetch;
    const c = new ImmichClient({ baseUrl: 'http://immich', apiKey: 'geheim', fetch: f });
    await expect(c.favoriteIds()).rejects.toThrow(/HTTP 401/);
    await expect(c.favoriteIds()).rejects.not.toThrow(/geheim/);
  });
});

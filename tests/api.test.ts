import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PlanService } from '../src/domain/planService.js';
import { buildApp } from '../src/server/app.js';
import { openDb } from '../src/store/db.js';
import { loadConfig } from '../src/config.js';
import { MockTandoor } from '../src/tandoor/mock.js';
import { TandoorSync } from '../src/tandoor/sync.js';

const example = () => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const auth = { authorization: 'Bearer geheim-geheim' };

let app: FastifyInstance;
let today = new Date('2027-01-06T10:00:00Z');
beforeEach(() => {
  today = new Date('2027-01-06T10:00:00Z');
  const service = new PlanService(openDb(':memory:'));
  app = buildApp({
    config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }),
    service,
    now: () => today,
  });
});

describe('API', () => {
  it('/health', async () => {
    const r = await app.inject('/health');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'ok' });
  });

  it('Import ohne Token wird abgelehnt', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/plans', payload: example() });
    expect(r.statusCode).toBe(401);
    const r2 = await app.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: { authorization: 'Bearer falsch' } });
    expect(r2.statusCode).toBe(401);
  });

  it('Import ohne konfiguriertes Token ist deaktiviert', async () => {
    const service = new PlanService(openDb(':memory:'));
    const a = buildApp({ config: loadConfig({}), service });
    const r = await a.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    expect(r.statusCode).toBe(503);
  });

  it('Import mit Token, zweiter Import unverändert', async () => {
    const r1 = await app.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toMatchObject({ status: 'created', version: 1 });
    const r2 = await app.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toMatchObject({ status: 'unchanged', version: 1 });
  });

  it('ungültiger Plan: 422 mit Feldpfad', async () => {
    const p = example();
    p.meals[0].recipe.diet = 'vegan';
    const r = await app.inject({ method: 'POST', url: '/api/plans', payload: p, headers: auth });
    expect(r.statusCode).toBe(422);
    expect(r.json().issues).toContainEqual({ path: '/meals/0/recipe/diet', message: expect.stringContaining('Ungültiger Wert') });
  });

  it('dryRun speichert nicht', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/plans?dryRun=1', payload: example(), headers: auth });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ dryRun: true, status: 'created' });
    expect((await app.inject('/api/plans/2027-01-04')).statusCode).toBe(404);
  });

  it('current liefert die Woche des heutigen Tages (Berlin)', async () => {
    await app.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    const r = await app.inject('/api/plans/current');
    expect(r.statusCode).toBe(200);
    expect(r.json().weekStart).toBe('2027-01-04');
    // Sonntag 23:30 Berlin = noch die alte Woche; Montag 00:30 Berlin = neue Woche
    today = new Date('2027-01-03T22:30:00Z'); // Sonntag 23:30 Berlin
    expect((await app.inject('/api/plans/current')).statusCode).toBe(404);
    today = new Date('2027-01-03T23:30:00Z'); // Montag 00:30 Berlin
    expect((await app.inject('/api/plans/current')).statusCode).toBe(200);
  });

  it('weekStart-Pfad prüft das Datum', async () => {
    expect((await app.inject('/api/plans/morgen')).statusCode).toBe(400);
    expect((await app.inject('/api/plans/2030-01-07')).statusCode).toBe(404);
  });
});

describe('Tandoor-Anbindung', () => {
  const setup = (tandoorDown = false) => {
    const db = openDb(':memory:');
    const service = new PlanService(db);
    const mock = new MockTandoor();
    mock.down = tandoorDown;
    const sync = new TandoorSync(db, service, mock, { write: true, mealPlan: true });
    const a = buildApp({
      config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }),
      service,
      tandoor: { sync, baseUrl: 'https://tandoor.test', write: true },
      now: () => new Date('2027-01-06T10:00:00Z'),
    });
    return { a, mock, sync };
  };
  const settle = () => new Promise((r) => setTimeout(r, 50));

  it('ist aus, solange nicht konfiguriert', async () => {
    expect((await app.inject('/api/tandoor/status')).json()).toEqual({ enabled: false, baseUrl: null, write: false });
    expect((await app.inject({ method: 'POST', url: '/api/tandoor/sync', headers: auth })).statusCode).toBe(404);
  });

  it('Import überträgt im Hintergrund, Plan enthält Verknüpfung und Status', async () => {
    const { a, mock } = setup();
    await a.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    await settle();
    expect(mock.recipes.size).toBe(7);
    const plan = (await a.inject('/api/plans/2027-01-04')).json();
    expect(plan.tandoor).toEqual({ enabled: true, baseUrl: 'https://tandoor.test', write: true });
    expect(plan.state['2027-01-04|lunch']).toMatchObject({ tandoorRecipeId: 100, sync: 'synced' });
    expect((await a.inject('/api/tandoor/status')).json()).toMatchObject({ synced: 7, failed: 0 });
  });

  it('Tandoor nicht erreichbar: Import gelingt trotzdem, Status zeigt offene Gerichte, späterer Lauf holt nach', async () => {
    const { a, mock } = setup(true);
    const r = await a.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: auth });
    expect(r.statusCode).toBe(201);
    await settle();
    expect((await a.inject('/api/tandoor/status')).json()).toMatchObject({ failed: 7, lastError: 'Tandoor nicht erreichbar' });
    expect((await a.inject('/api/plans/2027-01-04')).json().plan.meals).toHaveLength(7);
    mock.down = false;
    const s = await a.inject({ method: 'POST', url: '/api/tandoor/sync', headers: auth });
    expect(s.json()).toMatchObject({ synced: 7, failed: 0 });
    expect((await a.inject({ method: 'POST', url: '/api/tandoor/sync' })).statusCode).toBe(401);
  });

  it('Gericht nur mit tandoorRecipeId: Rezeptkopie wird geladen und geliefert', async () => {
    const { a, mock } = setup();
    const full = example().meals[0].recipe;
    mock.recipes.set(55, { recipe: { ...full, tandoorRecipeId: 55 } });
    const p = example();
    p.meals[0].recipe = { tandoorRecipeId: 55 };
    await a.inject({ method: 'POST', url: '/api/plans', payload: p, headers: auth });
    await settle();
    const plan = (await a.inject('/api/plans/2027-01-04')).json();
    expect(plan.refRecipes[55].name).toBe('Dinkelnudeln mit Lachs und Spinat');
  });
});

describe('API: Bewertung und Übersicht', () => {
  it('PUT state, Validierung, move, known-recipes, overview', async () => {
    await app.inject({ method: 'POST', url: '/api/plans', headers: auth, payload: example() });
    const d = '2027-01-06';
    const put = await app.inject({ method: 'PUT', url: `/api/plans/2027-01-04/meals/${d}/state`, payload: { rating: 'again', note: 'top' } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ rating: 'again', note: 'top', status: 'cooked' });
    const bad = await app.inject({ method: 'PUT', url: `/api/plans/2027-01-04/meals/${d}/state`, payload: { rating: 'super' } });
    expect(bad.statusCode).toBe(400);
    const none = await app.inject({ method: 'PUT', url: '/api/plans/2027-01-04/meals/2027-03-01/state', payload: { rating: 'ok' } });
    expect(none.statusCode).toBe(404);
    const taken = await app.inject({ method: 'POST', url: `/api/plans/2027-01-04/meals/${d}/move`, payload: { toDate: '2027-01-12' } });
    expect(taken.statusCode).toBe(409);
    const known = await app.inject('/api/known-recipes?minRating=again');
    expect(known.json().recipes).toHaveLength(1);
    expect((await app.inject('/api/overview')).json()).toMatchObject({ cookedMeals: 1 });
  });
});

describe('API: Diashow', () => {
  it('Einstellungen lesen/ändern, ohne Immich nicht verfügbar', async () => {
    const g = await app.inject('/api/slideshow');
    expect(g.json()).toMatchObject({ available: false, settings: { idleSeconds: 120 } });
    const p = await app.inject({ method: 'PUT', url: '/api/slideshow', payload: { idleSeconds: 300, days: [1, 2] } });
    expect(p.json().settings).toMatchObject({ idleSeconds: 300, days: [1, 2] });
    expect((await app.inject('/api/slideshow/images')).statusCode).toBe(404);
  });

  it('Alben auflisten; ein gewähltes Album ersetzt die Favoriten', async () => {
    const album = '33333333-3333-3333-3333-333333333333';
    const immich = {
      albums: async () => [{ id: album, name: 'Familie', count: 1 }],
      favoriteIds: async () => ['favorit'],
      albumImageIds: async (id: string) => [`aus-${id}`],
    };
    const a = buildApp({ config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }), service: new PlanService(openDb(':memory:')), immich: immich as never });
    expect((await a.inject('/api/slideshow/albums')).json().albums).toEqual([{ id: album, name: 'Familie', count: 1 }]);
    await a.inject({ method: 'PUT', url: '/api/slideshow', payload: { albumId: album } });
    expect((await a.inject('/api/slideshow/images')).json().ids).toEqual([`aus-${album}`]);
    await a.inject({ method: 'PUT', url: '/api/slideshow', payload: { albumId: '' } });
    expect((await a.inject('/api/slideshow/images')).json().ids).toEqual(['favorit']);
  });

  it('Bilder und Vorschau über den Server, ID wird geprüft', async () => {
    const immich = {
      favoriteIds: async () => ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'],
      preview: async () => new Response('png', { headers: { 'content-type': 'image/png' } }),
    };
    const a = buildApp({ config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }), service: new PlanService(openDb(':memory:')), immich: immich as never });
    expect((await a.inject('/api/slideshow/images')).json().ids).toHaveLength(2);
    const img = await a.inject('/api/slideshow/asset/11111111-1111-1111-1111-111111111111');
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((await a.inject('/api/slideshow/asset/../../etc')).statusCode).not.toBe(200);
    expect((await a.inject('/api/slideshow/asset/abc')).statusCode).toBe(400);
  });
});

describe('API: Planer', () => {
  const llmAnswer = {
    meals: [
      { date: '2027-01-11', why: 'x', recipe: { key: 'a-gericht', name: 'A', diet: 'vegetarian', servings: 3, ingredients: [{ name: 'Möhren', amount: 1, unit: 'kg', step: 1 }], steps: ['Kochen.'] } },
    ],
  };
  const withPlanner = async () => {
    const { Planner } = await import('../src/planner/planner.js');
    const { SettingsStore } = await import('../src/domain/settings.js');
    const service = new PlanService(openDb(':memory:'));
    const settings = new SettingsStore();
    const llm = { model: 'fake', generateJson: async () => llmAnswer };
    return buildApp({ config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }), service, settings, planner: new Planner(llm, service, settings) });
  };
  const body = { weekStart: '2027-01-11', days: [{ date: '2027-01-11', adults: 2, children: 1 }], wishes: '' };

  it('ohne Key nicht verfügbar', async () => {
    expect((await app.inject('/api/planner')).json().available).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/planner/propose', payload: body })).statusCode).toBe(404);
  });

  it('Vorschlag, Annahme speichert (ohne Token, geprüft), Fehler sind verständlich', async () => {
    const a = await withPlanner();
    const prop = await a.inject({ method: 'POST', url: '/api/planner/propose', payload: body });
    expect(prop.statusCode).toBe(200);
    const { plan } = prop.json();
    expect(plan.meals).toHaveLength(1);
    expect((await a.inject({ method: 'POST', url: '/api/planner/propose', payload: { ...body, days: [] } })).statusCode).toBe(400);
    const bad = await a.inject({ method: 'POST', url: '/api/planner/accept', payload: { plan: { ...plan, meals: [] } } });
    expect(bad.statusCode).toBe(422);
    const acc = await a.inject({ method: 'POST', url: '/api/planner/accept', payload: { plan } });
    expect(acc.json()).toMatchObject({ status: 'created', weekStart: '2027-01-11' });
    expect((await a.inject('/api/plans/2027-01-11')).statusCode).toBe(200);
  });

  it('Kontingent: ungültige Anfragen zählen nicht, nach 20 Planungen 429', async () => {
    const a = await withPlanner();
    const propose = (payload: object) => a.inject({ method: 'POST', url: '/api/planner/propose', payload });
    for (let i = 0; i < 25; i++) expect((await propose({ ...body, days: [] })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/planner/swap', payload: { plan: {}, date: '2027-01-11', reason: '' } })).statusCode).toBe(400);
    for (let i = 0; i < 20; i++) expect((await propose(body)).statusCode).toBe(200);
    const r = await propose(body);
    expect(r.statusCode).toBe(429);
    expect(r.json().error).toBe('rate_limited');
  });

  it('Vorlieben: anlegen, auflisten, löschen', async () => {
    const a = await withPlanner();
    const p = (await a.inject({ method: 'POST', url: '/api/preferences', payload: { text: 'Kein Koriander' } })).json();
    expect(p.preferences).toHaveLength(1);
    expect((await a.inject({ method: 'POST', url: '/api/preferences', payload: { text: ' ' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'DELETE', url: `/api/preferences/${p.preference.id}` })).json().preferences).toEqual([]);
  });
});

describe('API: Kalender', () => {
  it('ohne Konfiguration aus; mit Dienst: Personen und Wochenansicht', async () => {
    expect((await app.inject('/api/calendar/2027-01-04')).json()).toMatchObject({ enabled: false, events: [] });
    expect((await app.inject({ method: 'PUT', url: '/api/calendar-people', payload: { people: [] } })).statusCode).toBe(404);
    const { CalendarService } = await import('../src/calendar/service.js');
    const { SettingsStore } = await import('../src/domain/settings.js');
    const ics = readFileSync(new URL('./fixtures/kalender.ics', import.meta.url), 'utf8');
    const settings = new SettingsStore();
    const calendar = new CalendarService(settings, { urls: ['https://x.example/a.ics'], fetch: (async () => new Response(ics)) as unknown as typeof fetch }, () => new Date('2027-01-04T08:00:00Z'));
    const a = buildApp({ config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }), service: new PlanService(openDb(':memory:')), settings, calendar });
    expect((await a.inject({ method: 'PUT', url: '/api/calendar-people', payload: { people: [{ name: 'Jonas' }, { name: '  ' }] } })).json().people).toHaveLength(1);
    expect((await a.inject({ method: 'POST', url: '/api/calendar/refresh', payload: {} })).json().ok).toBe(true);
    const w = (await a.inject('/api/calendar/2027-01-04')).json();
    expect(w.events.find((e: { title: string }) => e.title === 'Zahnarzt')).toMatchObject({ persons: ['Jonas'], start: '10:00' });
    expect((await a.inject('/api/calendar/2027-01-05')).statusCode).toBe(400);
  });
});

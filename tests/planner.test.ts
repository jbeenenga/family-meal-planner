import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import { SettingsStore } from '../src/domain/settings.js';
import { deriveShoppingList } from '../src/domain/shoppingList.js';
import type { RecipeFull, WeekPlan } from '../src/domain/types.js';
import { GeminiClient } from '../src/llm/gemini.js';
import type { LlmPort } from '../src/llm/port.js';
import { Planner, PlannerError, type PlanRequest } from '../src/planner/planner.js';
import { openDb } from '../src/store/db.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const W = '2027-01-11';

const newRecipe = (key: string, name = key): RecipeFull => ({
  key,
  name,
  diet: 'vegetarian',
  servings: 3,
  totalMinutes: 20,
  ingredients: [
    { name: 'Möhren', amount: 300, unit: 'g', step: 1 },
    { name: 'Möhren', amount: 200, unit: 'g', step: 2 },
    { name: 'Olivenöl', amount: 1, unit: 'EL', step: 1 },
    { name: 'Milch', amount: 200, unit: 'ml', step: 2 },
  ],
  steps: ['Schnippeln.', 'Kochen.'],
});

class FakeLlm implements LlmPort {
  model = 'fake';
  prompts: string[] = [];
  constructor(private readonly answers: (unknown | Error)[]) {}
  async generateJson(req: { system: string; prompt: string }) {
    this.prompts.push(req.prompt);
    const a = this.answers.shift();
    if (a instanceof Error) throw a;
    return a;
  }
}

let svc: PlanService;
let settings: SettingsStore;
beforeEach(() => {
  const db = openDb(':memory:');
  svc = new PlanService(db);
  settings = new SettingsStore(db);
});

const req = (days: string[] = ['2027-01-11', '2027-01-12']): PlanRequest => ({
  weekStart: W,
  days: days.map((date) => ({ date, adults: 2, children: 2 })),
  wishes: 'Dienstag etwas Schnelles',
});

describe('Einkaufsliste aus Zutaten', () => {
  it('addiert gleiche Zutaten, erkennt Vorrat und Abteilung', () => {
    const l = deriveShoppingList([newRecipe('a'), newRecipe('b')]);
    const m = l.find((i) => i.name === 'Möhren')!;
    expect(m).toMatchObject({ quantity: '1000 g', department: 'Obst und Gemüse', pantry: false });
    expect(l.find((i) => i.name === 'Olivenöl')!.pantry).toBe(true);
    expect(l.find((i) => i.name === 'Milch')!.department).toBe('Kühlregal');
  });
});

describe('Planer', () => {
  it('baut aus der Modellantwort einen gültigen Plan mit Einkaufsliste', async () => {
    const llm = new FakeLlm([{ meals: [{ date: '2027-01-11', why: 'schnell', recipe: newRecipe('moehren-eintopf', 'Möhreneintopf') }, { date: '2027-01-12', recipe: newRecipe('moehren-pfanne') }] }]);
    const p = await new Planner(llm, svc, settings).propose(req());
    expect(p.plan.meals).toHaveLength(2);
    expect(p.plan.meals[0]!.eaters).toEqual({ adults: 2, children: 2 });
    expect(p.plan.shoppingList!.length).toBeGreaterThan(0);
    expect(p.info[0]).toMatchObject({ reused: false, why: 'schnell' });
    expect(llm.prompts[0]).toContain('Dienstag etwas Schnelles');
  });

  it('übernimmt bekannte Rezepte über reuseKey und gibt Vorlieben, Bewertungen und Abneigungen an das Modell', async () => {
    svc.import(example());
    const m = svc.get('2027-01-04')!.plan.meals;
    svc.setState('2027-01-04', m[0]!.date, 'lunch', { rating: 'again' });
    svc.setState('2027-01-04', m[1]!.date, 'lunch', { rating: 'never', note: 'zu scharf' });
    settings.addPreference('Kinder mögen keine Pilze');
    const keep = (m[0]!.recipe as RecipeFull).key;
    const llm = new FakeLlm([{ meals: [{ date: '2027-01-11', reuseKey: keep, recipe: null }, { date: '2027-01-12', recipe: newRecipe('x') }] }]);
    const p = await new Planner(llm, svc, settings, () => new Date('2027-01-08T10:00:00Z')).propose(req());
    // dasselbe Rezept, auf die 3 Portionen des Tages umgerechnet
    expect(p.plan.meals[0]!.recipe).toMatchObject({ key: keep, servings: 3 });
    expect(p.info[0]).toMatchObject({ reused: true, rating: 'again', timesCooked: 1 });
    const prompt = llm.prompts[0]!;
    expect(prompt).toContain('Kinder mögen keine Pilze');
    expect(prompt).toContain(`key=${keep}`);
    expect(prompt).toContain((m[1]!.recipe as RecipeFull).name); // unter "Nicht noch einmal"
    expect(prompt).not.toContain(`key=${(m[1]!.recipe as RecipeFull).key}`);
  });

  it('korrigiert einmal nach ungültiger Antwort, gibt dabei die Fehler zurück', async () => {
    const broken = { meals: [{ date: '2027-01-11', reuseKey: 'gibt-es-nicht' }, { date: '2027-01-12', recipe: newRecipe('ok') }] };
    const good = { meals: [{ date: '2027-01-11', recipe: newRecipe('a') }, { date: '2027-01-12', recipe: newRecipe('b') }] };
    const llm = new FakeLlm([broken, good]);
    const p = await new Planner(llm, svc, settings).propose(req());
    expect(p.plan.meals).toHaveLength(2);
    expect(llm.prompts[1]).toContain('gibt-es-nicht');
  });

  it('gibt nach zwei Fehlversuchen auf (422) und meldet Modellfehler (502)', async () => {
    const bad = { meals: [] };
    await expect(new Planner(new FakeLlm([bad, bad]), svc, settings).propose(req())).rejects.toMatchObject({ kind: 'invalid' });
    await expect(new Planner(new FakeLlm([new Error('Gemini: Kontingent')]), svc, settings).propose(req())).rejects.toMatchObject({ kind: 'llm' });
  });

  it('lehnt Doppelte in der Woche und ungültige Eingaben ab', async () => {
    const dup = { meals: [{ date: '2027-01-11', recipe: newRecipe('gleich') }, { date: '2027-01-12', recipe: newRecipe('gleich') }] };
    await expect(new Planner(new FakeLlm([dup, dup]), svc, settings).propose(req())).rejects.toBeInstanceOf(PlannerError);
    const p = new Planner(new FakeLlm([]), svc, settings);
    await expect(p.propose({ ...req(), weekStart: '2027-01-12' })).rejects.toMatchObject({ kind: 'input' });
    await expect(p.propose({ ...req(), days: [] })).rejects.toMatchObject({ kind: 'input' });
    await expect(p.propose({ ...req(), days: [{ date: '2027-02-01', adults: 2, children: 0 }] })).rejects.toMatchObject({ kind: 'input' });
    await expect(p.propose({ ...req(), days: [{ date: '2027-01-11', adults: 0, children: 0 }] })).rejects.toMatchObject({ kind: 'input' });
  });

  it('hält die Kochzeit je Tag ein, auch beim Tauschen', async () => {
    const meal = (date: string, key: string, totalMinutes: number | null) => ({ date, recipe: { ...newRecipe(key), totalMinutes } });
    const limited: PlanRequest = { weekStart: W, days: [{ date: '2027-01-11', adults: 2, children: 2, maxMinutes: 30 }] };
    const llm = new FakeLlm([{ meals: [meal('2027-01-11', 'lang', 90)] }, { meals: [meal('2027-01-11', 'kurz', 30)] }]);
    const p = await new Planner(llm, svc, settings).propose(limited);
    expect(p.plan.meals[0]).toMatchObject({ maxMinutes: 30, recipe: { key: 'kurz' } });
    expect(llm.prompts[0]).toContain('höchstens 30 Minuten Gesamtzeit');
    expect(llm.prompts[1]).toContain('dauert 90 Minuten');

    const swapLlm = new FakeLlm([{ meals: [meal('2027-01-11', 'ohne', null)] }, { meals: [meal('2027-01-11', 'flott', 15)] }]);
    const sw = await new Planner(swapLlm, svc, settings).swap(p.plan, '2027-01-11', '');
    expect(sw.plan.meals[0]).toMatchObject({ maxMinutes: 30, recipe: { key: 'flott' } });
    expect(swapLlm.prompts[0]).toContain('höchstens 30 Minuten Gesamtzeit');
    expect(swapLlm.prompts[1]).toContain('totalMinutes');
  });

  it('prüft die Zeit auch bei bekannten Rezepten, ohne Zeitangabe bleiben sie erlaubt', async () => {
    const plan = example();
    const [slow, unknown] = plan.meals.map((m) => m.recipe as RecipeFull);
    slow!.totalMinutes = 90;
    delete unknown!.totalMinutes;
    svc.import(plan);
    const limited: PlanRequest = { weekStart: W, days: [{ date: '2027-01-11', adults: 2, children: 2, maxMinutes: 30 }] };
    const llm = new FakeLlm([{ meals: [{ date: '2027-01-11', reuseKey: slow!.key }] }, { meals: [{ date: '2027-01-11', reuseKey: unknown!.key }] }]);
    const p = await new Planner(llm, svc, settings).propose(limited);
    expect((p.plan.meals[0]!.recipe as RecipeFull).key).toBe(unknown!.key);
    expect(llm.prompts).toHaveLength(2);
  });

  it('lehnt ungültige Kochzeiten ab', async () => {
    const p = new Planner(new FakeLlm([]), svc, settings);
    for (const maxMinutes of ['30', 0, 4, 241, 1000, 30.5]) {
      const bad = { weekStart: W, days: [{ date: '2027-01-11', adults: 2, children: 2, maxMinutes: maxMinutes as number }] };
      await expect(p.propose(bad)).rejects.toMatchObject({ kind: 'input' });
    }
  });

  it('tauscht ein Gericht mit Begründung, merkt sich die Vorliebe, lässt den Rest unverändert', async () => {
    const first = new FakeLlm([{ meals: [{ date: '2027-01-11', recipe: newRecipe('a', 'Gericht A') }, { date: '2027-01-12', recipe: newRecipe('b', 'Gericht B') }] }]);
    const pl = new Planner(first, svc, settings);
    const { plan } = await pl.propose(req());
    const llm = new FakeLlm([{ meals: [{ date: '2027-01-11', recipe: newRecipe('c', 'Gericht C') }] }]);
    const sw = await new Planner(llm, svc, settings).swap(plan, '2027-01-11', 'zu langweilig, Kinder wollen Nudeln', true);
    expect(sw.plan.meals.map((m) => (m.recipe as RecipeFull).name)).toEqual(['Gericht C', 'Gericht B']);
    expect(llm.prompts[0]).toContain('zu langweilig');
    expect(llm.prompts[0]).toContain('Gericht A');
    expect(settings.preferences().map((p) => p.text)).toContain('zu langweilig, Kinder wollen Nudeln');
    // Tausch auf bereits vorhandenes Rezept der Woche wird abgelehnt
    const dupe = new FakeLlm([{ meals: [{ date: '2027-01-11', recipe: newRecipe('b') }] }, { meals: [{ date: '2027-01-11', recipe: newRecipe('d', 'D') }] }]);
    const again = await new Planner(dupe, svc, settings).swap(plan, '2027-01-11', '', false);
    expect((again.plan.meals[0]!.recipe as RecipeFull).key).toBe('d');
  });
});

describe('Vorlieben', () => {
  it('ohne Dubletten, leer wird abgelehnt, Löschen geht', () => {
    expect(settings.addPreference('  ')).toBeNull();
    const a = settings.addPreference('Kein Fisch freitags')!;
    expect(settings.addPreference('kein fisch freitags')!.id).toBe(a.id);
    settings.removePreference(a.id);
    expect(settings.preferences()).toEqual([]);
  });
});

describe('Gemini-Client', () => {
  const ok = (text: string) => async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  it('sendet Key im Header, JSON-Modus, liest Antwort auch mit Markdown-Zaun', async () => {
    let seen: { url: string; key: string | null; body: { generationConfig: { responseMimeType: string } } } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, key: (init.headers as Record<string, string>)['x-goog-api-key'] ?? null, body: JSON.parse(init.body as string) };
      return ok('```json\n{"a":1}\n```')();
    }) as unknown as typeof fetch;
    const c = new GeminiClient({ apiKey: 'K', model: 'gemini-x', baseUrl: 'http://g', fetch: f });
    expect(await c.generateJson({ system: 's', prompt: 'p' })).toEqual({ a: 1 });
    expect(seen!.url).toBe('http://g/v1beta/models/gemini-x:generateContent');
    expect(seen!.url).not.toContain('K');
    expect(seen!.key).toBe('K');
    expect(seen!.body.generationConfig.responseMimeType).toBe('application/json');
  });
  it('wiederholt bei 503 und gibt dann auf; 404 nennt das Modell', async () => {
    let calls = 0;
    const flaky = (async () => (++calls < 3 ? new Response('x', { status: 503 }) : ok('{"a":2}')())) as unknown as typeof fetch;
    expect(await new GeminiClient({ apiKey: 'k', model: 'm', fetch: flaky, retryDelaysMs: [1, 1] }).generateJson({ system: '', prompt: '' })).toEqual({ a: 2 });
    expect(calls).toBe(3);
    const down = new GeminiClient({ apiKey: 'k', model: 'm', retryDelaysMs: [1], fetch: (async () => new Response('x', { status: 503 })) as unknown as typeof fetch });
    await expect(down.generateJson({ system: '', prompt: '' })).rejects.toThrow(/überlastet/);
    const gone = new GeminiClient({ apiKey: 'k', model: 'm', fetch: (async () => new Response('x', { status: 404 })) as unknown as typeof fetch });
    await expect(gone.generateJson({ system: '', prompt: '' })).rejects.toThrow(/GEMINI_MODEL/);
  });

  it('verständliche Fehler ohne Key', async () => {
    const mk = (status: number) => new GeminiClient({ apiKey: 'GEHEIM', model: 'm', fetch: (async () => new Response('x', { status })) as unknown as typeof fetch });
    await expect(mk(429).generateJson({ system: '', prompt: '' })).rejects.toThrow(/Kontingent/);
    await expect(mk(403).generateJson({ system: '', prompt: '' })).rejects.toThrow(/HTTP 403/);
    await expect(mk(403).generateJson({ system: '', prompt: '' })).rejects.not.toThrow(/GEHEIM/);
    await expect(new GeminiClient({ apiKey: 'k', model: 'm', fetch: ok('kein json') as unknown as typeof fetch }).generateJson({ system: '', prompt: '' })).rejects.toThrow(/kein gültiges JSON/);
  });

  it('hält das Limit Anfragen pro Minute ein', async () => {
    let t = 0;
    const waits: number[] = [];
    const ok = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] }))) as unknown as typeof fetch;
    const c = new GeminiClient({ apiKey: 'k', model: 'm', fetch: ok, requestsPerMinute: 2, now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } });
    for (let i = 0; i < 3; i++) await c.generateJson({ system: '', prompt: '' });
    expect(waits.length).toBe(1);
    expect(waits[0]).toBeGreaterThanOrEqual(60_000);
  });
});

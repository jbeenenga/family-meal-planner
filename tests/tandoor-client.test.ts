import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TandoorClient, fromTandoorRecipe, toTandoorRecipe } from '../src/tandoor/client.js';
import type { RecipeFull } from '../src/domain/types.js';

const recipe: RecipeFull = {
  key: 'pizza',
  name: 'Pizza',
  diet: 'vegetarian',
  servings: 3.5,
  totalMinutes: 75,
  ingredients: [
    { name: 'Mehl', amount: 500, unit: 'g' },
    { name: 'Salz', amount: null, unit: null },
    { name: 'Chili', amount: 1, amountMax: 2, unit: 'EL' },
    { name: 'Möhren', group: 'Rohkost', amount: 300, unit: 'g' },
  ],
  steps: ['Teig kneten.', 'Backen.'],
  variant: 'Ohne Chili für Kinder.',
};

interface Hit {
  method: string;
  url: string;
  auth?: string;
  body?: unknown;
}

let server: Server;
let base: string;
let hits: Hit[];
let handler: (req: Hit) => { status?: number; json: unknown };

beforeEach(async () => {
  hits = [];
  handler = () => ({ json: {} });
  server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const hit: Hit = { method: req.method!, url: req.url!, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined };
    hits.push(hit);
    const out = handler(hit);
    res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out.json));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

const client = (allowWrite = true) => new TandoorClient({ baseUrl: base, token: 'tda_geheim', allowWrite });

describe('Tandoor-Client', () => {
  it('sendet den Token als Bearer und legt ein Rezept mit Schlagworten an', async () => {
    handler = () => ({ json: { id: 42 } });
    const r = await client().createRecipe(recipe);
    expect(r.id).toBe(42);
    expect(hits[0]).toMatchObject({ method: 'POST', url: '/api/recipe/', auth: 'Bearer tda_geheim' });
    const body = hits[0]!.body as ReturnType<typeof toTandoorRecipe>;
    expect(body.keywords).toEqual([{ name: 'Wochenplan' }, { name: 'wp:pizza' }]);
    expect(body.internal).toBe(true);
    expect(body.steps).toHaveLength(2);
  });

  it('bildet Zutaten ab: ohne Menge, Bereich und Gruppen', () => {
    const t = toTandoorRecipe({ ...recipe, steps: ['Mehl, Salz und Chili mischen.', 'Möhren raspeln.'] });
    const first = t.steps[0]!.ingredients;
    expect(first[1]).toMatchObject({ food: { name: 'Salz' }, no_amount: true, amount: 0 });
    expect(first[2]).toMatchObject({ amount: 1, note: 'bis 2', unit: { name: 'EL' } });
    // Gruppe steht beim Schritt, in dem sie gebraucht wird, mit Überschrift
    expect(t.steps[1]!.ingredients[0]).toMatchObject({ is_header: true, note: 'Rohkost' });
    expect(t.steps[1]!.ingredients[1]).toMatchObject({ food: { name: 'Möhren' } });
    expect(t.description).toBe('Varianten: Ohne Chili für Kinder.');
  });

  it('findet ein Rezept über den Namen und bevorzugt die Kennung im Schlagwort', async () => {
    handler = () => ({
      json: { results: [{ id: 1, name: 'pizza', keywords: [] }, { id: 2, name: 'Pizza', keywords: [{ name: 'wt:pizza' }] /* alte Schreibweise wird weiter erkannt */ }, { id: 3, name: 'Pizza Hawaii' }] },
    });
    expect(await client().findRecipe({ key: 'pizza', name: 'Pizza' })).toEqual({ id: 2 });
    expect(hits[0]!.url).toContain('/api/recipe/?query=Pizza');
  });

  it('liefert null, wenn nichts passt (auch bei Antwort als reines Array)', async () => {
    handler = () => ({ json: [{ id: 3, name: 'Pizza Hawaii' }] });
    expect(await client().findRecipe({ key: 'pizza', name: 'Pizza' })).toBeNull();
  });

  it('Essensplan: nutzt vorhandenen Eintrag, sonst legt er einen an', async () => {
    handler = (h) => {
      if (h.url.startsWith('/api/meal-type/') && h.method === 'GET') return { json: [{ id: 9, name: 'Mittagessen' }] };
      if (h.url.startsWith('/api/meal-plan/?') && h.method === 'GET') return { json: { results: [{ id: 77, recipe: { id: 42 } }] } };
      return { json: { id: 78 } };
    };
    const c = client();
    expect(await c.ensureMealPlanEntry({ recipeId: 42, recipeName: 'Pizza', date: '2027-01-10', servings: 4 })).toEqual({ id: 77, created: false });
    expect(hits.some((h) => h.method === 'POST')).toBe(false);
    handler = (h) => {
      if (h.url.startsWith('/api/meal-plan/?')) return { json: { results: [] } };
      if (h.method === 'POST') return { json: { id: 78 } };
      return { json: [{ id: 9, name: 'Mittagessen' }] };
    };
    expect(await c.ensureMealPlanEntry({ recipeId: 42, recipeName: 'Pizza', date: '2027-01-10', servings: 4 })).toEqual({ id: 78, created: true });
    expect(hits.at(-1)!.body).toMatchObject({ recipe: 42, meal_type: { id: 9, name: 'Mittagessen' }, from_date: '2027-01-10T12:00:00' });
  });

  it('gesperrter Schreibzugriff: nur lesen erlaubt', async () => {
    await expect(client(false).createRecipe(recipe)).rejects.toThrow('Schreibzugriff gesperrt');
    expect(hits).toHaveLength(0);
  });

  it('Fehlermeldungen enthalten keinen Token', async () => {
    handler = () => ({ status: 401, json: { detail: 'nope' } });
    const err = await client().getRecipe(1).catch((e: Error) => e);
    expect((err as Error).message).toBe('Tandoor GET /api/recipe/1/: HTTP 401');
    expect((err as Error).message).not.toContain('tda_geheim');
  });

  it('nicht erreichbar: klare Meldung ohne Adressdetails', async () => {
    const c = new TandoorClient({ baseUrl: 'http://127.0.0.1:1', token: 't', allowWrite: true, timeoutMs: 500 });
    await expect(c.getRecipe(1)).rejects.toThrow('Tandoor nicht erreichbar');
  });

  it('lädt ein Tandoor-Rezept in unser Format', () => {
    const r = fromTandoorRecipe({
      id: 5,
      name: 'Curry',
      servings: 2,
      working_time: 20,
      waiting_time: 10,
      keywords: [{ name: 'Fisch' }],
      steps: [{ instruction: 'Kochen', ingredients: [{ food: { name: 'Reis' }, unit: { name: 'g' }, amount: '150.000', no_amount: false }] }],
    });
    expect(r).toMatchObject({ key: 'tandoor-5', tandoorRecipeId: 5, diet: 'fish', totalMinutes: 30 });
    expect(r.ingredients[0]).toMatchObject({ name: 'Reis', amount: 150, unit: 'g' });
  });

  it('Round-Trip: eigenes Rezept nach Tandoor-Form und zurück', () => {
    const back = fromTandoorRecipe({ ...toTandoorRecipe(recipe), id: 9 } as never);
    expect(back.key).toBe('pizza');
    expect(back.ingredients.map((i) => i.name)).toEqual(['Mehl', 'Salz', 'Chili', 'Möhren']);
    expect(back.ingredients[3]!.group).toBe('Rohkost');
    expect(back.variant).toBe('Ohne Chili für Kinder.');
  });
});

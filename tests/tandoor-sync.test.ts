import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import type { RecipeFull, WeekPlan } from '../src/domain/types.js';
import { openDb, type Db } from '../src/store/db.js';
import { MockTandoor } from '../src/tandoor/mock.js';
import { TandoorSync } from '../src/tandoor/sync.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const W = '2027-01-04';

let db: Db;
let plans: PlanService;
let tandoor: MockTandoor;
const sync = (o = { write: true, mealPlan: true }) => new TandoorSync(db, plans, tandoor, o);

beforeEach(() => {
  db = openDb(':memory:');
  plans = new PlanService(db);
  tandoor = new MockTandoor();
  plans.import(example());
});

describe('Tandoor-Abgleich (Mock)', () => {
  it('legt Rezepte an, verknüpft sie und trägt den Essensplan ein', async () => {
    const r = await sync().syncWeek(W);
    expect(r.every((m) => m.state === 'synced')).toBe(true);
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(7);
    expect(plans.get(W)!.state['2027-01-04|lunch']?.tandoorRecipeId).toBe(100);
  });

  it('zweiter Lauf erzeugt keine Dubletten', async () => {
    await sync().syncWeek(W);
    tandoor.calls = [];
    await sync().syncWeek(W);
    expect(tandoor.calls).toEqual([]);
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(7);
  });

  it('erneuter Import derselben Woche erzeugt keine doppelten Einträge', async () => {
    await sync().syncWeek(W);
    plans.import(example());
    await sync().syncWeek(W);
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(7);
  });

  it('verknüpft ein vorhandenes Rezept statt ein neues anzulegen (auch von Hand angelegt)', async () => {
    const p = example();
    const first = p.meals[0]!.recipe as { key: string; name: string };
    tandoor.recipes.set(7, { recipe: { ...(p.meals[0]!.recipe as RecipeFull) }, key: undefined });
    await sync().syncWeek(W); // findet über den Namen
    expect(tandoor.calls.filter((c) => c === `create:${first.key}`)).toEqual([]);
    expect(plans.get(W)!.state['2027-01-04|lunch']?.tandoorRecipeId).toBe(7);
  });

  it('überschreibt ein von Hand geändertes Rezept nie', async () => {
    await sync().syncWeek(W);
    const edited = { ...tandoor.recipes.get(100)!.recipe, steps: ['Von Hand geändert'] };
    tandoor.recipes.set(100, { recipe: edited, key: tandoor.recipes.get(100)!.key });
    plans.import(example());
    await sync().syncWeek(W);
    expect(tandoor.recipes.get(100)!.recipe.steps).toEqual(['Von Hand geändert']);
  });

  it('Tandoor nicht erreichbar: Import gelingt, Status sichtbar, später wiederholbar', async () => {
    tandoor.down = true;
    const r = await sync().syncWeek(W);
    expect(r.every((m) => m.state === 'failed')).toBe(true);
    expect(plans.get(W)).not.toBeNull();
    expect(sync().status()).toMatchObject({ failed: 7, synced: 0, lastError: 'Tandoor nicht erreichbar' });
    tandoor.down = false;
    await sync().syncWeek(W);
    expect(sync().status()).toMatchObject({ failed: 0, synced: 7 });
  });

  it('Trockenlauf schreibt nichts nach Tandoor und meldet geplante Aktionen', async () => {
    const r = await sync({ write: false, mealPlan: true }).syncWeek(W);
    expect(r[0]).toMatchObject({ state: 'planned', actions: expect.arrayContaining(['Würde Rezept anlegen']) });
    expect(tandoor.recipes.size).toBe(0);
    expect(tandoor.mealPlan.size).toBe(0);
  });

  it('Essensplan lässt sich per Konfiguration abschalten', async () => {
    await sync({ write: true, mealPlan: false }).syncWeek(W);
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(0);
  });

  it('Gericht nur mit tandoorRecipeId: kein Anlegen, nur Essensplan', async () => {
    const p = example();
    p.meals[0]!.recipe = { tandoorRecipeId: 55 };
    plans.import(p);
    tandoor.recipes.set(55, { recipe: example().meals[0]!.recipe as RecipeFull });
    await sync().syncWeek(W);
    expect(tandoor.calls).not.toContain('create:dinkelnudeln-mit-lachs-und-spinat');
    expect(plans.get(W)!.state['2027-01-04|lunch']?.tandoorRecipeId).toBe(55);
  });

  it('geändertes Gericht wird neu abgeglichen', async () => {
    await sync().syncWeek(W);
    const p = example();
    (p.meals[1]!.recipe as { name: string; key: string }).key = 'neues-gericht';
    (p.meals[1]!.recipe as { name: string }).name = 'Neues Gericht';
    plans.import(p);
    await sync().syncWeek(W);
    expect(tandoor.recipes.size).toBe(8);
  });
});

describe('Neu aufbauen', () => {
  it('löscht nur selbst angelegte Rezepte samt Essensplan-Eintrag und überträgt neu', async () => {
    await sync().syncWeek(W);
    const before = [...tandoor.recipes.keys()];
    const r = await sync().rebuildWeek(W);
    expect(r.deleted).toHaveLength(7);
    expect(r.skipped).toEqual([]);
    expect(before.every((id) => !tandoor.recipes.has(id))).toBe(true);
    expect(tandoor.recipes.size).toBe(7); // neu angelegt
    expect(tandoor.mealPlan.size).toBe(7);
    expect(r.sync.every((m) => m.state === 'synced')).toBe(true);
  });

  it('fasst von Hand angelegte oder verknüpfte Rezepte nie an', async () => {
    const p = example();
    tandoor.recipes.set(7, { recipe: { ...(p.meals[0]!.recipe as RecipeFull) } }); // kein Schlüssel = nicht von der App
    await sync().syncWeek(W); // verknüpft über den Namen mit Rezept 7
    const r = await sync().rebuildWeek(W);
    expect(r.skipped).toEqual([expect.objectContaining({ recipeId: 7, date: '2027-01-04' })]);
    expect(tandoor.recipes.has(7)).toBe(true);
    expect(tandoor.calls).not.toContain('delete-recipe:7');
  });

  it('verweigert das Löschen im Trockenlauf', async () => {
    await sync().syncWeek(W);
    await expect(sync({ write: false, mealPlan: true }).rebuildWeek(W)).rejects.toThrow('TANDOOR_WRITE=false');
    expect(tandoor.recipes.size).toBe(7);
  });
});

describe('Bewertungen im Kochprotokoll', () => {
  const D = '2027-01-04';
  it('legt Eintrag an, aktualisiert bei Änderung, löscht bei entfernter Bewertung, keine Dubletten', async () => {
    await sync().syncWeek(W);
    plans.setState(W, D, 'lunch', { rating: 'again', note: 'lecker' });
    expect(await sync().syncFeedback(W)).toMatchObject({ created: 1, updated: 0, pending: 0 });
    const [log] = [...tandoor.cookLogs.values()];
    expect(log).toMatchObject({ rating: 5, comment: 'lecker' });
    expect(await sync().syncFeedback(W)).toMatchObject({ created: 0, updated: 0 });
    plans.setState(W, D, 'lunch', { rating: 'never' });
    expect(await sync().syncFeedback(W)).toMatchObject({ created: 0, updated: 1 });
    expect(tandoor.cookLogs.size).toBe(1);
    expect([...tandoor.cookLogs.values()][0]!.rating).toBe(1);
    plans.setState(W, D, 'lunch', { rating: null });
    expect(await sync().syncFeedback(W)).toMatchObject({ deleted: 1 });
    expect(tandoor.cookLogs.size).toBe(0);
  });

  it('Eintrag überlebt Verschieben und unveränderten Re-Import', async () => {
    await sync().syncWeek(W);
    plans.setState(W, D, 'lunch', { rating: 'ok' });
    await sync().syncFeedback(W);
    plans.import(example());
    expect(await sync().syncFeedback(W)).toMatchObject({ created: 0, updated: 0 });
  });

  it('ohne Schreibrecht: nichts in Tandoor, Bewertung bleibt offen; bei Ausfall später nachholen', async () => {
    await sync().syncWeek(W);
    plans.setState(W, D, 'lunch', { rating: 'again' });
    expect(await sync({ write: false, mealPlan: true }).syncFeedback(W)).toMatchObject({ created: 0, pending: 1 });
    expect(tandoor.cookLogs.size).toBe(0);
    tandoor.down = true;
    const r = await sync().syncFeedback(W);
    expect(r.errors).toHaveLength(1);
    tandoor.down = false;
    expect(sync().feedbackPending()).toBe(1);
    expect(await sync().syncFeedback(W)).toMatchObject({ created: 1 });
    expect(sync().feedbackPending()).toBe(0);
  });
});

describe('Essensplan nach dem Verschieben aufräumen', () => {
  // Der Samstag wird frei gemacht, damit es ein Verschiebeziel gibt
  const withFreeDay = () => {
    const p = example();
    p.meals = p.meals.filter((m) => m.date !== '2027-01-09');
    plans.import(p);
  };
  const dates = () => [...tandoor.mealPlan.keys()].map((k) => k.split('|')[1]).sort();

  it('entfernt den alten Eintrag und legt den neuen an, auch beim Zurückverschieben', async () => {
    withFreeDay();
    await sync().syncWeek(W);
    plans.moveMeal(W, '2027-01-04', 'lunch', '2027-01-09');
    await sync().syncWeek(W);
    expect(dates()).toEqual(['2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10']);
    plans.moveMeal(W, '2027-01-09', 'lunch', '2027-01-04');
    await sync().syncWeek(W);
    expect(dates()).toEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-10']);
  });

  it('lässt von Hand angelegte Einträge stehen', async () => {
    withFreeDay();
    await sync({ write: true, mealPlan: false }).syncWeek(W);
    const id = plans.get(W)!.state['2027-01-04|lunch']!.tandoorRecipeId!;
    tandoor.mealPlan.set(`${id}|2027-01-04`, 999); // schon vor der App in Tandoor
    const full = sync();
    db.prepare('DELETE FROM tandoor_sync').run();
    await full.syncWeek(W);
    plans.moveMeal(W, '2027-01-04', 'lunch', '2027-01-09');
    await full.syncWeek(W);
    expect(tandoor.mealPlan.get(`${id}|2027-01-04`)).toBe(999);
    expect(tandoor.calls).not.toContain('delete-mealplan:999');
  });

  it('versucht es erneut, wenn Tandoor beim Entfernen nicht erreichbar war', async () => {
    withFreeDay();
    const s = sync();
    await s.syncWeek(W);
    plans.moveMeal(W, '2027-01-04', 'lunch', '2027-01-09');
    tandoor.down = true;
    await s.syncWeek(W);
    expect(s.status().pending).toBeGreaterThan(0);
    tandoor.down = false;
    await s.syncWeek(W);
    expect(dates()).not.toContain('2027-01-04');
    expect(s.status()).toMatchObject({ pending: 0, failed: 0 });
  });

  it('löscht im Trockenlauf nichts', async () => {
    withFreeDay();
    await sync().syncWeek(W);
    plans.moveMeal(W, '2027-01-04', 'lunch', '2027-01-09');
    const r = await sync({ write: false, mealPlan: true }).syncWeek(W);
    expect(dates()).toContain('2027-01-04');
    expect(r.flatMap((m) => m.actions)).toContain('Würde alten Essensplan-Eintrag entfernen');
  });
});

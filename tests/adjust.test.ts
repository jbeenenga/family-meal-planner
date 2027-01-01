import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { adjustShoppingList } from '../src/domain/adjust.js';
import { PlanService } from '../src/domain/planService.js';
import { deriveShoppingList } from '../src/domain/shoppingList.js';
import { SettingsStore } from '../src/domain/settings.js';
import type { RecipeFull, WeekPlan } from '../src/domain/types.js';
import { Planner } from '../src/planner/planner.js';
import { openDb, type Db } from '../src/store/db.js';
import { MockTandoor } from '../src/tandoor/mock.js';
import { TandoorSync } from '../src/tandoor/sync.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const W = '2027-01-04';
const D = '2027-01-04';

const recipe = (key: string, ingredients: RecipeFull['ingredients']): RecipeFull => ({ key, name: key, diet: 'vegetarian', servings: 3, ingredients, steps: ['Kochen'] });
const plan = (): WeekPlan => {
  const a = recipe('a', [{ name: 'Möhren', amount: 300, unit: 'g' }, { name: 'Lauch', amount: 1 }]);
  const b = recipe('b', [{ name: 'Möhren', amount: 200, unit: 'g' }]);
  return {
    schemaVersion: 1,
    weekStart: W,
    meals: [
      { date: D, mealType: 'lunch', eaters: { adults: 2, children: 2 }, recipe: a },
      { date: '2027-01-05', mealType: 'lunch', eaters: { adults: 2, children: 2 }, recipe: b },
    ],
    shoppingList: [...deriveShoppingList([a, b]), { name: 'Klopapier', quantity: '1 Packung', pantry: false }],
  };
};

let db: Db;
let plans: PlanService;
const list = () => Object.fromEntries(plans.get(W)!.plan.shoppingList!.map((i) => [i.name, i.quantity ?? null]));

beforeEach(() => {
  db = openDb(':memory:');
  plans = new PlanService(db);
  plans.import(plan());
});

describe('Gericht löschen', () => {
  it('entfernt Gericht und nur dessen Einkaufsmengen, von Hand Ergänztes bleibt', () => {
    expect(plans.deleteMeal(W, D, 'lunch')).toEqual({ ok: true, version: 2 });
    expect(plans.get(W)!.plan.meals.map((m) => m.date)).toEqual(['2027-01-05']);
    expect(list()).toEqual({ Möhren: '200 g', Klopapier: '1 Packung' });
  });

  it('auch das letzte Gericht der Woche lässt sich streichen', () => {
    plans.deleteMeal(W, D, 'lunch');
    expect(plans.deleteMeal(W, '2027-01-05', 'lunch').ok).toBe(true);
    expect(plans.get(W)!.plan.meals).toEqual([]);
  });

  it('meldet ein fehlendes Gericht', () => {
    expect(plans.deleteMeal(W, '2027-01-10', 'lunch').ok).toBe(false);
  });
});

describe('Tag tauschen', () => {
  it('zieht die eigenen Tandoor-Einträge mit um, ohne Dubletten', async () => {
    db = openDb(':memory:');
    plans = new PlanService(db);
    plans.import(example());
    const tandoor = new MockTandoor();
    const sync = new TandoorSync(db, plans, tandoor, { write: true, mealPlan: true });
    await sync.syncWeek(W);
    plans.moveMeal(W, D, 'lunch', '2027-01-05');
    await sync.syncWeek(W);
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(7);
    expect(sync.status()).toMatchObject({ synced: 7, failed: 0 });
  });
});

describe('Personen ändern', () => {
  it('skaliert Zutaten und Einkaufsliste und behält die Bewertung', () => {
    plans.setState(W, D, 'lunch', { rating: 'again', note: 'lecker' });
    plans.setEaters(W, D, 'lunch', { adults: 4, children: 4 });
    const stored = plans.get(W)!;
    const meal = stored.plan.meals[0]!;
    expect(meal.eaters).toEqual({ adults: 4, children: 4 });
    expect((meal.recipe as RecipeFull).servings).toBe(6);
    expect((meal.recipe as RecipeFull).ingredients.map((i) => i.amount)).toEqual([600, 2]);
    expect(list()).toEqual({ Möhren: '800 g', Lauch: '2', Klopapier: '1 Packung' });
    expect(stored.state[`${D}|lunch`]).toMatchObject({ rating: 'again', note: 'lecker', status: 'cooked' });
  });

  it('rechnet von den Portionen des Rezepts aus, auch wenn vorher mehr Personen eingetragen waren', () => {
    const p = plan();
    p.meals[0]!.eaters = { adults: 6, children: 0 }; // Rezept gilt nur für 3 Portionen
    plans.import(p);
    plans.setEaters(W, D, 'lunch', { adults: 6, children: 0 });
    expect((plans.get(W)!.plan.meals[0]!.recipe as RecipeFull).ingredients.map((i) => i.amount)).toEqual([600, 2]);
    expect(list()).toMatchObject({ Möhren: '800 g', Lauch: '2' });
  });

  it('Freitext-Mengen bleiben unverändert', () => {
    const before = [recipe('a', [{ name: 'Petersilie', amount: 1, unit: 'Bund' }])];
    const after = [recipe('a', [{ name: 'Petersilie', amount: 2, unit: 'Bund' }])];
    const item = { name: 'Petersilie', quantity: 'etwas', pantry: false };
    expect(adjustShoppingList([item], before, after)).toEqual([item]);
  });

  it('legt den eigenen Tandoor-Eintrag mit neuen Portionen an, ohne Dubletten', async () => {
    db = openDb(':memory:');
    plans = new PlanService(db);
    plans.import(example());
    const tandoor = new MockTandoor();
    const sync = new TandoorSync(db, plans, tandoor, { write: true, mealPlan: true });
    await sync.syncWeek(W);
    tandoor.calls = [];
    plans.setEaters(W, D, 'lunch', { adults: 5, children: 0 });
    await sync.updateServings(W, D, 'lunch');
    expect(tandoor.recipes.size).toBe(7);
    expect(tandoor.mealPlan.size).toBe(7);
    expect(tandoor.calls.map((c) => c.split(':')[0])).toEqual(['delete-mealplan', 'mealplan']);
    expect(sync.status()).toMatchObject({ synced: 7, failed: 0 });
  });
});

describe('Einkaufsliste beim Planen und Tauschen', () => {
  const day = (date: string, adults: number) => ({ date, adults, children: 0 });
  const answer = (...meals: unknown[]) => ({ model: 'fake', generateJson: async () => ({ meals }) });
  const planner = (llm: ReturnType<typeof answer>) => new Planner(llm, plans, new SettingsStore());

  it('rechnet wiederverwendete Rezepte auf die Personen des Tages um', async () => {
    // Rezept "b" ist mit 3 Portionen und 200 g bekannt
    const p = await planner(answer({ date: '2027-01-11', reuseKey: 'b' })).propose({ weekStart: '2027-01-11', days: [day('2027-01-11', 6)] });
    expect((p.plan.meals[0]!.recipe as RecipeFull).ingredients[0]!.amount).toBe(400);
    expect(p.plan.shoppingList).toMatchObject([{ name: 'Möhren', quantity: '400 g' }]);
  });

  it('nimmt Tandoor-Verweise passend zu den Personen mit auf, auch beim Tauschen eines anderen Tages', async () => {
    db.prepare('INSERT INTO recipe_cache (tandoor_id, recipe_json, fetched_at) VALUES (?,?,?)').run(7, JSON.stringify(recipe('t', [{ name: 'Reis', amount: 150, unit: 'g' }])), '');
    const base = plan();
    base.meals[0] = { date: D, mealType: 'lunch', eaters: { adults: 6, children: 0 }, recipe: { tandoorRecipeId: 7 } };
    const fresh = recipe('neu', [{ name: 'Lauch', amount: 2 }]);
    const p = await planner(answer({ date: '2027-01-05', recipe: fresh })).swap(base, '2027-01-05', '');
    expect(Object.fromEntries(p.plan.shoppingList!.map((i) => [i.name, i.quantity]))).toMatchObject({ Reis: '300 g' });
  });

  it('Bewertung bleibt, wenn beim Tauschen nur die Mengen eines anderen Gerichts umgerechnet werden', async () => {
    const base = plan();
    base.meals[0]!.eaters = { adults: 6, children: 0 };
    plans.import(base);
    plans.setState(W, D, 'lunch', { rating: 'again' });
    const p = await planner(answer({ date: '2027-01-05', recipe: recipe('neu', [{ name: 'Lauch', amount: 2 }]) })).swap(base, '2027-01-05', '');
    plans.import(p.plan);
    expect(plans.get(W)!.state[`${D}|lunch`]!.rating).toBe('again');
    expect((plans.get(W)!.plan.meals[0]!.recipe as RecipeFull).ingredients[0]!.amount).toBe(600);
  });
});

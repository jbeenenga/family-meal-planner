import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import type { WeekPlan } from '../src/domain/types.js';
import { openDb, type Db } from '../src/store/db.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));

let db: Db;
let svc: PlanService;
beforeEach(() => {
  db = openDb(':memory:');
  svc = new PlanService(db);
});

const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('idempotenter Import', () => {
  it('legt die Woche an', () => {
    const r = svc.import(example());
    expect(r).toMatchObject({ status: 'created', version: 1, meals: 7 });
    expect(svc.get('2027-01-04')?.plan.meals).toHaveLength(7);
  });

  it('derselbe Plan erzeugt keine Dubletten', () => {
    svc.import(example());
    const r = svc.import(example());
    expect(r.status).toBe('unchanged');
    expect(count('plan_versions')).toBe(1);
    expect(count('meal_state')).toBe(7);
  });

  it('Feldreihenfolge ändert nichts', () => {
    svc.import(example());
    const p = example();
    const reordered = { meals: p.meals, weekStart: p.weekStart, schemaVersion: 1 as const, title: p.title, notes: p.notes, shoppingList: p.shoppingList };
    expect(svc.import(reordered).status).toBe('unchanged');
  });

  it('geänderter Plan ersetzt die Woche, alte Fassung bleibt als Version', () => {
    svc.import(example());
    const p = example();
    p.title = 'Neu';
    const r = svc.import(p);
    expect(r).toMatchObject({ status: 'replaced', version: 2 });
    expect(count('plan_versions')).toBe(2);
    expect(svc.get('2027-01-04')?.plan.title).toBe('Neu');
    expect(svc.get('2027-01-04')?.versions).toBe(2);
  });

  it('Bewertung unveränderter Gerichte bleibt bestehen, geänderte werden zurückgesetzt', () => {
    svc.import(example());
    db.prepare("UPDATE meal_state SET rating='gut', tandoor_recipe_id=7 WHERE date IN ('2027-01-04','2027-01-05')").run();
    const p = example();
    const second = p.meals[1]!;
    if ('steps' in second.recipe) second.recipe.steps.push('Neuer Schritt');
    svc.import(p);
    const st = svc.get('2027-01-04')!.state;
    expect(st['2027-01-04|lunch']).toMatchObject({ rating: 'gut', tandoorRecipeId: 7 });
    expect(st['2027-01-05|lunch']).toMatchObject({ rating: null });
  });

  it('Bewertung folgt dem Gericht, wenn es auf einen anderen Tag verschoben wird', () => {
    svc.import(example());
    db.prepare("UPDATE meal_state SET rating='gut' WHERE date='2027-01-04'").run();
    const p = example();
    const [a, b] = [p.meals[0]!, p.meals[1]!];
    [a.date, b.date] = [b.date, a.date];
    svc.import(p);
    expect(svc.get('2027-01-04')!.state['2027-01-05|lunch']?.rating).toBe('gut');
  });

  it('Trockenlauf schreibt nichts', () => {
    const r = svc.import(example(), { dryRun: true });
    expect(r.status).toBe('created');
    expect(count('plan_versions')).toBe(0);
  });

  it('liefert null für unbekannte Woche', () => {
    expect(svc.get('2030-01-07')).toBeNull();
  });
});

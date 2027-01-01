import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import type { WeekPlan } from '../src/domain/types.js';
import { openDb } from '../src/store/db.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
let svc: PlanService;
beforeEach(() => {
  svc = new PlanService(openDb(':memory:'));
  svc.import(example());
});

const first = () => svc.get('2027-01-04')!.plan.meals[0]!;

describe('Bewertung und Status', () => {
  it('Bewertung setzt auch "gekocht", Notiz wird gekürzt und gespeichert', () => {
    const m = first();
    const st = svc.setState('2027-01-04', m.date, 'lunch', { rating: 'again', note: '  Kinder lieben es ' });
    expect(st).toMatchObject({ rating: 'again', note: 'Kinder lieben es', status: 'cooked' });
  });

  it('unbekanntes Gericht liefert null', () => {
    expect(svc.setState('2027-01-04', '2027-02-01', 'lunch', { rating: 'ok' })).toBeNull();
  });

  it('Bewertung überlebt einen unveränderten Re-Import und ein Verschieben', () => {
    const m = first();
    svc.setState('2027-01-04', m.date, 'lunch', { rating: 'never' });
    svc.import(example());
    expect(svc.get('2027-01-04')!.state[`${m.date}|lunch`]!.rating).toBe('never');
    const free = '2027-01-10';
    expect(svc.moveMeal('2027-01-04', m.date, 'lunch', free).ok).toBe(true);
  });
});

describe('Verschieben', () => {
  it('auf freien Tag derselben Woche: neue Version, Zustand bleibt', () => {
    const plan = svc.get('2027-01-04')!.plan;
    const m = plan.meals[0]!;
    svc.setState('2027-01-04', m.date, 'lunch', { rating: 'ok' });
    // Gericht vom letzten Tag entfernen, damit ein Tag frei ist
    const smaller = { ...plan, meals: plan.meals.slice(0, -1) };
    svc.import(smaller);
    const freeDay = plan.meals.at(-1)!.date;
    const r = svc.moveMeal('2027-01-04', m.date, 'lunch', freeDay);
    expect(r).toMatchObject({ ok: true });
    const after = svc.get('2027-01-04')!;
    expect(after.state[`${freeDay}|lunch`]!.rating).toBe('ok');
    expect(after.state[`${m.date}|lunch`]).toBeUndefined();
  });

  it('belegter Tag: beide Gerichte tauschen, Bewertungen wandern mit', () => {
    const [a, b] = svc.get('2027-01-04')!.plan.meals;
    svc.setState('2027-01-04', a!.date, 'lunch', { rating: 'again' });
    svc.setState('2027-01-04', b!.date, 'lunch', { rating: 'never' });
    expect(svc.moveMeal('2027-01-04', a!.date, 'lunch', b!.date).ok).toBe(true);
    const after = svc.get('2027-01-04')!;
    expect(after.plan.meals.find((m) => m.date === b!.date)!.recipe).toEqual(a!.recipe);
    expect(after.plan.meals.find((m) => m.date === a!.date)!.recipe).toEqual(b!.recipe);
    expect(after.state[`${b!.date}|lunch`]!.rating).toBe('again');
    expect(after.state[`${a!.date}|lunch`]!.rating).toBe('never');
  });

  it('derselbe Tag und andere Wochen werden abgelehnt', () => {
    const plan = svc.get('2027-01-04')!.plan;
    expect(svc.moveMeal('2027-01-04', plan.meals[0]!.date, 'lunch', plan.meals[0]!.date).ok).toBe(false);
    expect(svc.moveMeal('2027-01-04', plan.meals[0]!.date, 'lunch', '2027-01-12').ok).toBe(false);
  });
});

describe('bekannte Rezepte und Übersicht', () => {
  it('filtert nach Bewertung, zählt gekocht und ignoriert übersprungene', () => {
    const [a, b, c] = svc.get('2027-01-04')!.plan.meals;
    svc.setState('2027-01-04', a!.date, 'lunch', { rating: 'again' });
    svc.setState('2027-01-04', b!.date, 'lunch', { rating: 'never' });
    svc.setState('2027-01-04', c!.date, 'lunch', { status: 'skipped' });
    const good = svc.knownRecipes({ minRating: 'again' });
    expect(good).toHaveLength(1);
    expect(good[0]).toMatchObject({ timesCooked: 1, rating: 'again', lastCooked: a!.date });
    expect(good[0]!.recipe?.steps.length).toBeGreaterThan(0);
    const all = svc.knownRecipes();
    expect(all.some((r) => r.name === (c!.recipe as { name: string }).name)).toBe(false);
    const ov = svc.overview();
    expect(ov.popular).toHaveLength(1);
    expect(ov.avoid).toHaveLength(1);
    expect(ov.cookedMeals).toBe(2);
  });

  it('"nicht gekocht seit" blendet kürzlich Gekochtes aus', () => {
    const a = svc.get('2027-01-04')!.plan.meals[0]!;
    svc.setState('2027-01-04', a.date, 'lunch', { rating: 'again' });
    expect(svc.knownRecipes({ notCookedSince: '2027-01-01' })).toHaveLength(6);
    expect(svc.knownRecipes({ notCookedSince: '2027-02-01' })).toHaveLength(7);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validatePlan } from '../src/domain/validate.js';

const example = () => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));

function issuesOf(plan: unknown) {
  const r = validatePlan(plan);
  if (r.ok) throw new Error('Plan wurde unerwartet akzeptiert');
  return r.issues;
}

describe('Plan-Validierung', () => {
  it('akzeptiert den Beispielplan', () => {
    const r = validatePlan(example());
    expect(r.ok).toBe(true);
  });

  it('meldet fehlende Pflichtfelder mit Feldpfad', () => {
    const p = example();
    delete p.meals[2].recipe.servings;
    const issues = issuesOf(p);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.some((i) => i.path.startsWith('/meals/2/recipe'))).toBe(true);
  });

  it('meldet falschen Typ mit Pfad und deutschem Text', () => {
    const p = example();
    p.meals[0].recipe.ingredients[1].amount = 'viel';
    const issues = issuesOf(p);
    expect(issues).toContainEqual({
      path: '/meals/0/recipe/ingredients/1/amount',
      message: expect.stringContaining('Falscher Typ'),
    });
  });

  it('lehnt unbekannte Felder ab', () => {
    const p = example();
    p.foo = 1;
    expect(issuesOf(p)).toContainEqual({ path: '/foo', message: 'Unbekanntes Feld: foo' });
  });

  it('lehnt falsche schemaVersion ab', () => {
    const p = example();
    p.schemaVersion = 2;
    expect(issuesOf(p)[0]!.path).toBe('/schemaVersion');
  });

  it('verlangt einen Montag als Wochenstart', () => {
    const p = example();
    p.weekStart = '2027-01-05';
    expect(issuesOf(p)).toContainEqual({ path: '/weekStart', message: 'Die Woche muss an einem Montag beginnen' });
  });

  it('lehnt Gerichte außerhalb der Woche ab', () => {
    const p = example();
    p.meals[0].date = '2027-01-11';
    expect(issuesOf(p).some((i) => i.path === '/meals/0/date')).toBe(true);
  });

  it('lehnt doppelte Mahlzeiten am selben Tag ab', () => {
    const p = example();
    p.meals[1].date = p.meals[0].date;
    expect(issuesOf(p).some((i) => i.path === '/meals/1')).toBe(true);
  });

  it('lehnt unmögliche Kalenderdaten ab', () => {
    const p = example();
    p.meals[0].date = '2027-02-30';
    expect(issuesOf(p).some((i) => i.path === '/meals/0/date')).toBe(true);
  });

  it('erlaubt ein Gericht nur mit tandoorRecipeId', () => {
    const p = example();
    p.meals[0].recipe = { tandoorRecipeId: 42 };
    expect(validatePlan(p).ok).toBe(true);
  });

  it('lehnt ein halbes Rezept ab', () => {
    const p = example();
    p.meals[0].recipe = { name: 'Nur ein Name' };
    expect(issuesOf(p)).toContainEqual({ path: '/meals/0/recipe/tandoorRecipeId', message: 'Pflichtfeld fehlt: tandoorRecipeId' });
  });

  it('prüft amountMax gegen amount', () => {
    const p = example();
    p.meals[3].recipe.ingredients[9].amountMax = 0.5;
    expect(issuesOf(p).some((i) => i.path.endsWith('/amountMax'))).toBe(true);
  });

  it('lehnt Nicht-Objekte ab', () => {
    expect(validatePlan(null).ok).toBe(false);
    expect(validatePlan('x').ok).toBe(false);
  });
});

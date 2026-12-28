import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assignIngredientSteps } from '../src/domain/ingredientSteps.js';
import type { WeekPlan } from '../src/domain/types.js';
import { validatePlan } from '../src/domain/validate.js';

const example = (): WeekPlan => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const recipe = (i: number) => example().meals[i]!.recipe as { ingredients: { name: string; step?: number }[]; steps: string[] };

const where = (i: number) => {
  const r = recipe(i);
  const idx = assignIngredientSteps(r.ingredients as never, r.steps);
  return Object.fromEntries(r.ingredients.map((ing, k) => [ing.name, idx[k]! + 1]));
};

describe('Zutaten den Schritten zuordnen', () => {
  it('Lachs-Nudeln: jede Zutat beim passenden Schritt', () => {
    const w = where(0);
    expect(w['Dinkelnudeln']).toBe(1);
    expect(w['Lachsfilet ohne Haut']).toBe(2);
    expect(w['Blattspinat']).toBe(2);
    expect(w['Zwiebel']).toBe(3);
    expect(w['Knoblauchzehe']).toBe(3);
    expect(w['Sahne']).toBe(4);
    expect(w['Parmesan']).toBe(6);
    expect(w['Zitrone']).toBe(6);
  });

  it('Pizza: Rohkost-Zutaten landen im letzten Schritt, Teig im ersten', () => {
    const w = where(6);
    expect(w['Dinkelmehl Type 630']).toBe(1);
    expect(w['Trockenhefe']).toBe(1);
    expect(w['Möhren']).toBe(6);
    expect(w['Äpfel']).toBe(6);
    expect(w['Pizzatomaten']).toBe(3);
    // Belag steht nicht im Text (nur "Käse"): der Beispielplan gibt step 4 ausdrücklich an
    expect(w['Mozzarella']).toBe(4);
    expect(w['Paprika']).toBe(4);
    expect(w['Rapsöl']).toBe(6); // Öl der Rohkost, nicht beim Teig
  });

  it('Zusammensetzungen und Varianten: Grundwort und exakter Treffer gewinnen', () => {
    const w = where(5);
    expect(w['Gemüsebrühe']).toBe(3); // "Brühe", nicht "Gemüse" in Schritt 1
    expect(w['Dinkelbrötchen']).toBe(4);
    const q = where(2);
    expect(q['Paprika']).toBe(1);
    expect(q['Paprikapulver']).toBe(2); // nicht schon bei "Paprika" in Schritt 1
    expect(where(1)['Rapsöl']).toBe(3);
  });

  it('Nicht Erwähntes bleibt beim ersten Schritt, nichts geht verloren', () => {
    for (let m = 0; m < 7; m++) {
      const r = recipe(m);
      const idx = assignIngredientSteps(r.ingredients as never, r.steps);
      expect(idx).toHaveLength(r.ingredients.length);
      expect(idx.every((i) => i >= 0 && i < r.steps.length)).toBe(true);
    }
  });

  it('ausdrückliches step hat Vorrang und wird geprüft', () => {
    const r = recipe(0);
    expect(assignIngredientSteps([{ name: 'Sahne', step: 2 }], r.steps)).toEqual([1]);
    const p = example();
    (p.meals[0]!.recipe as unknown as { ingredients: { step?: number }[] }).ingredients[0]!.step = 99;
    const v = validatePlan(p);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.issues[0]!.path).toBe('/meals/0/recipe/ingredients/0/step');
  });
});

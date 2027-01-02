import { deriveShoppingList } from './shoppingList.js';
import { isRecipeRef, type Meal, type RecipeFull, type ShoppingItem } from './types.js';

export type Eaters = NonNullable<Meal['eaters']>;

/** Wie beim Planen: Kinder zählen halb, mindestens eine Portion. */
export const portions = (e: Eaters) => Math.max(1, e.adults + 0.5 * e.children);

/** Küchentaugliche Mengen: große ganzzahlig, kleine in Vierteln, nie auf 0. */
function roundAmount(n: number): number {
  if (n === 0) return 0;
  return n >= 20 ? Math.round(n) : Math.max(0.25, Math.round(n * 4) / 4);
}

export function scaleRecipe(r: RecipeFull, factor: number): RecipeFull {
  if (factor === 1) return r;
  return {
    ...r,
    servings: Math.min(100, Math.round(r.servings * factor * 100) / 100),
    ingredients: r.ingredients.map((i) => ({
      ...i,
      ...(i.amount != null ? { amount: roundAmount(i.amount * factor) } : {}),
      ...(i.amountMax != null ? { amountMax: roundAmount(i.amountMax * factor) } : {}),
    })),
  };
}

/** Mengen passend zu den Personen des Tages; ohne Angabe gilt das Rezept, wie es ist. */
export const forEaters = (r: RecipeFull, e: Meal['eaters']): RecipeFull => (e ? scaleRecipe(r, portions(e) / r.servings) : r);

/**
 * Die Rezepte, aus denen die Einkaufsliste entsteht. Volle Rezepte zählen mit ihren gespeicherten Mengen.
 * Tandoor-Verweise zählen mit ihrer Rezeptkopie, umgerechnet auf die Personen; ohne Kopie sind ihre Zutaten unbekannt.
 */
export function shoppingRecipes(meals: Meal[], cached: (tandoorId: number) => RecipeFull | null | undefined): RecipeFull[] {
  return meals.flatMap((m) => {
    if (!isRecipeRef(m.recipe)) return [m.recipe];
    const r = cached(m.recipe.tandoorRecipeId);
    return r ? [forEaters(r, m.eaters)] : [];
  });
}

/** Dasselbe Gericht, auch wenn sich nur Mengen und Portionen unterscheiden. */
export function sameDish(a: Meal['recipe'], b: Meal['recipe']): boolean {
  const shape = (r: Meal['recipe']) =>
    isRecipeRef(r)
      ? `${r.tandoorRecipeId}`
      : JSON.stringify([r.key, r.name, r.steps, r.ingredients.map((i) => [i.name, i.unit ?? null])]);
  return shape(a) === shape(b);
}

const QUANTITY = /^(\d+(?:,\d+)?)(?: (.+))?$/;
const parse = (q: string | null | undefined) => {
  const m = QUANTITY.exec(q ?? '');
  return m ? { n: Number(m[1]!.replace(',', '.')), unit: m[2] ?? '' } : null;
};
const key = (name: string) => name.trim().toLowerCase();

/**
 * Passt die gespeicherte Einkaufsliste an geänderte Rezepte an, ohne sie neu zu erzeugen: Von Hand ergänzte
 * Artikel, Abteilung und Vorrat bleiben. Zutaten, die kein Gericht mehr braucht, fallen weg; Mengen ändern sich
 * um die Differenz. Freitext-Mengen ("1 Bund, groß") bleiben, wie sie sind.
 */
export function adjustShoppingList(list: ShoppingItem[], before: RecipeFull[], after: RecipeFull[]): ShoppingItem[] {
  const group = (items: ShoppingItem[]) => {
    const m = new Map<string, ShoppingItem[]>();
    for (const i of items) m.set(key(i.name), [...(m.get(key(i.name)) ?? []), i]);
    return m;
  };
  const oldNeed = group(deriveShoppingList(before));
  const newNeed = group(deriveShoppingList(after));
  return list.flatMap((item) => {
    const was = oldNeed.get(key(item.name));
    if (!was) return [item];
    const is = newNeed.get(key(item.name));
    if (!is) return [];
    const have = parse(item.quantity);
    if (!have) return [item];
    const sameUnit = (i: ShoppingItem) => parse(i.quantity)?.unit === have.unit;
    const a = was.find(sameUnit);
    if (!a) return [item];
    const b = is.find(sameUnit);
    const n = Math.round((have.n - parse(a.quantity)!.n + (b ? parse(b.quantity)!.n : 0)) * 100) / 100;
    if (n <= 0) return [{ ...item, quantity: null }];
    return [{ ...item, quantity: `${String(n).replace('.', ',')}${have.unit ? ` ${have.unit}` : ''}` }];
  });
}

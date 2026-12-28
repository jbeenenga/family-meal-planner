import type { Ingredient } from './types.js';

// Wörter, die in Zutatennamen vorkommen, aber nichts über den Schritt verraten
const STOP = new Set(['ohne', 'haut', 'stein', 'type', 'frisch', 'frische', 'frischer', 'gemischtes', 'passierte', 'zarte', 'geriebener', 'lauwarmes', 'kleine', 'große', 'großer', 'tiefgekühlt']);

const words = (s: string): string[] => s.toLowerCase().split(/[^a-zäöüß]+/).filter(Boolean);

/**
 * Wie gut passt ein Wort der Zutat zu einem Wort im Schritttext? 0 = gar nicht.
 *  100  exakt gleich
 *  10+  Grundwort der Zusammensetzung ("Brühe" in "Gemüsebrühe", "Nudeln" in "Dinkelnudeln")
 *   n   sonst: Länge des gemeinsamen Anfangs/Teils ("Lachs" ~ "Lachsfilet", "Zitronensaft" ~ "Zitrone")
 */
function score(ing: string, step: string): number {
  if (ing === step) return 100;
  if (step === 'öl' && ing.endsWith('öl')) return 12; // "im Öl braten" meint Rapsöl, Olivenöl …
  if (ing.length < 4 || step.length < 4) return 0;
  if (ing.endsWith(step)) return 10 + step.length;
  if (ing.startsWith(step) || step.startsWith(ing)) return Math.min(ing.length, step.length);
  const stem = ing.length >= 6 ? ing.slice(0, ing.length - 1) : ing;
  if (step.includes(stem)) return stem.length;
  return 0;
}

function bestStep(tokens: string[], stepWords: string[][], from = 0): number {
  let best = -1;
  let bestScore = 0;
  for (let i = from; i < stepWords.length; i++) {
    let s = 0;
    for (const t of tokens) for (const w of stepWords[i]!) s = Math.max(s, score(t, w));
    if (s > bestScore) {
      best = i;
      bestScore = s;
    }
  }
  return best;
}

/**
 * Ordnet jede Zutat dem Schritt zu, in dem sie gebraucht wird (0-basiert).
 * Ein ausdrückliches `step` (1-basiert) hat Vorrang. Sonst gilt der Schritt mit dem besten Treffer im Text
 * (bei Gleichstand der erste). Zutaten einer Gruppe (z. B. "Rohkost") kommen nie vor dem ersten Schritt,
 * der Zutaten der Gruppe nennt. Nicht Auffindbares bleibt beim ersten Schritt.
 */
export function assignIngredientSteps(ingredients: Ingredient[], steps: string[]): number[] {
  const stepWords = steps.map(words);
  const tokens = ingredients.map((ing) => words(ing.name).filter((w) => !STOP.has(w)));

  // Frühester Schritt je Gruppe: bestimmt von den Zutaten, die ein Schritt beim Namen nennt (kein bloßes "Öl")
  const anchor = new Map<string, number>();
  ingredients.forEach((ing, i) => {
    if (!ing.group || ing.step != null) return;
    const specific = tokens[i]!.filter((t) => !t.endsWith('öl'));
    const s = bestStep(specific, stepWords);
    if (s >= 0) anchor.set(ing.group, Math.min(anchor.get(ing.group) ?? s, s));
  });

  return ingredients.map((ing, i) => {
    if (ing.step != null) return Math.min(Math.max(ing.step - 1, 0), steps.length - 1);
    const from = ing.group ? (anchor.get(ing.group) ?? 0) : 0;
    const s = bestStep(tokens[i]!, stepWords, from);
    if (s >= 0) return s;
    return ing.group && anchor.has(ing.group) ? from : 0;
  });
}

import type { Ingredient, RecipeFull } from '../domain/types.js';
import { assignIngredientSteps } from '../domain/ingredientSteps.js';
import type { TandoorPort } from './port.js';

/*
 * Echte Tandoor-Anbindung (Tandoor 2.7.12).
 * Grundlage: Quellcode des Tags 2.7.12 (cookbook/urls.py, serializer.py, views/api.py).
 * Noch NICHT gegen die laufende Instanz geprüft: Header-Präfix "Bearer", Datumsformat des Essensplans,
 * Antwortform der Listen (Array oder {results}). Der erste echte Lauf bleibt ein Trockenlauf.
 */

export interface TandoorClientOptions {
  baseUrl: string;
  token: string;
  mealTypeName?: string;
  /** Schreibende Aufrufe nur erlauben, wenn true. Schutz gegen versehentliche Schreibzugriffe. */
  allowWrite: boolean;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export const WEEKPLAN_KEYWORD = 'Wochenplan';
export const KEY_PREFIX = 'wp:';
/** Frühere Schreibweise (vor der Umbenennung); wird beim Wiederfinden und Prüfen weiter erkannt. */
const LEGACY_PREFIX = 'wt:';
export const keyKeyword = (key: string) => `${KEY_PREFIX}${key}`;
const isKeyKeyword = (n: string) => n.startsWith(KEY_PREFIX) || n.startsWith(LEGACY_PREFIX);

interface TRecipeSummary {
  id: number;
  name: string;
  keywords?: { name: string }[];
}

type Page<T> = T[] | { results: T[] };
const items = <T>(p: Page<T>): T[] => (Array.isArray(p) ? p : (p.results ?? []));

export class TandoorClient implements TandoorPort {
  private mealType: { id: number; name: string } | null = null;
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly o: TandoorClientOptions) {
    this.base = o.baseUrl.replace(/\/+$/, '');
    this.doFetch = o.fetch ?? fetch;
  }

  private async req<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    if (method !== 'GET' && !this.o.allowWrite) throw new Error(`Schreibzugriff gesperrt (${method} ${path})`);
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.o.token}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 15_000),
      });
    } catch {
      throw new Error('Tandoor nicht erreichbar');
    }
    if (!res.ok) {
      // Nur Status und Pfad, nie Header oder Token. Bei Validierungsfehlern ein kurzer Hinweis aus dem Body.
      let hint = '';
      if (res.status === 400) hint = ` – ${(await res.text().catch(() => '')).slice(0, 160)}`;
      throw new Error(`Tandoor ${method} ${path.split('?')[0]}: HTTP ${res.status}${hint}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async findRecipe(q: { key: string; name: string }): Promise<{ id: number } | null> {
    const list = items(await this.req<Page<TRecipeSummary>>('GET', `/api/recipe/?query=${encodeURIComponent(q.name)}&page_size=50`));
    const sameName = list.filter((r) => r.name.trim().toLowerCase() === q.name.trim().toLowerCase());
    const markers = [keyKeyword(q.key), `${LEGACY_PREFIX}${q.key}`];
    const byMarker = sameName.find((r) => r.keywords?.some((k) => markers.includes(k.name)));
    const hit = byMarker ?? sameName[0];
    return hit ? { id: hit.id } : null;
  }

  async createRecipe(r: RecipeFull): Promise<{ id: number }> {
    const created = await this.req<{ id: number }>('POST', '/api/recipe/', toTandoorRecipe(r));
    return { id: created.id };
  }

  async getRecipe(id: number): Promise<RecipeFull> {
    const t = await this.req<TandoorRecipe>('GET', `/api/recipe/${id}/`);
    return fromTandoorRecipe(t);
  }

  async ensureMealPlanEntry(e: { recipeId: number; recipeName: string; date: string; servings: number }): Promise<{ id: number; created: boolean }> {
    const mealType = await this.resolveMealType();
    const mealTypeId = mealType.id;
    const existing = items(
      await this.req<Page<{ id: number; recipe: { id: number } | number | null }>>(
        'GET',
        `/api/meal-plan/?from_date=${e.date}&to_date=${e.date}&meal_type=${mealTypeId}`,
      ),
    ).find((m) => (typeof m.recipe === 'number' ? m.recipe : m.recipe?.id) === e.recipeId);
    if (existing) return { id: existing.id, created: false };
    const created = await this.req<{ id: number }>('POST', '/api/meal-plan/', {
      recipe: e.recipeId,
      title: '',
      servings: e.servings,
      from_date: `${e.date}T12:00:00`,
      to_date: `${e.date}T12:00:00`,
      // Tandoor 2.7.12 verlangt im verschachtelten Mahlzeitentyp auch den Namen (am Live-System bestätigt)
      meal_type: { id: mealType.id, name: mealType.name },
    });
    return { id: created.id, created: true };
  }

  private async resolveMealType(): Promise<{ id: number; name: string }> {
    if (this.mealType) return this.mealType;
    const name = this.o.mealTypeName ?? 'Mittagessen';
    const found = items(await this.req<Page<{ id: number; name: string }>>('GET', '/api/meal-type/')).find(
      (m) => m.name.toLowerCase() === name.toLowerCase(),
    );
    if (found) return (this.mealType = { id: found.id, name: found.name });
    // Der Server legt Mahlzeitentypen idempotent per Name an (iexact), daher kein Duplikat-Risiko
    const created = await this.req<{ id: number }>('POST', '/api/meal-type/', { name });
    return (this.mealType = { id: created.id, name });
  }

  async isOwnRecipe(id: number): Promise<boolean> {
    const t = await this.req<TandoorRecipe>('GET', `/api/recipe/${id}/`);
    const names = (t.keywords ?? []).map((k) => k.name);
    return names.includes(WEEKPLAN_KEYWORD) && names.some(isKeyKeyword);
  }

  async deleteRecipe(id: number): Promise<void> {
    try {
      await this.req<void>('DELETE', `/api/recipe/${id}/`);
    } catch (e) {
      if (e instanceof Error && e.message.endsWith('HTTP 404')) return;
      throw e;
    }
  }

  async deleteMealPlanEntry(id: number): Promise<void> {
    try {
      await this.req<void>('DELETE', `/api/meal-plan/${id}/`);
    } catch (e) {
      if (e instanceof Error && e.message.endsWith('HTTP 404')) return;
      throw e;
    }
  }

  async upsertCookLog(e: { id: number | null; recipeId: number; servings: number; rating: number; comment: string }): Promise<{ id: number }> {
    const body = { recipe: e.recipeId, servings: e.servings, rating: e.rating, comment: e.comment };
    if (e.id != null) {
      try {
        return await this.req<{ id: number }>('PATCH', `/api/cook-log/${e.id}/`, body);
      } catch (err) {
        // Eintrag in Tandoor von Hand gelöscht: neu anlegen
        if (!(err instanceof Error && err.message.endsWith('HTTP 404'))) throw err;
      }
    }
    return this.req<{ id: number }>('POST', '/api/cook-log/', body);
  }

  async deleteCookLog(id: number): Promise<void> {
    try {
      await this.req<void>('DELETE', `/api/cook-log/${id}/`);
    } catch (e) {
      if (e instanceof Error && e.message.endsWith('HTTP 404')) return;
      throw e;
    }
  }

  async searchRecipes(query: string, limit: number): Promise<{ id: number; name: string; rating: number | null }[]> {
    const r = await this.req<{ results?: { id: number; name: string; rating?: number | null }[] }>(
      'GET',
      `/api/recipe/?query=${encodeURIComponent(query)}&page_size=${Math.min(Math.max(limit, 1), 25)}`,
    );
    return (r.results ?? []).map((x) => ({ id: x.id, name: x.name, rating: x.rating ?? null }));
  }

  recipeUrl(id: number): string {
    return `${this.base}/recipe/${id}/`;
  }
}

// ---------- Abbildung Plan <-> Tandoor ----------

interface TandoorIngredient {
  food: { name: string } | null;
  unit: { name: string } | null;
  amount: number | string;
  note?: string;
  order?: number;
  is_header?: boolean;
  no_amount?: boolean;
}

interface TandoorStep {
  name?: string;
  instruction: string;
  ingredients: TandoorIngredient[];
  order?: number;
  time?: number;
  show_ingredients_table?: boolean;
}

interface TandoorRecipe {
  id?: number;
  name: string;
  description?: string;
  servings?: number;
  working_time?: number;
  waiting_time?: number;
  keywords?: { name: string }[];
  steps: TandoorStep[];
  internal?: boolean;
}

export function toTandoorRecipe(r: RecipeFull): TandoorRecipe {
  // Jede Zutat landet bei dem Schritt, in dem sie gebraucht wird
  const stepOf = assignIngredientSteps(r.ingredients, r.steps);
  const steps: TandoorStep[] = r.steps.map((text, si) => {
    const ingredients: TandoorIngredient[] = [];
    let order = 0;
    let lastGroup: string | undefined;
    r.ingredients.forEach((ing, ii) => {
      if (stepOf[ii] !== si) return;
      // Gruppenüberschrift in jedem Schritt, in dem Zutaten der Gruppe vorkommen
      if (ing.group && ing.group !== lastGroup) {
        ingredients.push({ food: null, unit: null, amount: 0, note: ing.group, is_header: true, no_amount: true, order: order++ });
      }
      lastGroup = ing.group;
      const noAmount = ing.amount == null;
      ingredients.push({
        food: { name: ing.name },
        unit: ing.unit ? { name: ing.unit } : null,
        amount: noAmount ? 0 : (ing.amount as number),
        note: ing.amountMax != null ? `bis ${ing.amountMax}` : '',
        order: order++,
        is_header: false,
        no_amount: noAmount,
      });
    });
    return { name: '', instruction: text, order: si, time: 0, ingredients, show_ingredients_table: true };
  });
  return {
    name: r.name,
    description: r.variant ? `Varianten: ${r.variant}` : '',
    servings: Math.max(1, Math.round(r.servings)),
    working_time: r.totalMinutes ?? 0,
    waiting_time: 0,
    internal: true,
    keywords: [{ name: WEEKPLAN_KEYWORD }, { name: keyKeyword(r.key) }],
    steps,
  };
}

const num = (v: number | string | undefined | null): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/** Tandoor-Rezept in unser Format (für Gerichte, die nur eine tandoorRecipeId enthalten). */
export function fromTandoorRecipe(t: TandoorRecipe): RecipeFull {
  const ingredients: Ingredient[] = [];
  let group: string | undefined;
  for (const s of t.steps) {
    for (const i of s.ingredients) {
      if (i.is_header) {
        group = i.note || undefined;
        continue;
      }
      if (!i.food) continue;
      const amount = i.no_amount ? null : num(i.amount);
      ingredients.push({
        name: i.food.name,
        amount,
        unit: i.unit?.name ?? null,
        ...(group ? { group } : {}),
      });
    }
  }
  const kw = (t.keywords ?? []).map((k) => k.name.toLowerCase());
  const diet = kw.some((k) => k.includes('fisch')) ? 'fish' : kw.some((k) => k.includes('fleisch')) ? 'meat' : 'vegetarian';
  const key = (t.keywords ?? []).find((k) => isKeyKeyword(k.name))?.name.slice(3) ?? `tandoor-${t.id}`;
  const minutes = (t.working_time ?? 0) + (t.waiting_time ?? 0);
  return {
    key,
    tandoorRecipeId: t.id ?? null,
    name: t.name,
    diet,
    servings: t.servings && t.servings > 0 ? t.servings : 1,
    totalMinutes: minutes > 0 ? minutes : null,
    ingredients: ingredients.length ? ingredients : [{ name: '(Zutaten siehe Tandoor)' }],
    steps: t.steps.map((s) => s.instruction).filter(Boolean).length ? t.steps.map((s) => s.instruction).filter(Boolean) : ['(Zubereitung siehe Tandoor)'],
    variant: t.description?.startsWith('Varianten: ') ? t.description.slice('Varianten: '.length) : null,
  };
}

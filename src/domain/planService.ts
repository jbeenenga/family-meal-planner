import { createHash } from 'node:crypto';
import type { Db } from '../store/db.js';
import { adjustShoppingList, forEaters, sameDish, shoppingRecipes, type Eaters } from './adjust.js';
import { parseDate, weekStartOf } from './dates.js';
import { isRecipeRef, type Diet, type Meal, type RecipeFull, type WeekPlan } from './types.js';

export const RATINGS = ['again', 'ok', 'never'] as const;
export type Rating = (typeof RATINGS)[number];
export const STATUSES = ['cooked', 'skipped'] as const;
export type MealStatus = (typeof STATUSES)[number];

export interface StatePatch {
  rating?: Rating | null;
  note?: string | null;
  status?: MealStatus | null;
}

export interface KnownRecipe {
  /** Eigener Schlüssel (bei Tandoor-Referenzen ohne Kopie: "tandoor:<id>") */
  key: string;
  name: string;
  diet: Diet;
  tandoorRecipeId: number | null;
  rating: Rating | null;
  notes: string[];
  timesPlanned: number;
  timesCooked: number;
  lastPlanned: string;
  lastCooked: string | null;
  /** Neueste vollständige Rezeptkopie, falls vorhanden */
  recipe: RecipeFull | null;
}

export interface KnownFilter {
  minRating?: Rating;
  diet?: Diet;
  /** Nur Rezepte, die seit diesem Datum (YYYY-MM-DD) nicht gekocht wurden */
  notCookedSince?: string;
  limit?: number;
}

const RATING_SCORE: Record<Rating, number> = { never: 0, ok: 1, again: 2 };

export interface MealState {
  rating: string | null;
  note: string | null;
  status: string | null;
  tandoorRecipeId: number | null;
  /** Stand der Tandoor-Übertragung: synced, pending, failed, planned oder null */
  sync: string | null;
}

export interface StoredPlan {
  weekStart: string;
  version: number;
  importedAt: string;
  versions: number;
  plan: WeekPlan;
  /** Zustand je Gericht, Schlüssel "<datum>|<mealType>" */
  state: Record<string, MealState>;
  /** Aus Tandoor geladene Rezeptkopien für Gerichte, die nur eine tandoorRecipeId enthalten */
  refRecipes: Record<number, RecipeFull>;
}

export type ImportStatus = 'created' | 'replaced' | 'unchanged';

export interface ImportResult {
  status: ImportStatus;
  weekStart: string;
  version: number;
  meals: number;
}

/** Kanonische JSON-Darstellung (sortierte Schlüssel), damit die Feldreihenfolge keine Rolle spielt. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function recipeHash(meal: Meal): string {
  return sha(canonicalJson(meal.recipe));
}

export class PlanService {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  import(plan: WeekPlan, opts: { dryRun?: boolean } = {}): ImportResult {
    const hash = sha(canonicalJson(plan));
    const latest = this.db
      .prepare('SELECT version, content_hash, plan_json FROM plan_versions WHERE week_start = ? ORDER BY version DESC LIMIT 1')
      .get(plan.weekStart) as { version: number; content_hash: string; plan_json: string } | undefined;

    if (latest?.content_hash === hash) {
      return { status: 'unchanged', weekStart: plan.weekStart, version: latest.version, meals: plan.meals.length };
    }
    const version = (latest?.version ?? 0) + 1;
    const status: ImportStatus = latest ? 'replaced' : 'created';
    if (opts.dryRun) return { status, weekStart: plan.weekStart, version, meals: plan.meals.length };

    this.db.transaction(() => {
      this.db
        .prepare('INSERT INTO plan_versions (week_start, version, content_hash, plan_json, imported_at) VALUES (?,?,?,?,?)')
        .run(plan.weekStart, version, hash, JSON.stringify(plan), this.now().toISOString());
      this.reconcileState(plan, latest ? (JSON.parse(latest.plan_json) as WeekPlan).meals : []);
    })();
    return { status, weekStart: plan.weekStart, version, meals: plan.meals.length };
  }

  /** Behält Bewertung, Notiz, Status und Tandoor-Verknüpfung für unveränderte und nur in den Mengen geänderte Gerichte. */
  private reconcileState(plan: WeekPlan, before: Meal[]): void {
    type Row = {
      date: string;
      meal_type: string;
      recipe_hash: string;
      rating: string | null;
      note: string | null;
      status: string | null;
      tandoor_recipe_id: number | null;
      cooklog_id: number | null;
      cooklog_sig: string | null;
    };
    const old = this.db.prepare('SELECT * FROM meal_state WHERE week_start = ?').all(plan.weekStart) as Row[];
    this.db.prepare('DELETE FROM meal_state WHERE week_start = ?').run(plan.weekStart);
    const claimed = new Set<Row>();
    const insert = this.db.prepare(
      `INSERT INTO meal_state (week_start, date, meal_type, recipe_key, recipe_hash, rating, note, status, tandoor_recipe_id, cooklog_id, cooklog_sig)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const meal of plan.meals) {
      const h = recipeHash(meal);
      const sameSlot = old.find((o) => !claimed.has(o) && o.date === meal.date && o.meal_type === meal.mealType && o.recipe_hash === h);
      const was = before.find((m) => m.date === meal.date && m.mealType === meal.mealType);
      const rescaled =
        was && sameDish(was.recipe, meal.recipe) ? old.find((o) => !claimed.has(o) && o.date === meal.date && o.meal_type === meal.mealType) : undefined;
      const prev = sameSlot ?? old.find((o) => !claimed.has(o) && o.recipe_hash === h) ?? rescaled;
      if (prev) claimed.add(prev);
      const planTandoorId = isRecipeRef(meal.recipe) ? meal.recipe.tandoorRecipeId : (meal.recipe.tandoorRecipeId ?? null);
      insert.run(
        plan.weekStart,
        meal.date,
        meal.mealType,
        isRecipeRef(meal.recipe) ? null : meal.recipe.key,
        h,
        prev?.rating ?? null,
        prev?.note ?? null,
        prev?.status ?? null,
        prev?.tandoor_recipe_id ?? planTandoorId,
        prev?.cooklog_id ?? null,
        prev?.cooklog_sig ?? null,
      );
    }
  }

  get(weekStart: string): StoredPlan | null {
    const row = this.db
      .prepare('SELECT version, imported_at, plan_json FROM plan_versions WHERE week_start = ? ORDER BY version DESC LIMIT 1')
      .get(weekStart) as { version: number; imported_at: string; plan_json: string } | undefined;
    if (!row) return null;
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM plan_versions WHERE week_start = ?').get(weekStart) as { n: number }).n;
    const states = this.db
      .prepare(
        `SELECT m.*, s.state AS sync_state FROM meal_state m
         LEFT JOIN tandoor_sync s ON s.week_start=m.week_start AND s.date=m.date AND s.meal_type=m.meal_type AND s.recipe_hash=m.recipe_hash
         WHERE m.week_start = ?`,
      )
      .all(weekStart) as {
      sync_state: string | null;
      date: string;
      meal_type: string;
      rating: string | null;
      note: string | null;
      status: string | null;
      tandoor_recipe_id: number | null;
    }[];
    const state: Record<string, MealState> = {};
    for (const s of states) {
      state[`${s.date}|${s.meal_type}`] = {
        rating: s.rating,
        note: s.note,
        status: s.status,
        tandoorRecipeId: s.tandoor_recipe_id,
        sync: s.sync_state,
      };
    }
    const plan = JSON.parse(row.plan_json) as WeekPlan;
    const refRecipes: Record<number, RecipeFull> = {};
    for (const m of plan.meals) {
      if (!isRecipeRef(m.recipe)) continue;
      const c = this.cachedRecipe(m.recipe.tandoorRecipeId);
      if (c) refRecipes[m.recipe.tandoorRecipeId] = c;
    }
    return {
      weekStart,
      version: row.version,
      importedAt: row.imported_at,
      versions: count,
      plan,
      state,
      refRecipes,
    };
  }

  /** Die zuletzt aus Tandoor geladene Kopie eines Rezepts. */
  cachedRecipe(tandoorId: number): RecipeFull | null {
    const c = this.db.prepare('SELECT recipe_json FROM recipe_cache WHERE tandoor_id = ?').get(tandoorId) as { recipe_json: string } | undefined;
    return c ? (JSON.parse(c.recipe_json) as RecipeFull) : null;
  }

  /** Setzt Bewertung, Notiz oder Status eines Gerichts. null löscht den Wert. */
  setState(weekStart: string, date: string, mealType: string, patch: StatePatch): MealState | null {
    const row = this.db
      .prepare('SELECT rating, note, status FROM meal_state WHERE week_start=? AND date=? AND meal_type=?')
      .get(weekStart, date, mealType) as { rating: string | null; note: string | null; status: string | null } | undefined;
    if (!row) return null;
    const rating = 'rating' in patch ? (patch.rating ?? null) : row.rating;
    let note = 'note' in patch ? (patch.note ?? null) : row.note;
    if (note !== null) note = note.trim().slice(0, 500) || null;
    let status = 'status' in patch ? (patch.status ?? null) : row.status;
    // Eine Bewertung heißt: gekocht (außer ausdrücklich übersprungen)
    if (rating && !('status' in patch) && status !== 'skipped') status = 'cooked';
    this.db
      .prepare('UPDATE meal_state SET rating=?, note=?, status=? WHERE week_start=? AND date=? AND meal_type=?')
      .run(rating, note, status, weekStart, date, mealType);
    return this.get(weekStart)?.state[`${date}|${mealType}`] ?? null;
  }

  /** Verschiebt ein Gericht auf einen anderen Tag derselben Woche; ist der belegt, tauschen beide. Zustand bleibt beim Gericht. */
  moveMeal(weekStart: string, date: string, mealType: string, toDate: string): { ok: true; version: number } | { ok: false; message: string } {
    const stored = this.get(weekStart);
    if (!stored) return { ok: false, message: 'Für diese Woche gibt es keinen Plan.' };
    const target = parseDate(toDate);
    if (!target || weekStartOf(toDate) !== weekStart) return { ok: false, message: 'Der Zieltag muss in derselben Woche liegen.' };
    const plan: WeekPlan = JSON.parse(JSON.stringify(stored.plan));
    const meal = plan.meals.find((m) => m.date === date && m.mealType === mealType);
    if (!meal) return { ok: false, message: 'Gericht nicht gefunden.' };
    if (toDate === date) return { ok: false, message: 'Das Gericht steht schon an diesem Tag.' };
    const other = plan.meals.find((m) => m.date === toDate && m.mealType === mealType);
    if (other) other.date = date;
    meal.date = toDate;
    plan.meals.sort((a, b) => a.date.localeCompare(b.date));
    const imp = this.import(plan);
    return { ok: true, version: imp.version };
  }

  /** Streicht ein Gericht (neue Planversion); die Einkaufsliste verliert, was nur dafür gebraucht wurde. */
  deleteMeal(weekStart: string, date: string, mealType: string): { ok: true; version: number } | { ok: false; message: string } {
    const stored = this.get(weekStart);
    const index = stored?.plan.meals.findIndex((m) => m.date === date && m.mealType === mealType) ?? -1;
    if (!stored || index < 0) return { ok: false, message: 'Gericht nicht gefunden.' };
    const plan: WeekPlan = JSON.parse(JSON.stringify(stored.plan));
    const before = this.needed(plan.meals);
    plan.meals.splice(index, 1);
    if (plan.shoppingList) plan.shoppingList = adjustShoppingList(plan.shoppingList, before, this.needed(plan.meals));
    return { ok: true, version: this.import(plan).version };
  }

  /** Ändert, wer mitisst. Mengen im Rezept und auf der Einkaufsliste wachsen bzw. schrumpfen mit. */
  setEaters(weekStart: string, date: string, mealType: string, eaters: Eaters): { ok: true; version: number } | { ok: false; message: string } {
    const stored = this.get(weekStart);
    if (!stored) return { ok: false, message: 'Für diese Woche gibt es keinen Plan.' };
    const plan: WeekPlan = JSON.parse(JSON.stringify(stored.plan));
    const meal = plan.meals.find((m) => m.date === date && m.mealType === mealType);
    if (!meal) return { ok: false, message: 'Gericht nicht gefunden.' };
    const before = this.needed(plan.meals);
    // Verweise auf Tandoor-Rezepte haben keine eigenen Mengen, dort ändert sich nur die Personenzahl
    if (!isRecipeRef(meal.recipe)) {
      // Die Mengen gelten für die Portionen des Rezepts, nicht zwingend für die bisher eingetragenen Personen
      meal.recipe = forEaters(meal.recipe, eaters);
    }
    meal.eaters = { adults: eaters.adults, children: eaters.children };
    if (plan.shoppingList) plan.shoppingList = adjustShoppingList(plan.shoppingList, before, this.needed(plan.meals));
    return { ok: true, version: this.import(plan).version };
  }

  private needed(meals: Meal[]): RecipeFull[] {
    return shoppingRecipes(meals, (id) => this.cachedRecipe(id));
  }

  /** Alle bekannten Rezepte (jeweils neuester Planstand je Woche) mit Bewertung und Kochhäufigkeit. */
  knownRecipes(filter: KnownFilter = {}): KnownRecipe[] {
    const weeks = this.listWeeks();
    const map = new Map<string, KnownRecipe>();
    for (const w of weeks.slice().reverse()) {
      const stored = this.get(w);
      if (!stored) continue;
      for (const m of stored.plan.meals) {
        const st = stored.state[`${m.date}|${m.mealType}`];
        const ref = isRecipeRef(m.recipe);
        const full = ref ? (stored.refRecipes[(m.recipe as { tandoorRecipeId: number }).tandoorRecipeId] ?? null) : (m.recipe as RecipeFull);
        const tid = st?.tandoorRecipeId ?? (ref ? (m.recipe as { tandoorRecipeId: number }).tandoorRecipeId : (full?.tandoorRecipeId ?? null));
        const key = full?.key ?? `tandoor:${tid}`;
        const cur = map.get(key) ?? {
          key,
          name: full?.name ?? `Tandoor-Rezept ${tid}`,
          diet: full?.diet ?? 'vegetarian',
          tandoorRecipeId: tid,
          rating: null,
          notes: [],
          timesPlanned: 0,
          timesCooked: 0,
          lastPlanned: m.date,
          lastCooked: null,
          recipe: full,
        };
        if (st?.status === 'skipped') {
          map.set(key, cur);
          continue;
        }
        cur.timesPlanned++;
        if (m.date >= cur.lastPlanned) cur.lastPlanned = m.date;
        if (full) {
          cur.recipe = full;
          cur.name = full.name;
          cur.diet = full.diet;
        }
        if (tid) cur.tandoorRecipeId = tid;
        const cooked = st?.status === 'cooked' || !!st?.rating;
        if (cooked) {
          cur.timesCooked++;
          if (!cur.lastCooked || m.date >= cur.lastCooked) cur.lastCooked = m.date;
        }
        if (st?.rating && (cooked)) cur.rating = st.rating as Rating;
        if (st?.note) cur.notes.push(st.note);
        map.set(key, cur);
      }
    }
    let list = [...map.values()].filter((r) => r.timesPlanned > 0);
    if (filter.minRating) list = list.filter((r) => r.rating !== null && RATING_SCORE[r.rating] >= RATING_SCORE[filter.minRating!]);
    if (filter.diet) list = list.filter((r) => r.diet === filter.diet);
    if (filter.notCookedSince) list = list.filter((r) => !r.lastCooked || r.lastCooked < filter.notCookedSince!);
    list.sort((a, b) => (RATING_SCORE[b.rating ?? 'ok'] - RATING_SCORE[a.rating ?? 'ok']) || b.timesCooked - a.timesCooked || a.name.localeCompare(b.name, 'de'));
    return filter.limit ? list.slice(0, filter.limit) : list;
  }

  /** Auswertung für die Übersicht. */
  overview(): { recipes: number; cookedMeals: number; diet: Record<Diet, number>; popular: KnownRecipe[]; recent: KnownRecipe[]; avoid: KnownRecipe[] } {
    const all = this.knownRecipes();
    const diet: Record<Diet, number> = { vegetarian: 0, fish: 0, meat: 0 };
    for (const r of all) diet[r.diet] += r.timesCooked;
    const slim = (r: KnownRecipe): KnownRecipe => ({ ...r, recipe: null });
    return {
      recipes: all.length,
      cookedMeals: all.reduce((n, r) => n + r.timesCooked, 0),
      diet,
      popular: all.filter((r) => r.rating === 'again').slice(0, 10).map(slim),
      recent: all
        .filter((r) => r.lastCooked)
        .sort((a, b) => b.lastCooked!.localeCompare(a.lastCooked!))
        .slice(0, 10)
        .map(slim),
      avoid: all.filter((r) => r.rating === 'never').map(slim),
    };
  }

  listWeeks(): string[] {
    return (this.db.prepare('SELECT DISTINCT week_start FROM plan_versions ORDER BY week_start DESC').all() as { week_start: string }[]).map(
      (r) => r.week_start,
    );
  }
}

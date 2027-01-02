import type { Db } from '../store/db.js';
import { isRecipeRef } from '../domain/types.js';
import { recipeHash, type PlanService } from '../domain/planService.js';
import type { TandoorPort } from './port.js';

/** Bewertung der App → Sterne im Tandoor-Kochprotokoll */
export const STARS: Record<string, number> = { again: 5, ok: 3, never: 1 };

export type SyncState = 'synced' | 'pending' | 'failed' | 'planned';

export interface SyncOptions {
  /** false = nur lesen und melden, was passieren würde (Trockenlauf) */
  write: boolean;
  mealPlan: boolean;
}

export interface MealSyncResult {
  date: string;
  state: SyncState;
  tandoorRecipeId: number | null;
  actions: string[];
  error?: string;
}

/** Fehlertexte dürfen keine Geheimnisse enthalten: nur die Meldung, gekürzt, ohne Header/URL-Parameter. */
function safeMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  return m.replace(/(token|bearer|authorization)[^\s]*/gi, '[entfernt]').slice(0, 300);
}

export class TandoorSync {
  constructor(
    private readonly db: Db,
    private readonly plans: PlanService,
    private readonly tandoor: TandoorPort,
    private readonly opts: SyncOptions,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private queue: Promise<unknown> = Promise.resolve();

  /** Läufe nacheinander: schnelles mehrfaches Verschieben darf sich nicht überholen. */
  syncWeek(weekStart: string): Promise<MealSyncResult[]> {
    const run = this.queue.then(() => this.runSync(weekStart));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Geänderte Portionen: den eigenen Essensplan-Eintrag neu anlegen. Von Hand angelegte bleiben, wie sie sind. */
  updateServings(weekStart: string, date: string, mealType: string): Promise<MealSyncResult[]> {
    const run = this.queue.then(async () => {
      const slot = [weekStart, date, mealType] as const;
      const own = this.db
        .prepare('SELECT mealplan_id FROM tandoor_mealplan_own WHERE week_start=? AND date=? AND recipe_id=?')
        .get(weekStart, date, this.recipeIdOf(slot)) as { mealplan_id: number } | undefined;
      if (own && this.opts.write && this.opts.mealPlan) {
        try {
          await this.deleteEntry(own.mealplan_id);
          this.db.prepare('DELETE FROM tandoor_sync WHERE week_start=? AND date=? AND meal_type=?').run(...slot);
        } catch {
          // Tandoor nicht erreichbar: der alte Eintrag bleibt, der Abgleich darunter meldet den Fehler
        }
      }
      return this.runSync(weekStart);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async runSync(weekStart: string): Promise<MealSyncResult[]> {
    const stored = this.plans.get(weekStart);
    if (!stored) return [];
    const results: MealSyncResult[] = [];
    for (const meal of stored.plan.meals) {
      const slot = [weekStart, meal.date, meal.mealType] as const;
      const hash = recipeHash(meal);
      const prev = this.db.prepare('SELECT * FROM tandoor_sync WHERE week_start=? AND date=? AND meal_type=?').get(...slot) as
        | { recipe_hash: string; state: string; mealplan_id: number | null; attempts: number }
        | undefined;
      const unchanged = prev?.recipe_hash === hash;
      if (unchanged && prev.state === 'synced') {
        const id = this.recipeIdOf(slot);
        results.push({ date: meal.date, state: 'synced', tandoorRecipeId: id, actions: [] });
        continue;
      }
      const res: MealSyncResult = { date: meal.date, state: 'pending', tandoorRecipeId: this.recipeIdOf(slot), actions: [] };
      try {
        let id = res.tandoorRecipeId;
        if (isRecipeRef(meal.recipe)) {
          id = meal.recipe.tandoorRecipeId;
          // Rezeptkopie holen, damit die App auch ohne Tandoor lesbar bleibt (nur lesender Zugriff)
          const full = await this.tandoor.getRecipe(id);
          this.db
            .prepare('INSERT INTO recipe_cache (tandoor_id, recipe_json, fetched_at) VALUES (?,?,?) ON CONFLICT(tandoor_id) DO UPDATE SET recipe_json=excluded.recipe_json, fetched_at=excluded.fetched_at')
            .run(id, JSON.stringify(full), this.now().toISOString());
          res.actions.push('Rezeptkopie aus Tandoor geladen');
        } else if (id == null) {
          const found = await this.tandoor.findRecipe({ key: meal.recipe.key, name: meal.recipe.name });
          if (found) {
            id = found.id;
            res.actions.push(`Vorhandenes Rezept ${id} verknüpft`);
          } else if (this.opts.write) {
            id = (await this.tandoor.createRecipe(meal.recipe)).id;
            res.actions.push(`Rezept ${id} angelegt`);
          } else {
            res.actions.push('Würde Rezept anlegen');
          }
        }
        if (id != null) {
          this.db.prepare('UPDATE meal_state SET tandoor_recipe_id=? WHERE week_start=? AND date=? AND meal_type=?').run(id, ...slot);
          res.tandoorRecipeId = id;
        }
        let mealplanId: number | null = unchanged ? (prev?.mealplan_id ?? null) : null;
        if (this.opts.mealPlan && id != null && mealplanId == null) {
          if (this.opts.write) {
            const servings = isRecipeRef(meal.recipe) ? (meal.eaters ? meal.eaters.adults + meal.eaters.children : 1) : meal.recipe.servings;
            const entry = await this.tandoor.ensureMealPlanEntry({
              recipeId: id,
              recipeName: isRecipeRef(meal.recipe) ? `Rezept ${id}` : meal.recipe.name,
              date: meal.date,
              servings,
            });
            mealplanId = entry.id;
            if (entry.created) {
              this.db.prepare('INSERT OR REPLACE INTO tandoor_mealplan_own (mealplan_id, week_start, date, recipe_id) VALUES (?,?,?,?)').run(entry.id, weekStart, meal.date, id);
            }
            res.actions.push('Im Essensplan eingetragen');
          } else {
            res.actions.push('Würde in den Essensplan eintragen');
          }
        }
        const complete = id != null && (!this.opts.mealPlan || mealplanId != null);
        res.state = complete ? 'synced' : this.opts.write ? 'pending' : 'planned';
        this.save(slot, hash, res.state, id, mealplanId, 0, null);
      } catch (e) {
        res.state = 'failed';
        res.error = safeMessage(e);
        this.save(slot, hash, 'failed', res.tandoorRecipeId, unchanged ? (prev?.mealplan_id ?? null) : null, (unchanged ? (prev?.attempts ?? 0) : 0) + 1, res.error);
      }
      results.push(res);
    }
    await this.removeStaleEntries(weekStart, stored.plan.meals, results);
    return results;
  }

  /**
   * Entfernt eigene Essensplan-Einträge, zu denen der Plan kein Gericht mehr hat (verschoben, ersetzt, gestrichen).
   * Von Hand angelegte Einträge stehen nicht in tandoor_mealplan_own und bleiben unberührt.
   */
  private async removeStaleEntries(weekStart: string, meals: { date: string; mealType: string }[], results: MealSyncResult[]): Promise<void> {
    const wanted = new Set(meals.map((m) => `${m.date}|${this.recipeIdOf([weekStart, m.date, m.mealType])}`));
    const slots = new Set(meals.map((m) => `${m.date}|${m.mealType}`));
    // Abgleichstand freier Plätze verwerfen, sonst gälte ein zurückverschobenes Gericht noch als übertragen
    const rows = this.db.prepare('SELECT date, meal_type FROM tandoor_sync WHERE week_start=?').all(weekStart) as { date: string; meal_type: string }[];
    for (const r of rows) {
      if (!slots.has(`${r.date}|${r.meal_type}`)) this.db.prepare('DELETE FROM tandoor_sync WHERE week_start=? AND date=? AND meal_type=?').run(weekStart, r.date, r.meal_type);
    }

    const own = this.db.prepare('SELECT mealplan_id, date, recipe_id FROM tandoor_mealplan_own WHERE week_start=?').all(weekStart) as { mealplan_id: number; date: string; recipe_id: number }[];
    for (const e of own) {
      const stale = !wanted.has(`${e.date}|${e.recipe_id}`);
      this.db.prepare('UPDATE tandoor_mealplan_own SET stale=? WHERE mealplan_id=?').run(stale ? 1 : 0, e.mealplan_id);
      if (!stale) continue;
      const res: MealSyncResult = { date: e.date, state: 'synced', tandoorRecipeId: e.recipe_id, actions: [] };
      results.push(res);
      if (!this.opts.write) {
        res.state = 'planned';
        res.actions.push('Würde alten Essensplan-Eintrag entfernen');
        continue;
      }
      try {
        await this.tandoor.deleteMealPlanEntry(e.mealplan_id);
        this.db.prepare('DELETE FROM tandoor_mealplan_own WHERE mealplan_id=?').run(e.mealplan_id);
        res.actions.push('Alten Essensplan-Eintrag entfernt');
      } catch (err) {
        // bleibt als stale vorgemerkt und wird beim nächsten Abgleich erneut versucht
        res.state = 'failed';
        res.error = safeMessage(err);
      }
    }
  }

  /**
   * Überträgt Bewertungen (Sterne) und Notizen als Kochprotokoll nach Tandoor: ein Eintrag je Gericht,
   * bei Änderung aktualisiert, bei entfernter Bewertung gelöscht. Ohne Schreibrecht passiert nichts.
   */
  async syncFeedback(weekStart: string): Promise<{ created: number; updated: number; deleted: number; pending: number; errors: string[] }> {
    const out = { created: 0, updated: 0, deleted: 0, pending: 0, errors: [] as string[] };
    const stored = this.plans.get(weekStart);
    if (!stored) return out;
    type Row = { date: string; meal_type: string; rating: string | null; note: string | null; tandoor_recipe_id: number | null; cooklog_id: number | null; cooklog_sig: string | null };
    const rows = this.db.prepare('SELECT * FROM meal_state WHERE week_start = ?').all(weekStart) as Row[];
    for (const r of rows) {
      const want = r.rating ? `${r.rating}|${r.note ?? ''}` : null;
      if (want === r.cooklog_sig) continue;
      if (r.tandoor_recipe_id == null && want !== null) continue;
      if (!this.opts.write) {
        out.pending++;
        continue;
      }
      const where = [weekStart, r.date, r.meal_type] as const;
      try {
        if (want === null) {
          if (r.cooklog_id != null) await this.tandoor.deleteCookLog(r.cooklog_id);
          this.db.prepare('UPDATE meal_state SET cooklog_id=NULL, cooklog_sig=NULL WHERE week_start=? AND date=? AND meal_type=?').run(...where);
          out.deleted++;
          continue;
        }
        const meal = stored.plan.meals.find((m) => m.date === r.date && m.mealType === r.meal_type);
        const servings = meal ? (isRecipeRef(meal.recipe) ? (meal.eaters ? meal.eaters.adults + meal.eaters.children : 1) : meal.recipe.servings) : 1;
        const res = await this.tandoor.upsertCookLog({ id: r.cooklog_id, recipeId: r.tandoor_recipe_id!, servings, rating: STARS[r.rating!]!, comment: r.note ?? '' });
        this.db.prepare('UPDATE meal_state SET cooklog_id=?, cooklog_sig=? WHERE week_start=? AND date=? AND meal_type=?').run(res.id, want, ...where);
        if (r.cooklog_id == null) out.created++;
        else out.updated++;
      } catch (e) {
        out.errors.push(safeMessage(e));
        out.pending++;
      }
    }
    return out;
  }

  /** Anzahl noch nicht übertragener Bewertungen (alle Wochen). */
  feedbackPending(): number {
    const rows = this.db.prepare('SELECT rating, note, cooklog_sig, tandoor_recipe_id FROM meal_state').all() as {
      rating: string | null;
      note: string | null;
      cooklog_sig: string | null;
      tandoor_recipe_id: number | null;
    }[];
    return rows.filter((r) => (r.rating ? `${r.rating}|${r.note ?? ''}` : null) !== r.cooklog_sig && !(r.rating && r.tandoor_recipe_id == null)).length;
  }

  /**
   * Baut eine Woche in Tandoor neu auf: löscht Essensplan-Einträge und Rezepte, die die App selbst angelegt hat
   * (Schlagwort Wochenplan + Kennung), und überträgt danach neu. Fremde Rezepte werden nie gelöscht.
   */
  async rebuildWeek(weekStart: string): Promise<{ deleted: { recipeId: number; date: string }[]; skipped: { recipeId: number; date: string; reason: string }[]; sync: MealSyncResult[] }> {
    const stored = this.plans.get(weekStart);
    const deleted: { recipeId: number; date: string }[] = [];
    const skipped: { recipeId: number; date: string; reason: string }[] = [];
    if (!stored) return { deleted, skipped, sync: [] };
    if (!this.opts.write) throw new Error('Schreibzugriff ist aus (TANDOOR_WRITE=false), es wird nichts gelöscht');
    const doneRecipes = new Set<number>();
    for (const meal of stored.plan.meals) {
      const slot = [weekStart, meal.date, meal.mealType] as const;
      const id = this.recipeIdOf(slot);
      if (id == null) continue;
      const row = this.db.prepare('SELECT mealplan_id FROM tandoor_sync WHERE week_start=? AND date=? AND meal_type=?').get(...slot) as { mealplan_id: number | null } | undefined;
      if (!doneRecipes.has(id)) {
        if (!(await this.tandoor.isOwnRecipe(id))) {
          skipped.push({ recipeId: id, date: meal.date, reason: 'nicht von der App angelegt, bleibt unangetastet' });
          continue;
        }
        if (row?.mealplan_id != null) await this.deleteEntry(row.mealplan_id);
        await this.tandoor.deleteRecipe(id);
        doneRecipes.add(id);
        deleted.push({ recipeId: id, date: meal.date });
      } else if (row?.mealplan_id != null) {
        await this.deleteEntry(row.mealplan_id);
      }
      this.db.prepare('UPDATE meal_state SET tandoor_recipe_id=NULL WHERE week_start=? AND date=? AND meal_type=?').run(...slot);
      this.db.prepare('DELETE FROM tandoor_sync WHERE week_start=? AND date=? AND meal_type=?').run(...slot);
    }
    return { deleted, skipped, sync: await this.syncWeek(weekStart) };
  }

  private async deleteEntry(id: number): Promise<void> {
    await this.tandoor.deleteMealPlanEntry(id);
    this.db.prepare('DELETE FROM tandoor_mealplan_own WHERE mealplan_id=?').run(id);
  }

  private recipeIdOf(slot: readonly [string, string, string]): number | null {
    const r = this.db.prepare('SELECT tandoor_recipe_id AS id FROM meal_state WHERE week_start=? AND date=? AND meal_type=?').get(...slot) as
      | { id: number | null }
      | undefined;
    return r?.id ?? null;
  }

  private save(slot: readonly [string, string, string], hash: string, state: string, id: number | null, mp: number | null, attempts: number, err: string | null) {
    this.db
      .prepare(
        `INSERT INTO tandoor_sync (week_start,date,meal_type,recipe_hash,state,tandoor_recipe_id,mealplan_id,attempts,last_error,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(week_start,date,meal_type) DO UPDATE SET recipe_hash=excluded.recipe_hash,state=excluded.state,tandoor_recipe_id=excluded.tandoor_recipe_id,
           mealplan_id=excluded.mealplan_id,attempts=excluded.attempts,last_error=excluded.last_error,updated_at=excluded.updated_at`,
      )
      .run(slot[0], slot[1], slot[2], hash, state, id, mp, attempts, err, this.now().toISOString());
  }

  /** Offene Übertragungen aller Wochen (für die Statusanzeige und die Wiederholung). */
  status(): { pending: number; failed: number; planned: number; synced: number; lastError: string | null; feedbackPending: number } {
    const rows = this.db.prepare('SELECT state, COUNT(*) AS n FROM tandoor_sync GROUP BY state').all() as { state: string; n: number }[];
    const n = (s: string) => rows.find((r) => r.state === s)?.n ?? 0;
    const e = this.db.prepare("SELECT last_error FROM tandoor_sync WHERE state='failed' ORDER BY updated_at DESC LIMIT 1").get() as
      | { last_error: string }
      | undefined;
    // Noch nicht entfernte alte Einträge zählen als offen, damit die Wiederholung die Woche erneut abgleicht
    const stale = this.opts.write ? (this.db.prepare('SELECT COUNT(*) AS n FROM tandoor_mealplan_own WHERE stale=1').get() as { n: number }).n : 0;
    return { pending: n('pending') + stale, failed: n('failed'), planned: n('planned'), synced: n('synced'), lastError: e?.last_error ?? null, feedbackPending: this.feedbackPending() };
  }
}

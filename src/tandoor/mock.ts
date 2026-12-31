import type { RecipeFull } from '../domain/types.js';
import type { TandoorPort } from './port.js';

/** In-Memory-Tandoor für Tests und Trockenläufe. */
export class MockTandoor implements TandoorPort {
  recipes = new Map<number, { recipe: RecipeFull; key?: string }>();
  mealPlan = new Map<string, number>();
  nextId = 100;
  down = false;
  calls: string[] = [];

  private check() {
    if (this.down) throw new Error('Tandoor nicht erreichbar');
  }

  async findRecipe(q: { key: string; name: string }) {
    this.check();
    this.calls.push(`find:${q.key}`);
    for (const [id, r] of this.recipes) if (r.key === q.key) return { id };
    for (const [id, r] of this.recipes) if (r.recipe.name === q.name) return { id };
    return null;
  }

  async createRecipe(recipe: RecipeFull) {
    this.check();
    this.calls.push(`create:${recipe.key}`);
    const id = this.nextId++;
    this.recipes.set(id, { recipe, key: recipe.key });
    return { id };
  }

  async getRecipe(id: number) {
    this.check();
    const r = this.recipes.get(id);
    if (!r) throw new Error(`Rezept ${id} nicht gefunden`);
    return r.recipe;
  }

  async ensureMealPlanEntry(e: { recipeId: number; recipeName: string; date: string; servings: number }) {
    this.check();
    const k = `${e.recipeId}|${e.date}`;
    const existing = this.mealPlan.get(k);
    if (existing) return { id: existing, created: false };
    this.calls.push(`mealplan:${k}`);
    const id = this.nextId++;
    this.mealPlan.set(k, id);
    return { id, created: true };
  }

  cookLogs = new Map<number, { recipeId: number; rating: number; comment: string }>();

  async upsertCookLog(e: { id: number | null; recipeId: number; servings: number; rating: number; comment: string }) {
    this.check();
    const id = e.id != null && this.cookLogs.has(e.id) ? e.id : this.nextId++;
    this.calls.push(`${e.id != null && this.cookLogs.has(e.id) ? 'update' : 'create'}-cooklog:${e.recipeId}:${e.rating}`);
    this.cookLogs.set(id, { recipeId: e.recipeId, rating: e.rating, comment: e.comment });
    return { id };
  }

  async deleteCookLog(id: number) {
    this.check();
    this.calls.push(`delete-cooklog:${id}`);
    this.cookLogs.delete(id);
  }

  async searchRecipes(query: string, limit: number) {
    this.check();
    return [...this.recipes.entries()]
      .filter(([, r]) => r.recipe.name.toLowerCase().includes(query.toLowerCase()))
      .slice(0, limit)
      .map(([id, r]) => ({ id, name: r.recipe.name, rating: null }));
  }

  async isOwnRecipe(id: number) {
    this.check();
    return this.recipes.get(id)?.key !== undefined;
  }

  async deleteRecipe(id: number) {
    this.check();
    this.calls.push(`delete-recipe:${id}`);
    this.recipes.delete(id);
  }

  async deleteMealPlanEntry(id: number) {
    this.check();
    this.calls.push(`delete-mealplan:${id}`);
    for (const [k, v] of this.mealPlan) if (v === id) this.mealPlan.delete(k);
  }

  recipeUrl(id: number) {
    return `https://tandoor.test/recipe/${id}/`;
  }
}

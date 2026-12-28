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
    if (existing) return { id: existing };
    this.calls.push(`mealplan:${k}`);
    const id = this.nextId++;
    this.mealPlan.set(k, id);
    return { id };
  }

  recipeUrl(id: number) {
    return `https://tandoor.test/recipe/${id}/`;
  }
}

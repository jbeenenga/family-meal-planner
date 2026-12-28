import type { RecipeFull } from '../domain/types.js';

/** Was die App von Tandoor braucht. Die echte Anbindung und der Mock erfüllen dieselbe Schnittstelle. */
export interface TandoorPort {
  /** Sucht ein Rezept über die stabile Kennung, erst danach über den Namen. null = nicht vorhanden. */
  findRecipe(query: { key: string; name: string }): Promise<{ id: number } | null>;
  /** Legt ein Rezept neu an. Überschreibt nie ein vorhandenes. */
  createRecipe(recipe: RecipeFull): Promise<{ id: number }>;
  /** Lädt ein Rezept aus Tandoor (für Gerichte, die nur eine tandoorRecipeId enthalten). */
  getRecipe(id: number): Promise<RecipeFull>;
  /** Trägt das Gericht in den Essensplan ein. Gibt es den Eintrag schon, wird er zurückgegeben. */
  ensureMealPlanEntry(entry: { recipeId: number; recipeName: string; date: string; servings: number }): Promise<{ id: number }>;
  /** Adresse des Rezepts in der Tandoor-Weboberfläche. */
  recipeUrl(id: number): string;
}

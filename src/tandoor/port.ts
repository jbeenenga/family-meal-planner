import type { RecipeFull } from '../domain/types.js';

/** Was die App von Tandoor braucht. Die echte Anbindung und der Mock erfüllen dieselbe Schnittstelle. */
export interface TandoorPort {
  /** Sucht ein Rezept über die stabile Kennung, erst danach über den Namen. null = nicht vorhanden. */
  findRecipe(query: { key: string; name: string }): Promise<{ id: number } | null>;
  /** Legt ein Rezept neu an. Überschreibt nie ein vorhandenes. */
  createRecipe(recipe: RecipeFull): Promise<{ id: number }>;
  /** Lädt ein Rezept aus Tandoor (für Gerichte, die nur eine tandoorRecipeId enthalten). */
  getRecipe(id: number): Promise<RecipeFull>;
  /** Trägt das Gericht in den Essensplan ein. Gibt es den Eintrag schon, wird er zurückgegeben (created = false). */
  ensureMealPlanEntry(entry: { recipeId: number; recipeName: string; date: string; servings: number }): Promise<{ id: number; created: boolean }>;
  /** Hat die App dieses Rezept angelegt (Schlagwort Wochenplan + Kennung)? Nur solche darf sie wieder löschen. */
  isOwnRecipe(id: number): Promise<boolean>;
  /** Löscht ein Rezept. Bereits gelöschtes gilt als Erfolg. */
  deleteRecipe(id: number): Promise<void>;
  /** Löscht einen Essensplan-Eintrag. Bereits gelöschter gilt als Erfolg. */
  deleteMealPlanEntry(id: number): Promise<void>;
  /** Legt den Kochprotokoll-Eintrag (Bewertung 1–5 und Kommentar) an oder aktualisiert ihn, wenn id gesetzt ist. */
  upsertCookLog(entry: { id: number | null; recipeId: number; servings: number; rating: number; comment: string }): Promise<{ id: number }>;
  /** Löscht einen Kochprotokoll-Eintrag. Bereits gelöschter gilt als Erfolg. */
  deleteCookLog(id: number): Promise<void>;
  /** Sucht Rezepte nach Name (nur lesend). */
  searchRecipes(query: string, limit: number): Promise<{ id: number; name: string; rating: number | null }[]>;
  /** Adresse des Rezepts in der Tandoor-Weboberfläche. */
  recipeUrl(id: number): string;
}

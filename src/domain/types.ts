export type Diet = 'vegetarian' | 'fish' | 'meat';

export interface Ingredient {
  name: string;
  amount?: number | null;
  amountMax?: number;
  unit?: string | null;
  group?: string;
}

export interface RecipeFull {
  key: string;
  tandoorRecipeId?: number | null;
  name: string;
  diet: Diet;
  servings: number;
  totalMinutes?: number | null;
  ingredients: Ingredient[];
  steps: string[];
  variant?: string | null;
}

export interface RecipeRef {
  tandoorRecipeId: number;
}

export interface Meal {
  date: string;
  mealType: 'lunch';
  eaters?: { adults: number; children: number };
  recipe: RecipeFull | RecipeRef;
}

export interface Note {
  date?: string | null;
  text: string;
}

export interface ShoppingItem {
  name: string;
  quantity?: string | null;
  department?: string | null;
  pantry: boolean;
}

export interface WeekPlan {
  schemaVersion: 1;
  weekStart: string;
  title?: string;
  notes?: Note[];
  meals: Meal[];
  shoppingList?: ShoppingItem[];
}

export function isRecipeRef(r: RecipeFull | RecipeRef): r is RecipeRef {
  return !('key' in r);
}

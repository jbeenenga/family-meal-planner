import type { RecipeFull, WeekPlan } from '../../src/domain/types';

export interface MealState {
  rating: string | null;
  note: string | null;
  status: string | null;
  tandoorRecipeId: number | null;
  sync: string | null;
}

export interface ApiPlan {
  weekStart: string;
  version: number;
  importedAt: string;
  versions: number;
  plan: WeekPlan;
  state: Record<string, MealState>;
  refRecipes: Record<number, RecipeFull>;
  tandoor: { enabled: boolean; baseUrl: string | null; write: boolean };
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type LoadResult =
  | { kind: 'plan'; data: ApiPlan; offline: boolean }
  | { kind: 'none'; weekStart: string; weeks: string[] }
  | { kind: 'error'; message: string };

const LAST_KEY = 'wochenplaner:last-plan';

async function weeks(): Promise<string[]> {
  try {
    const r = await fetch('/api/plans');
    if (r.ok) return ((await r.json()) as { weeks: string[] }).weeks;
  } catch {
    /* offline */
  }
  return [];
}

/** Lädt die Woche zum Datum. Offline: zuletzt geladener Plan, falls er zur Woche passt. */
export async function loadWeek(weekStart: string | 'current'): Promise<LoadResult> {
  try {
    const r = await fetch(`/api/plans/${weekStart}`);
    if (r.ok) {
      const data = (await r.json()) as ApiPlan;
      try {
        localStorage.setItem(LAST_KEY, JSON.stringify(data));
      } catch {
        /* Speicher voll: egal */
      }
      return { kind: 'plan', data, offline: false };
    }
    if (r.status === 404) {
      const body = (await r.json()) as { weekStart: string };
      return { kind: 'none', weekStart: body.weekStart ?? weekStart, weeks: await weeks() };
    }
    return { kind: 'error', message: `Der Server antwortet mit Fehler ${r.status}.` };
  } catch {
    const raw = localStorage.getItem(LAST_KEY);
    if (raw) return { kind: 'plan', data: JSON.parse(raw) as ApiPlan, offline: true };
    return { kind: 'error', message: 'Der Server ist nicht erreichbar und es ist noch kein Plan gespeichert.' };
  }
}

export interface ShoppingPreviewItem {
  name: string;
  quantity: string | null;
  department: string | null;
  status: 'new' | 'on_list' | 'sent';
  existing: string | null;
}

export interface ShoppingPreview {
  enabled: boolean;
  write: boolean;
  listError: string | null;
  items: ShoppingPreviewItem[];
}

export interface SendOutcome {
  ok: boolean;
  message?: string;
  dryRun?: boolean;
  sent?: string[];
  skipped?: { name: string; reason: string }[];
  failed?: { name: string; error: string }[];
}

export async function loadShoppingPreview(weekStart: string): Promise<ShoppingPreview | null> {
  try {
    const r = await fetch(`/api/shopping/${weekStart}`);
    return r.ok ? ((await r.json()) as ShoppingPreview) : null;
  } catch {
    return null;
  }
}

export async function sendToBring(weekStart: string, items: string[]): Promise<SendOutcome> {
  try {
    const r = await fetch(`/api/shopping/${weekStart}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items }) });
    const body = (await r.json()) as SendOutcome & { message?: string };
    return r.ok ? { ...body, ok: true } : { ok: false, message: body.message ?? `Fehler ${r.status}` };
  } catch {
    return { ok: false, message: 'Server nicht erreichbar.' };
  }
}

export interface ImportOutcome {
  ok: boolean;
  status: number;
  message: string;
  issues?: ValidationIssue[];
  result?: { status: 'created' | 'replaced' | 'unchanged'; weekStart: string; version: number; meals: number; dryRun: boolean };
}

export async function sendPlan(json: unknown, token: string, dryRun: boolean): Promise<ImportOutcome> {
  try {
    const r = await fetch(`/api/plans${dryRun ? '?dryRun=1' : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(json),
    });
    const body = (await r.json()) as Record<string, unknown>;
    if (r.ok) return { ok: true, status: r.status, message: '', result: body as unknown as ImportOutcome['result'] };
    return { ok: false, status: r.status, message: String(body.message ?? 'Fehler'), issues: body.issues as ValidationIssue[] | undefined };
  } catch {
    return { ok: false, status: 0, message: 'Server nicht erreichbar.' };
  }
}

export const RATING_LABEL: Record<string, { icon: string; label: string }> = {
  again: { icon: '😋', label: 'Gern wieder' },
  ok: { icon: '😐', label: 'Geht so' },
  never: { icon: '👎', label: 'Nicht noch einmal' },
};

export async function saveMealState(weekStart: string, date: string, patch: Partial<Pick<MealState, 'rating' | 'note' | 'status'>>): Promise<MealState | null> {
  try {
    const r = await fetch(`/api/plans/${weekStart}/meals/${date}/state`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    return r.ok ? ((await r.json()) as MealState) : null;
  } catch {
    return null;
  }
}

export async function moveMeal(weekStart: string, date: string, toDate: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const r = await fetch(`/api/plans/${weekStart}/meals/${date}/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ toDate }) });
    if (r.ok) return { ok: true };
    return { ok: false, message: ((await r.json()) as { message?: string }).message ?? `Fehler ${r.status}` };
  } catch {
    return { ok: false, message: 'Server nicht erreichbar.' };
  }
}

async function changeMeal(method: 'PUT' | 'DELETE', path: string, body?: unknown): Promise<{ ok: boolean; message?: string }> {
  try {
    const r = await fetch(path, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    if (r.ok) return { ok: true };
    return { ok: false, message: ((await r.json()) as { message?: string }).message ?? `Fehler ${r.status}` };
  } catch {
    return { ok: false, message: 'Server nicht erreichbar.' };
  }
}

export const saveEaters = (weekStart: string, date: string, eaters: { adults: number; children: number }) =>
  changeMeal('PUT', `/api/plans/${weekStart}/meals/${date}/eaters`, eaters);

export const deleteMeal = (weekStart: string, date: string) => changeMeal('DELETE', `/api/plans/${weekStart}/meals/${date}`);

export interface KnownRecipeInfo {
  key: string;
  name: string;
  diet: string;
  rating: string | null;
  timesCooked: number;
  lastCooked: string | null;
}

export interface Overview {
  recipes: number;
  cookedMeals: number;
  diet: Record<string, number>;
  popular: KnownRecipeInfo[];
  recent: KnownRecipeInfo[];
  avoid: KnownRecipeInfo[];
}

export async function loadOverview(): Promise<Overview | null> {
  try {
    const r = await fetch('/api/overview');
    return r.ok ? ((await r.json()) as Overview) : null;
  } catch {
    return null;
  }
}

// Die einzige Stelle, an der Pläne validiert werden. Alle Importwege (API, Rückfallseite, MCP) nutzen sie.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { addDays, isoWeekday, parseDate } from './dates.js';
import type { WeekPlan } from './types.js';

export const planSchema: object = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../schema/plan.schema.json', import.meta.url)), 'utf8'),
);

export interface ValidationIssue {
  /** JSON-Pointer, z. B. /meals/2/recipe/servings */
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; plan: WeekPlan }
  | { ok: false; issues: ValidationIssue[] };

// Beide Pakete sind CommonJS; je nach Auflösung liegt der Export unter .default
const unwrap = <T>(m: unknown): T => ((m as { default?: T }).default ?? m) as T;
const addFormats = unwrap<(a: Ajv2020) => void>(addFormatsModule);
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validateSchema = ajv.compile(planSchema);

const MAX_ISSUES = 30;

function describe(e: ErrorObject): string {
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `Pflichtfeld fehlt: ${String(p.missingProperty)}`;
    case 'additionalProperties':
      return `Unbekanntes Feld: ${String(p.additionalProperty)}`;
    case 'type':
      return `Falscher Typ, erwartet: ${Array.isArray(p.type) ? p.type.join(' oder ') : String(p.type)}`;
    case 'enum':
      return `Ungültiger Wert, erlaubt: ${(p.allowedValues as unknown[]).join(', ')}`;
    case 'const':
      return `Ungültiger Wert, erwartet: ${String(p.allowedValue)}`;
    case 'format':
      return p.format === 'date' ? 'Ungültiges Datum, erwartet YYYY-MM-DD' : `Ungültiges Format (${String(p.format)})`;
    case 'pattern':
      return 'Ungültiges Format (erlaubt: Kleinbuchstaben, Ziffern und Bindestriche)';
    case 'minItems':
      return `Mindestens ${String(p.limit)} Einträge erforderlich`;
    case 'maxItems':
      return `Höchstens ${String(p.limit)} Einträge erlaubt`;
    case 'minLength':
      return 'Darf nicht leer sein';
    case 'maxLength':
      return `Zu lang (höchstens ${String(p.limit)} Zeichen)`;
    case 'minimum':
      return `Wert muss mindestens ${String(p.limit)} sein`;
    case 'maximum':
      return `Wert darf höchstens ${String(p.limit)} sein`;
    case 'exclusiveMinimum':
      return `Wert muss größer als ${String(p.limit)} sein`;
    case 'oneOf':
      return 'Rezept muss entweder vollständig sein (key, name, diet, servings, ingredients, steps) oder nur tandoorRecipeId enthalten';
    default:
      return e.message ?? 'Ungültig';
  }
}

function schemaIssues(errors: ErrorObject[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  const hasOneOf = new Set(errors.filter((e) => e.keyword === 'oneOf').map((e) => e.instancePath));
  for (const e of errors) {
    if (e.keyword === 'if') continue;
    // Unterfehler der beiden Rezeptvarianten sind verwirrend: nur die oneOf-Meldung zeigen,
    // außer die Variante ist eindeutig vollständig gemeint (key vorhanden) – dann Details.
    const underOneOf = [...hasOneOf].some((p) => e.instancePath.startsWith(p) && e.instancePath !== p);
    if (underOneOf && e.keyword !== 'oneOf') continue;
    const path = e.keyword === 'required' || e.keyword === 'additionalProperties'
      ? `${e.instancePath}/${String((e.params as Record<string, unknown>).missingProperty ?? (e.params as Record<string, unknown>).additionalProperty)}`
      : e.instancePath;
    const key = `${path}|${e.keyword}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({ path: path || '/', message: describe(e) });
  }
  return issues;
}

function semanticIssues(plan: WeekPlan): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });

  if (isoWeekday(plan.weekStart) !== 1) {
    add('/weekStart', 'Die Woche muss an einem Montag beginnen');
  }
  const weekEnd = addDays(plan.weekStart, 6);
  const inWeek = (d: string) => d >= plan.weekStart && d <= weekEnd;

  const seen = new Set<string>();
  plan.meals.forEach((m, i) => {
    if (!inWeek(m.date)) add(`/meals/${i}/date`, `Datum liegt außerhalb der Woche ${plan.weekStart} bis ${weekEnd}`);
    const k = `${m.date}|${m.mealType}`;
    if (seen.has(k)) add(`/meals/${i}`, `Für ${m.date} gibt es schon eine Mahlzeit (${m.mealType})`);
    seen.add(k);
    if ('key' in m.recipe) {
      m.recipe.ingredients.forEach((ing, j) => {
        if (ing.amountMax != null && ing.amount != null && ing.amountMax < ing.amount) {
          add(`/meals/${i}/recipe/ingredients/${j}/amountMax`, 'amountMax darf nicht kleiner als amount sein');
        }
        if (ing.step != null && ing.step > (m.recipe as { steps: string[] }).steps.length) {
          add(`/meals/${i}/recipe/ingredients/${j}/step`, `Schritt ${ing.step} gibt es nicht, das Rezept hat ${(m.recipe as { steps: string[] }).steps.length} Schritte`);
        }
      });
    }
  });
  plan.notes?.forEach((n, i) => {
    if (n.date && !inWeek(n.date)) add(`/notes/${i}/date`, `Datum liegt außerhalb der Woche ${plan.weekStart} bis ${weekEnd}`);
  });
  return issues;
}

export function validatePlan(input: unknown): ValidationResult {
  if (!validateSchema(input)) {
    return { ok: false, issues: schemaIssues(validateSchema.errors ?? []).slice(0, MAX_ISSUES) };
  }
  const plan = input as WeekPlan;
  // format:date prüft ajv-formats, aber 2027-02-30 sicherheitshalber doppelt absichern
  if (!parseDate(plan.weekStart)) {
    return { ok: false, issues: [{ path: '/weekStart', message: 'Ungültiges Datum, erwartet YYYY-MM-DD' }] };
  }
  const issues = semanticIssues(plan);
  return issues.length ? { ok: false, issues: issues.slice(0, MAX_ISSUES) } : { ok: true, plan };
}

export function formatIssues(issues: ValidationIssue[]): string {
  return issues.map((i) => `${i.path}: ${i.message}`).join('\n');
}

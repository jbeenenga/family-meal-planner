import { formatDate, parseDate, weekStartOf, addDays, todayInBerlin } from '../domain/dates.js';
import type { KnownRecipe, PlanService } from '../domain/planService.js';
import type { SettingsStore } from '../domain/settings.js';
import { forEaters, shoppingRecipes } from '../domain/adjust.js';
import { deriveShoppingList } from '../domain/shoppingList.js';
import { isRecipeRef, type Meal, type RecipeFull, type WeekPlan } from '../domain/types.js';
import { formatIssues, validatePlan } from '../domain/validate.js';
import type { LlmPort } from '../llm/port.js';

export type Mix = 'known' | 'balanced' | 'new';

export interface PlanRequest {
  weekStart: string;
  /** Nur Tage mit Essen; adults + children = Personen */
  days: { date: string; adults: number; children: number; maxMinutes?: number }[];
  wishes?: string;
  mix?: Mix;
}

export interface MealInfo {
  date: string;
  reused: boolean;
  why: string;
  rating: string | null;
  timesCooked: number;
}

export interface Proposal {
  plan: WeekPlan;
  info: MealInfo[];
}

export class PlannerError extends Error {
  constructor(
    message: string,
    readonly kind: 'input' | 'llm' | 'invalid' | 'limit' = 'input',
  ) {
    super(message);
  }
}

interface ModelMeal {
  date?: unknown;
  reuseKey?: unknown;
  recipe?: unknown;
  why?: unknown;
}

const SYSTEM = `Du planst die Mittagessen einer Familie mit Kindern für eine Woche. Antworte ausschließlich mit JSON im geforderten Format, auf Deutsch.
Regeln:
- Alltagstaugliche, ausgewogene Gerichte, die Kinder mögen. Vielfalt bei vegetarisch, Fisch und Fleisch; ausdrückliche Wünsche und Vorlieben haben Vorrang.
- Keine Wiederholung innerhalb der Woche, keine Gerichte aus der Liste "Nicht noch einmal", nichts, was die letzten Wochen schon vorkam (außer ausdrücklich gewünscht).
- Bekannte Rezepte nur über "reuseKey" (genau der key aus der Liste) wiederverwenden, ohne sie neu zu schreiben. Neue Rezepte vollständig angeben.
- Neue Rezepte: realistische Mengen für die genannte Personenzahl (servings = Erwachsene + 0,5 × Kinder, mindestens 1), Einheiten kurz (g, kg, ml, l, EL, TL, Prise, Bund), Stückware ohne Einheit (unit null). Zutaten mit "step" (Nummer des Schritts ab 1, in dem sie gebraucht werden). Gesamtdauer in Minuten. Sichere Garzeiten bei Fleisch, Fisch und Ei.
- Nennt ein Tag eine Höchstzeit, darf die Gesamtzeit (totalMinutes) des Gerichts an diesem Tag nicht darüber liegen, auch bei bekannten Rezepten.
- "key": Slug aus a-z, 0-9 und Bindestrichen.`;

const FORMAT = `Antwortformat:
{
  "meals": [
    {
      "date": "YYYY-MM-DD",
      "why": "ein kurzer Satz, warum dieses Gericht",
      "reuseKey": "key eines bekannten Rezepts" ODER null,
      "recipe": null ODER {
        "key": "slug", "name": "Name", "diet": "vegetarian"|"fish"|"meat", "servings": 3.5, "totalMinutes": 30,
        "variant": null ODER "Hinweis für Kinder/Erwachsene",
        "ingredients": [ { "name": "Möhren", "amount": 400, "unit": "g", "step": 1 } ],
        "steps": [ "Schritt 1 …", "Schritt 2 …" ]
      }
    }
  ]
}
Genau ein Eintrag je gewünschtem Tag. Entweder reuseKey oder recipe, nie beides.`;

const timeLimit = (max: number | undefined) => (max ? `, höchstens ${max} Minuten Gesamtzeit` : '');

const RATING_DE: Record<string, string> = { again: 'gern wieder', ok: 'geht so', never: 'nicht noch einmal' };

export class Planner {
  constructor(
    private readonly llm: LlmPort,
    private readonly service: PlanService,
    private readonly settings: SettingsStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Prüft die Anfrage und liefert den bereinigten Zustand. */
  validateRequest(req: PlanRequest): PlanRequest {
    if (!parseDate(req.weekStart) || weekStartOf(req.weekStart) !== req.weekStart) throw new PlannerError('weekStart muss ein Montag sein.');
    const days = Array.isArray(req.days) ? req.days : [];
    if (days.length < 1 || days.length > 7) throw new PlannerError('Bitte 1 bis 7 Tage auswählen.');
    const seen = new Set<string>();
    const week = Array.from({ length: 7 }, (_, i) => addDays(req.weekStart, i));
    for (const d of days) {
      if (!d || typeof d !== 'object') throw new PlannerError('Ungültige Tagesangabe.');
      if (!week.includes(d.date) || seen.has(d.date)) throw new PlannerError(`Ungültiger oder doppelter Tag: ${String(d.date)}`);
      seen.add(d.date);
      const ok = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 30;
      if (!ok(d.adults) || !ok(d.children) || d.adults + d.children < 1) throw new PlannerError(`Personenzahl für ${d.date} ungültig.`);
      const t: unknown = d.maxMinutes;
      if (t != null && !(Number.isInteger(t) && (t as number) >= 5 && (t as number) <= 240)) throw new PlannerError(`Kochzeit für ${d.date} ungültig (5 bis 240 Minuten).`);
    }
    return {
      weekStart: req.weekStart,
      days: [...days].sort((a, b) => a.date.localeCompare(b.date)),
      wishes: (req.wishes ?? '').toString().slice(0, 1000),
      mix: (['known', 'balanced', 'new'] as const).includes(req.mix as Mix) ? req.mix : 'balanced',
    };
  }

  private context(excludeKeys: string[] = []): { known: KnownRecipe[]; text: string } {
    const all = this.service.knownRecipes();
    const reusable = all.filter((r) => r.rating !== 'never' && (r.recipe || r.tandoorRecipeId) && !excludeKeys.includes(r.key));
    const known = reusable.slice(0, 60);
    const avoid = all.filter((r) => r.rating === 'never').map((r) => r.name);
    const today = todayInBerlin(this.now());
    const since = addDays(today, -28);
    const recent = [...new Set(all.filter((r) => r.lastPlanned >= since).map((r) => r.name))];
    const prefs = this.settings.preferences().map((p) => p.text);
    const lines = [
      `Bekannte Rezepte (wiederverwendbar, beste zuerst):`,
      ...(known.length
        ? known.map((r) => `- key=${r.key} | ${r.name} | ${r.diet} | ${r.rating ? RATING_DE[r.rating] : 'unbewertet'} | ${r.timesCooked}× gekocht${r.lastCooked ? `, zuletzt ${r.lastCooked}` : ''}${r.recipe?.totalMinutes ? ` | ${r.recipe.totalMinutes} Min.` : ''}${r.notes.length ? ` | Notiz: ${r.notes.at(-1)}` : ''}`)
        : ['- (noch keine)']),
      `Nicht noch einmal: ${avoid.length ? avoid.join('; ') : '(nichts)'}`,
      `In den letzten 4 Wochen schon geplant: ${recent.length ? recent.join('; ') : '(nichts)'}`,
      `Feste Vorlieben und Abneigungen der Familie: ${prefs.length ? '\n' + prefs.map((p) => `- ${p}`).join('\n') : '(keine)'}`,
    ];
    return { known, text: lines.join('\n') };
  }

  private mixText(mix: Mix, count: number): string {
    if (mix === 'known') return 'Nimm möglichst nur bekannte, gut bewertete Rezepte (neu nur, wenn nichts Passendes da ist).';
    if (mix === 'new') return 'Schlage möglichst neue Rezepte vor (bekannte nur ausnahmsweise).';
    return `Mische: etwa die Hälfte (${Math.floor(count / 2)} von ${count}) bekannte, gut bewertete Rezepte, der Rest neue.`;
  }

  /** `beforeLlm` läuft, sobald die Eingabe geprüft ist und das Sprachmodell gefragt wird; wirft es, unterbleibt die Anfrage. */
  async propose(input: PlanRequest, beforeLlm?: () => void): Promise<Proposal> {
    const req = this.validateRequest(input);
    beforeLlm?.();
    const ctx = this.context();
    const dayLines = req.days.map((d) => `- ${d.date}: ${d.adults} Erwachsene, ${d.children} Kinder${timeLimit(d.maxMinutes)}`).join('\n');
    const prompt = [
      `Plane die Mittagessen für die Woche ab ${req.weekStart} an diesen Tagen:\n${dayLines}`,
      this.mixText(req.mix ?? 'balanced', req.days.length),
      req.wishes ? `Wünsche für diese Woche: ${req.wishes}` : '',
      ctx.text,
      FORMAT,
    ]
      .filter(Boolean)
      .join('\n\n');
    return this.runWithRetry(prompt, (raw) => this.assemble(req, raw, ctx.known, null));
  }

  /** Ersetzt ein Gericht des (noch ungespeicherten oder gespeicherten) Plans. */
  async swap(plan: WeekPlan, date: string, reason: string, remember = false, beforeLlm?: () => void): Promise<Proposal> {
    const v = validatePlan(plan);
    if (!v.ok) throw new PlannerError(`Der Plan ist ungültig: ${formatIssues(v.issues)}`);
    const target = v.plan.meals.find((m) => m.date === date);
    if (!target) throw new PlannerError('An diesem Tag ist kein Gericht geplant.');
    beforeLlm?.();
    const why = reason.trim().slice(0, 500);
    if (remember && why) this.settings.addPreference(why);
    const others = v.plan.meals.filter((m) => m.date !== date);
    const otherKeys = others.map((m) => (isRecipeRef(m.recipe) ? `tandoor:${m.recipe.tandoorRecipeId}` : m.recipe.key));
    const oldName = isRecipeRef(target.recipe) ? `Tandoor-Rezept ${target.recipe.tandoorRecipeId}` : target.recipe.name;
    const ctx = this.context(otherKeys);
    const eaters = target.eaters ?? { adults: 2, children: 2 };
    const req: PlanRequest = { weekStart: v.plan.weekStart, days: [{ date, adults: eaters.adults, children: eaters.children, maxMinutes: target.maxMinutes }], wishes: '', mix: 'balanced' };
    const prompt = [
      `Ersetze das Mittagessen am ${date} (${eaters.adults} Erwachsene, ${eaters.children} Kinder${timeLimit(target.maxMinutes)}). Bisheriges Gericht: "${oldName}". ${why ? `Grund für den Tausch: ${why}` : 'Schlage etwas anderes vor.'}`,
      `Diese Gerichte stehen in der Woche schon und dürfen nicht nochmal vorkommen: ${others.map((m) => (isRecipeRef(m.recipe) ? `Tandoor-Rezept ${m.recipe.tandoorRecipeId}` : m.recipe.name)).join('; ') || '(keine)'}. "${oldName}" nicht erneut vorschlagen.`,
      ctx.text,
      FORMAT,
      'Genau ein Eintrag, nämlich für diesen Tag.',
    ].join('\n\n');
    return this.runWithRetry(prompt, (raw) => this.assemble(req, raw, ctx.known, v.plan));
  }

  private async runWithRetry(prompt: string, build: (raw: unknown) => Proposal): Promise<Proposal> {
    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      let raw: unknown;
      try {
        raw = await this.llm.generateJson({ system: SYSTEM, prompt: attempt === 0 ? prompt : `${prompt}\n\nDein letzter Versuch war fehlerhaft:\n${lastError}\nBitte korrigiere das und antworte erneut vollständig.` });
      } catch (e) {
        throw new PlannerError(e instanceof Error ? e.message : 'Fehler beim Sprachmodell', 'llm');
      }
      try {
        return build(raw);
      } catch (e) {
        if (!(e instanceof PlannerError) || e.kind !== 'invalid') throw e;
        lastError = e.message;
      }
    }
    throw new PlannerError(`Das Sprachmodell lieferte keinen gültigen Plan: ${lastError}`, 'invalid');
  }

  /** Baut aus der Modellantwort einen gültigen Plan. base = bestehender Plan, in dem nur der Tag ersetzt wird. */
  private assemble(req: PlanRequest, raw: unknown, known: KnownRecipe[], base: WeekPlan | null): Proposal {
    const bad = (m: string) => new PlannerError(m, 'invalid');
    const list = (raw as { meals?: unknown } | null)?.meals;
    if (!Array.isArray(list)) throw bad('Feld "meals" fehlt oder ist keine Liste.');
    const meals: Meal[] = [];
    const info: MealInfo[] = [];
    const byKey = new Map(known.map((k) => [k.key, k]));
    const usedKeys = new Set<string>(base ? base.meals.filter((m) => !req.days.some((d) => d.date === m.date)).map((m) => (isRecipeRef(m.recipe) ? `tandoor:${m.recipe.tandoorRecipeId}` : m.recipe.key)) : []);
    for (const d of req.days) {
      const mm = (list as ModelMeal[]).find((x) => x && x.date === d.date);
      if (!mm) throw bad(`Für ${d.date} fehlt ein Gericht.`);
      const eaters = { adults: d.adults, children: d.children };
      let recipe: RecipeFull | { tandoorRecipeId: number };
      let key: string;
      let kr: KnownRecipe | undefined;
      if (typeof mm.reuseKey === 'string' && mm.reuseKey) {
        kr = byKey.get(mm.reuseKey);
        if (!kr) throw bad(`reuseKey "${mm.reuseKey}" (${d.date}) steht nicht in der Liste bekannter Rezepte.`);
        recipe = kr.recipe ?? { tandoorRecipeId: kr.tandoorRecipeId! };
        key = kr.key;
      } else if (mm.recipe && typeof mm.recipe === 'object') {
        recipe = mm.recipe as RecipeFull;
        key = recipe.key;
        const hit = typeof key === 'string' ? byKey.get(key) : undefined;
        if (hit) kr = hit; // Modell hat ein bekanntes Rezept neu geschrieben: gespeicherte Fassung gilt
        if (hit?.recipe) recipe = hit.recipe;
      } else throw bad(`${d.date}: weder reuseKey noch recipe angegeben.`);
      if (usedKeys.has(key)) throw bad(`${d.date}: "${key}" kommt in der Woche schon vor.`);
      usedKeys.add(key);
      if (d.maxMinutes && 'name' in recipe) {
        // Nicht dem Modell vertrauen. Bekannte Rezepte ohne Zeitangabe bleiben erlaubt, neue müssen eine nennen.
        if (typeof recipe.totalMinutes === 'number') {
          if (recipe.totalMinutes > d.maxMinutes) throw bad(`${d.date}: "${recipe.name}" dauert ${recipe.totalMinutes} Minuten, erlaubt sind höchstens ${d.maxMinutes}.`);
        } else if (!kr) throw bad(`${d.date}: "${recipe.name}" braucht "totalMinutes", erlaubt sind höchstens ${d.maxMinutes} Minuten.`);
      }
      meals.push({ date: d.date, mealType: 'lunch', eaters, ...(d.maxMinutes ? { maxMinutes: d.maxMinutes } : {}), recipe });
      info.push({ date: d.date, reused: !!kr, why: typeof mm.why === 'string' ? mm.why.slice(0, 300) : '', rating: kr?.rating ?? null, timesCooked: kr?.timesCooked ?? 0 });
    }
    let all: Meal[] = meals;
    let infos = info;
    let title: string | undefined;
    if (base) {
      const replaced = new Set(req.days.map((d) => d.date));
      all = [...base.meals.filter((m) => !replaced.has(m.date)), ...meals];
      infos = this.infoFor(base, all, info);
      title = base.title;
    }
    all.sort((a, b) => a.date.localeCompare(b.date));
    const plan: WeekPlan = {
      schemaVersion: 1,
      weekStart: req.weekStart,
      ...(title ? { title } : {}),
      ...(base?.notes ? { notes: base.notes } : {}),
      meals: all,
    };
    // Erst prüfen, dann rechnen: die Antwort des Modells kann unvollständig sein
    const draft = validatePlan(plan);
    if (!draft.ok) throw bad(formatIssues(draft.issues));
    // Auch übernommene Gerichte auf die Personen ihres Tages umrechnen, damit Rezept und Einkauf zusammenpassen
    const scaled = draft.plan.meals.map((m) => (isRecipeRef(m.recipe) ? m : { ...m, recipe: forEaters(m.recipe, m.eaters) }));
    const shoppingList = deriveShoppingList(shoppingRecipes(scaled, (id) => this.service.cachedRecipe(id)));
    const v = validatePlan({ ...draft.plan, meals: scaled, shoppingList });
    if (!v.ok) throw bad(formatIssues(v.issues));
    return { plan: v.plan, info: infos };
  }

  /** Info für unveränderte Gerichte aus dem bekannten Bestand ableiten. */
  private infoFor(base: WeekPlan, all: Meal[], fresh: MealInfo[]): MealInfo[] {
    const freshBy = new Map(fresh.map((f) => [f.date, f]));
    const knownByKey = new Map(this.service.knownRecipes().map((k) => [k.key, k]));
    return all.map((m) => {
      const f = freshBy.get(m.date);
      if (f) return f;
      const k = isRecipeRef(m.recipe) ? undefined : knownByKey.get(m.recipe.key);
      return { date: m.date, reused: !!k && k.timesPlanned > 1, why: '', rating: k?.rating ?? null, timesCooked: k?.timesCooked ?? 0 };
    });
  }

  /** Speichern übernimmt der Aufrufer (PlanService.import); hier nur Hilfen für Datumsfelder. */
  static nextMonday(now: Date): string {
    const t = todayInBerlin(now);
    const ws = weekStartOf(t);
    return formatDate(parseDate(addDays(ws, 7))!);
  }
}

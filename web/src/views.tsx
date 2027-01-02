import { WeekNav } from './weeknav';
import { usePlanning } from './mode';
import { useState } from 'preact/hooks';
import { deleteMeal, loadOverview, loadShoppingPreview, moveMeal, saveEaters, RATING_LABEL, saveMealState, sendPlan, sendToBring, type ApiPlan, type ImportOutcome, type Overview, type SendOutcome, type ShoppingPreview } from './api';
import { useEffect } from 'preact/hooks';
import { isRecipeRef, type Meal, type RecipeFull, type ShoppingItem } from '../../src/domain/types';
import { forEaters } from '../../src/domain/adjust';
import { Stepper } from './stepper';
import { weekStartOf } from '../../src/domain/dates';
import { addDays, formatAmount, longDate, useCheckSet, useToday, weekdayName, weekdayShort, weekTitle } from './util';

const DIET: Record<string, { label: string; icon: string }> = {
  vegetarian: { label: 'Vegetarisch', icon: '🥕' },
  fish: { label: 'Fisch', icon: '🐟' },
  meat: { label: 'Fleisch', icon: '🍖' },
};

export function DietBadge({ diet, compact }: { diet: string; compact?: boolean }) {
  const d = DIET[diet]!;
  if (compact) {
    return (
      <span class={`badge badge--${diet}`} role="img" aria-label={d.label} title={d.label}>
        {d.icon}
      </span>
    );
  }
  return (
    <span class={`badge badge--${diet}`}>
      <span aria-hidden="true">{d.icon}</span> {d.label}
    </span>
  );
}

function eatersText(m: Meal): string | null {
  if (!m.eaters) return null;
  const { adults, children } = m.eaters;
  const a = `${adults} ${adults === 1 ? 'Erwachsener' : 'Erwachsene'}`;
  const k = `${children} ${children === 1 ? 'Kind' : 'Kinder'}`;
  return children === 0 ? a : adults === 0 ? k : `${a} · ${k}`;
}

export function recipeOf(m: Meal, data?: ApiPlan): RecipeFull | null {
  if (!isRecipeRef(m.recipe)) return m.recipe;
  const copy = data?.refRecipes?.[m.recipe.tandoorRecipeId];
  // Die Kopie aus Tandoor hat eigene Portionen: für die Anzeige auf die Personen des Tages umrechnen
  return copy ? forEaters(copy, m.eaters) : null;
}

export function tandoorUrl(data: ApiPlan, m: Meal): string | null {
  const id = data.state[`${m.date}|${m.mealType}`]?.tandoorRecipeId ?? (isRecipeRef(m.recipe) ? m.recipe.tandoorRecipeId : null);
  return id && data.tandoor?.baseUrl ? `${data.tandoor.baseUrl.replace(/\/+$/, '')}/recipe/${id}/` : null;
}

export function notesFor(data: ApiPlan, date: string) {
  return (data.plan.notes ?? []).filter((n) => n.date === date);
}

function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function Home(props: { data: ApiPlan; today: string; prevWeek: string; nextWeek: string; isCurrent: boolean }) {
  const { data, today } = props;
  const days = weekDays(data.weekStart);
  const meals = new Map(data.plan.meals.map((m) => [m.date, m]));
  const inWeek = days.includes(today);
  const focus = inWeek ? today : (data.plan.meals[0]?.date ?? data.weekStart);
  const meal = meals.get(focus);
  const recipe = meal ? recipeOf(meal, data) : null;
  const weekNotes = (data.plan.notes ?? []).filter((n) => !n.date);

  return (
    <div class="home">
      <section class="hero" aria-labelledby="hero-title" data-testid="hero">
        <p class="eyebrow">
          {focus === today ? 'Heute' : 'Gericht'} · {weekdayName(focus)}, {longDate(focus)}
        </p>
        {meal ? (
          <>
            <h1 id="hero-title" class="hero__title">{recipe ? recipe.name : `Tandoor-Rezept ${isRecipeRef(meal.recipe) ? meal.recipe.tandoorRecipeId : ''}`}</h1>
            <div class="chips">
              {recipe && <DietBadge diet={recipe.diet} />}
              {recipe?.totalMinutes && <span class="badge">⏱ {recipe.totalMinutes} Min.</span>}
              {eatersText(meal) && <span class="badge">👪 {eatersText(meal)}</span>}
            </div>
            {notesFor(data, focus).map((n, i) => (
              <p class="note" key={i} role="note"><strong>Hinweis:</strong> {n.text}</p>
            ))}
            {recipe?.variant && (
              <p class="variant"><strong>Varianten:</strong> {recipe.variant}</p>
            )}
            <div class="actions">
              <a class="btn btn--primary" href={`#/rezept/${focus}`}>Rezept ansehen</a>
              {recipe && <a class="btn" href={`#/kochen/${focus}`}>Kochen starten</a>}
              {tandoorUrl(data, meal) && <a class="btn btn--ghost" href={tandoorUrl(data, meal)!} target="_blank" rel="noopener">In Tandoor öffnen ↗</a>}
            </div>
          </>
        ) : (
          <>
            <h1 id="hero-title" class="hero__title hero__title--empty">Heute ist nichts geplant</h1>
            <p class="muted">Für diesen Tag gibt es kein Gericht. Vielleicht Reste, vielleicht auswärts.</p>
            {notesFor(data, focus).map((n, i) => (
              <p class="note" key={i} role="note">{n.text}</p>
            ))}
          </>
        )}
      </section>

      <section class="week" aria-labelledby="week-title">
        <div class="week__head">
          <WeekNav prev={`#/woche/${props.prevWeek}`} next={`#/woche/${props.nextWeek}`} />
          <h2 id="week-title" class="week__title">
            {data.plan.title ?? 'Woche'}
            {!(data.plan.title ?? '').includes(weekTitle(data.weekStart)) && <small>{weekTitle(data.weekStart)}</small>}
          </h2>
        </div>
        <TandoorStatus data={data} />
        <p class="muted weeklinks">
          <a href={`#/einkauf/${data.weekStart}`}>🛒 Einkaufsliste dieser Woche</a>
          {!props.isCurrent && <a href="#/">Zurück zur aktuellen Woche</a>}
        </p>
        {weekNotes.map((n, i) => (
          <p class="note note--week" key={i} role="note"><strong>Die ganze Woche:</strong> {n.text}</p>
        ))}
        <ol class="days">
          {days.map((d) => {
            const m = meals.get(d);
            const r = m ? recipeOf(m, data) : null;
            const notes = notesFor(data, d);
            return (
              <li key={d} class={`day${d === today ? ' day--today' : ''}${d === focus ? ' day--focus' : ''}`}>
                <a class="day__link" href={m ? `#/rezept/${d}` : undefined} aria-current={d === today ? 'date' : undefined}>
                  <span class="day__date">
                    <abbr title={weekdayName(d)}>{weekdayShort(d)}</abbr>
                    <span>{Number(d.slice(8))}.</span>
                  </span>
                  <span class="day__body">
                    {m ? (
                      <>
                        <span class="day__name">
                          {r ? r.name : 'Rezept aus Tandoor'}
                          {data.state[`${d}|lunch`]?.rating && <span class="day__rating" title={RATING_LABEL[data.state[`${d}|lunch`]!.rating!]?.label}> {RATING_LABEL[data.state[`${d}|lunch`]!.rating!]?.icon}</span>}
                          {data.state[`${d}|lunch`]?.status === 'skipped' && <span class="badge badge--warn"> nicht gekocht</span>}
                        </span>
                        <span class="day__meta">
                          {r && <DietBadge diet={r.diet} />}
                          {r?.totalMinutes && <span>{r.totalMinutes} Min.</span>}
                          {eatersText(m) && <span>{eatersText(m)}</span>}
                        </span>
                      </>
                    ) : (
                      <span class="day__name day__name--empty">Nichts geplant</span>
                    )}
                    {notes.length > 0 && (
                      <span class="day__note">📌 {notes.map((n) => n.text).join(' · ')}</span>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}

function MealFeedback({ data, date, onChanged }: { data: ApiPlan; date: string; onChanged: () => void }) {
  const planning = usePlanning();
  const st = data.state[`${date}|lunch`];
  const [note, setNote] = useState(st?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function save(patch: Parameters<typeof saveMealState>[2]) {
    setBusy(true);
    const r = await saveMealState(data.weekStart, date, patch);
    setBusy(false);
    setMsg(r ? 'Gespeichert.' : 'Konnte nicht gespeichert werden (Server nicht erreichbar?).');
    if (r) onChanged();
  }
  const skipped = st?.status === 'skipped';

  // Anzeigemodus: Gespeichertes bleibt lesbar, aber ohne Bedienelemente
  if (!planning) {
    const rating = st?.rating ? RATING_LABEL[st.rating] : undefined;
    if (!rating && !skipped && !st?.note) return null;
    return (
      <section class="feedback" aria-labelledby="bewertung" data-testid="feedback">
        <h2 id="bewertung">Wie war es?</h2>
        {rating && <p><span aria-hidden="true">{rating.icon}</span> {rating.label}</p>}
        {skipped && <p>Nicht gekocht</p>}
        {st?.note && <p>📝 {st.note}</p>}
      </section>
    );
  }

  return (
    <section class="feedback" aria-labelledby="bewertung" data-testid="feedback">
      <h2 id="bewertung">Wie war es?</h2>
      <div class="rating" role="group" aria-label="Bewertung">
        {Object.entries(RATING_LABEL).map(([k, v]) => (
          <button key={k} class={`btn btn--rate${st?.rating === k ? ' is-on' : ''}`} disabled={busy} aria-pressed={st?.rating === k} onClick={() => save({ rating: st?.rating === k ? null : (k as 'again') })}>
            <span aria-hidden="true">{v.icon}</span> {v.label}
          </button>
        ))}
        <button class={`btn btn--rate rating__skip${skipped ? ' is-on' : ''}`} disabled={busy} aria-pressed={skipped} onClick={() => save({ status: skipped ? null : 'skipped' })}>
          {skipped ? 'Wieder als geplant markieren' : 'Nicht gekocht'}
        </button>
      </div>
      <label class="feedback__note">
        <span>Notiz (optional)</span>
        <textarea rows={2} value={note} maxLength={500} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} onBlur={() => note !== (st?.note ?? '') && void save({ note })} placeholder="z. B. nächstes Mal mehr Käse" />
      </label>
      <p class="muted" role="status">{msg}</p>
    </section>
  );
}

/** Alles, was den Plan ändert: Personen, Tag, Gericht. Löschen steht abgesetzt und fragt nach. */
function MealPlanning({ data, date, meal, onChanged }: { data: ApiPlan; date: string; meal: Meal; onChanged: () => void }) {
  const today = useToday();
  const [panel, setPanel] = useState<'people' | 'move' | 'delete' | null>(null);
  const [eaters, setEaters] = useState(meal.eaters ?? { adults: 2, children: 2 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const open = (p: NonNullable<typeof panel>) => {
    setMsg('');
    setEaters(meal.eaters ?? { adults: 2, children: 2 });
    setPanel(panel === p ? null : p);
  };

  async function run(action: () => Promise<{ ok: boolean; message?: string }>, done: () => void) {
    setBusy(true);
    const r = await action();
    setBusy(false);
    if (!r.ok) return setMsg(r.message ?? 'Das hat nicht geklappt.');
    setPanel(null);
    done();
    onChanged();
  }
  const move = (to: string) => run(() => moveMeal(data.weekStart, date, to), () => (location.hash = `#/rezept/${to}`));
  const savePeople = () => run(() => saveEaters(data.weekStart, date, eaters), () => setMsg('Gespeichert.'));
  const remove = () =>
    run(
      () => deleteMeal(data.weekStart, date),
      () => (location.hash = data.weekStart === weekStartOf(today) ? '#/' : `#/woche/${data.weekStart}`),
    );

  return (
    <section class="feedback" id="planung" aria-labelledby="planung-titel" data-testid="planning">
      <h2 id="planung-titel">Planung ändern</h2>
      <div class="planning">
        <button class={`btn${panel === 'people' ? ' is-on' : ''}`} disabled={busy} aria-expanded={panel === 'people'} onClick={() => open('people')}>👪 Personen ändern</button>
        <button class={`btn${panel === 'move' ? ' is-on' : ''}`} disabled={busy} aria-expanded={panel === 'move'} onClick={() => open('move')}>📅 Tag tauschen</button>
        <a class="btn" href={`#/tauschen/${data.weekStart}/${date}`}>🔄 Gericht ändern</a>
        <button class="btn btn--danger planning__delete" disabled={busy} aria-expanded={panel === 'delete'} onClick={() => open('delete')}>🗑 Gericht löschen</button>
      </div>
      {panel === 'people' && (
        <div class="planning__panel" role="group" aria-label="Personen">
          <div class="planning__people">
            <span>Erwachsene <Stepper label="Erwachsene" value={eaters.adults} onChange={(adults) => setEaters({ ...eaters, adults })} /></span>
            <span>Kinder <Stepper label="Kinder" value={eaters.children} onChange={(children) => setEaters({ ...eaters, children })} /></span>
          </div>
          <p class="muted">Zutatenmengen und Einkaufsliste werden angepasst. Mengen, die im Text der Zubereitung stehen, und schon an Bring! Gesendetes bleiben unverändert.</p>
          <div class="actions">
            <button class="btn btn--primary" disabled={busy || eaters.adults + eaters.children < 1} onClick={savePeople}>Übernehmen</button>
            <button class="btn" disabled={busy} onClick={() => setPanel(null)}>Abbrechen</button>
          </div>
        </div>
      )}
      {panel === 'move' && (
        <div class="planning__panel" role="group" aria-label="Zieltag">
          <p class="muted">Ein freier Tag übernimmt das Gericht. Bei einem belegten Tag tauschen beide Gerichte die Plätze.</p>
          <div class="planning__days">
            {weekDays(data.weekStart).filter((d) => d !== date).map((d) => {
              const other = data.plan.meals.find((m) => m.date === d);
              return (
                <button key={d} class="btn planning__day" disabled={busy} onClick={() => move(d)}>
                  <strong>{weekdayName(d)}, {Number(d.slice(8))}.</strong>
                  <span class="muted">{other ? (recipeOf(other, data)?.name ?? 'Rezept aus Tandoor') : 'frei'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {panel === 'delete' && (
        <div class="planning__panel" role="group" aria-label="Löschen bestätigen">
          <p><strong>Wirklich löschen?</strong> {weekdayName(date)} ist danach frei. Bewertung und Notiz zu diesem Gericht gehen verloren, schon an Bring! Gesendetes bleibt dort.</p>
          <div class="actions">
            <button class="btn btn--danger-solid" disabled={busy} onClick={remove}>Ja, löschen</button>
            <button class="btn" disabled={busy} onClick={() => setPanel(null)}>Abbrechen</button>
          </div>
        </div>
      )}
      <p class="muted" role="status">{msg}</p>
    </section>
  );
}

export function OverviewView() {
  const [ov, setOv] = useState<Overview | null | undefined>(undefined);
  useEffect(() => {
    void loadOverview().then(setOv);
  }, []);
  if (ov === undefined) return <p class="loading" role="status">Lade Auswertung …</p>;
  if (!ov) return <ErrorView message="Die Auswertung konnte nicht geladen werden." onRetry={() => location.reload()} />;
  const dv = (k: string) => ov.diet[k] ?? 0;
  const total = dv('vegetarian') + dv('fish') + dv('meat');
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const list = (items: Overview['popular'], empty: string) =>
    items.length === 0 ? <p class="muted">{empty}</p> : (
      <ul class="plainlist">
        {items.map((r) => (
          <li key={r.key}>
            <strong>{r.name}</strong> <DietBadge diet={r.diet} />
            <span class="muted"> · {r.timesCooked}× gekocht{r.lastCooked ? `, zuletzt ${longDate(r.lastCooked)}` : ''}</span>
          </li>
        ))}
      </ul>
    );
  return (
    <div class="overview" data-testid="overview">
      <h1>Auswertung</h1>
      <p class="muted">{ov.cookedMeals} gekochte Gerichte aus {ov.recipes} bekannten Rezepten.</p>
      <section>
        <h2>Ernährung</h2>
        {total === 0 ? <p class="muted">Noch nichts bewertet oder als gekocht markiert.</p> : (
          <div class="chips">
            <span class="badge badge--vegetarian">🥕 Vegetarisch {pct(dv('vegetarian'))} %</span>
            <span class="badge badge--fish">🐟 Fisch {pct(dv('fish'))} %</span>
            <span class="badge badge--meat">🍖 Fleisch {pct(dv('meat'))} %</span>
          </div>
        )}
      </section>
      <section><h2>Beliebt (gern wieder)</h2>{list(ov.popular, 'Noch kein Gericht mit „Gern wieder“.')}</section>
      <section><h2>Zuletzt gekocht</h2>{list(ov.recent, 'Noch nichts gekocht.')}</section>
      <section><h2>Besser nicht noch einmal</h2>{list(ov.avoid, 'Nichts markiert.')}</section>
    </div>
  );
}

export function RecipeView({ data, date, onChanged }: { data: ApiPlan; date: string; onChanged: () => void }) {
  const meal = data.plan.meals.find((m) => m.date === date);
  const [done, toggle] = useCheckSet(`wochenplaner:${data.weekStart}:${date}:check`);
  const today = useToday();
  const planning = usePlanning();
  if (!meal) {
    return (
      <div class="empty">
        <h1>Kein Gericht an diesem Tag</h1>
        <a class="btn btn--primary" href="#/">Zur Wochenübersicht</a>
      </div>
    );
  }
  const r = recipeOf(meal, data);
  if (!r) {
    return (
      <div class="empty">
        <h1>Rezept liegt in Tandoor</h1>
        <p class="muted">Dieses Gericht verweist nur auf ein Tandoor-Rezept, und die Kopie konnte noch nicht geladen werden (Tandoor nicht erreichbar?).</p>
        {tandoorUrl(data, meal) && <p><a class="btn" href={tandoorUrl(data, meal)!} target="_blank" rel="noopener">In Tandoor öffnen ↗</a></p>}
        <a class="btn btn--primary" href="#/">Zur Wochenübersicht</a>
      </div>
    );
  }
  const groups = new Map<string, { i: number; ing: RecipeFull['ingredients'][number] }[]>();
  r.ingredients.forEach((ing, i) => {
    const g = ing.group ?? '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push({ i, ing });
  });
  const notes = notesFor(data, date);

  return (
    <article class="recipe">
      <header class="recipe__head">
        <a class="btn btn--ghost" href={data.weekStart === weekStartOf(today) ? '#/' : `#/woche/${data.weekStart}`}>‹ Woche</a>
        <div>
          <p class="eyebrow">{weekdayName(date)}, {longDate(date)}</p>
          <h1 class="recipe__title">{r.name}</h1>
          <div class="chips">
            <DietBadge diet={r.diet} />
            {r.totalMinutes && <span class="badge">⏱ {r.totalMinutes} Min.</span>}
            <span class="badge">🍽 {formatAmount(r.servings)} Portionen</span>
            {eatersText(meal) && <span class="badge">👪 {eatersText(meal)}</span>}
          </div>
        </div>
        <div class="actions actions--end">
          {tandoorUrl(data, meal) && <a class="btn" href={tandoorUrl(data, meal)!} target="_blank" rel="noopener">In Tandoor öffnen ↗</a>}
          {planning && <button class="btn" onClick={() => document.getElementById('planung')?.scrollIntoView({ behavior: 'smooth' })}>✏️ Ändern</button>}
          <a class="btn btn--primary" href={`#/kochen/${date}`}>Kochmodus</a>
        </div>
      </header>

      {notes.map((n, i) => (
        <p class="note" key={i} role="note"><strong>Hinweis:</strong> {n.text}</p>
      ))}
      {r.variant && (
        <aside class="variant variant--box" aria-label="Varianten für Kinder und Erwachsene">
          <h2>Varianten für Kinder und Erwachsene</h2>
          <p>{r.variant}</p>
        </aside>
      )}

      <div class="recipe__cols">
        <section aria-labelledby="zutaten">
          <h2 id="zutaten">Zutaten</h2>
          {[...groups.entries()].map(([g, items]) => (
            <div key={g}>
              {g && <h3 class="group">{g}</h3>}
              <ul class="checklist">
                {items.map(({ i, ing }) => {
                  const id = `z${i}`;
                  const amount =
                    ing.amount == null
                      ? ''
                      : ing.amountMax != null
                        ? `${formatAmount(ing.amount)}–${formatAmount(ing.amountMax)}`
                        : formatAmount(ing.amount);
                  return (
                    <li key={id}>
                      <label class={done.has(id) ? 'check check--done' : 'check'}>
                        <input type="checkbox" checked={done.has(id)} onChange={() => toggle(id)} />
                        <span class="check__amount">{[amount, ing.unit].filter(Boolean).join(' ')}</span>
                        <span class="check__text">{ing.name}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
        <section aria-labelledby="schritte">
          <h2 id="schritte">Zubereitung</h2>
          <ol class="checklist checklist--steps">
            {r.steps.map((s, i) => {
              const id = `s${i}`;
              return (
                <li key={id}>
                  <label class={done.has(id) ? 'check check--done' : 'check'}>
                    <input type="checkbox" checked={done.has(id)} onChange={() => toggle(id)} />
                    <span class="check__num" aria-hidden="true">{i + 1}</span>
                    <span class="check__text">{s}</span>
                  </label>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
      {planning && <MealPlanning key={`p${date}`} data={data} date={date} meal={meal} onChanged={onChanged} />}
      <MealFeedback key={`f${date}`} data={data} date={date} onChanged={onChanged} />
    </article>
  );
}

const DEPT_ORDER = ['Obst und Gemüse', 'Kühlregal', 'Fleisch und Fisch', 'Trockenwaren', 'Tiefkühl'];

function ShoppingHead({ data, prevWeek, nextWeek, isCurrent }: { data: ApiPlan; prevWeek: string; nextWeek: string; isCurrent: boolean }) {
  return (
    <>
      <div class="week__head">
        <WeekNav prev={`#/einkauf/${prevWeek}`} next={`#/einkauf/${nextWeek}`} />
        <h1 class="week__title">Einkauf <small>{weekTitle(data.weekStart)}</small></h1>
      </div>
      {!isCurrent && <p class="muted weeklinks"><a href="#/einkauf">Zur aktuellen Woche</a></p>}
    </>
  );
}

export function ShoppingView({ data, prevWeek, nextWeek, isCurrent }: { data: ApiPlan; prevWeek: string; nextWeek: string; isCurrent: boolean }) {
  const planning = usePlanning();
  const [tab, setTab] = useState<'buy' | 'pantry'>('buy');
  const [done, toggle] = useCheckSet(`wochenplaner:${data.weekStart}:shop`);
  const items = data.plan.shoppingList ?? [];
  if (items.length === 0) {
    return (
      <div class="empty">
        <ShoppingHead data={data} prevWeek={prevWeek} nextWeek={nextWeek} isCurrent={isCurrent} />
        <h1>Keine Einkaufsliste</h1>
        <p class="muted">Zu dieser Woche wurde keine Einkaufsliste mitgeschickt.</p>
      </div>
    );
  }
  const buy = items.filter((i) => !i.pantry);
  const pantry = items.filter((i) => i.pantry);
  const byDept = new Map<string, ShoppingItem[]>();
  for (const it of buy) {
    const d = it.department ?? 'Sonstiges';
    if (!byDept.has(d)) byDept.set(d, []);
    byDept.get(d)!.push(it);
  }
  const depts = [...byDept.keys()].sort((a, b) => {
    const ia = DEPT_ORDER.indexOf(a);
    const ib = DEPT_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'de');
  });
  const open = buy.filter((i) => !done.has(i.name)).length;

  return (
    <section class="shopping">
      <ShoppingHead data={data} prevWeek={prevWeek} nextWeek={nextWeek} isCurrent={isCurrent} />
      {planning && <BringPanel weekStart={data.weekStart} />}
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'buy'} class="tab" onClick={() => setTab('buy')}>
          Kaufen <span class="tab__count">{open} offen</span>
        </button>
        <button role="tab" aria-selected={tab === 'pantry'} class="tab" onClick={() => setTab('pantry')}>
          Vermutlich im Haus <span class="tab__count">{pantry.length}</span>
        </button>
      </div>
      {tab === 'buy' ? (
        <div class="shop__grid">
          {depts.map((d) => (
            <section key={d} class="shop__dept" aria-label={d}>
              <h2>{d}</h2>
              <ul class="checklist">
                {byDept.get(d)!.map((it) => (
                  <li key={it.name}>
                    <label class={done.has(it.name) ? 'check check--done' : 'check'}>
                      <input type="checkbox" checked={done.has(it.name)} onChange={() => toggle(it.name)} />
                      <span class="check__amount">{it.quantity ?? ''}</span>
                      <span class="check__text">{it.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <section class="shop__dept" aria-label="Vermutlich im Haus">
          <p class="muted">Bitte kurz in den Schrank schauen. Was fehlt, abhaken und auf die Liste setzen.</p>
          <ul class="checklist checklist--cols">
            {pantry.map((it) => (
              <li key={it.name}>
                <label class={done.has(`p:${it.name}`) ? 'check check--done' : 'check'}>
                  <input type="checkbox" checked={done.has(`p:${it.name}`)} onChange={() => toggle(`p:${it.name}`)} />
                  <span class="check__text">{it.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

export function EmptyWeek({ weekStart, weeks, today }: { weekStart: string; weeks: string[]; today: string }) {
  const upcoming = weeks.filter((w) => w >= weekStart).reverse()[0];
  const earlier = weeks.find((w) => w < weekStart);
  const planning = usePlanning();
  return (
    <div class="empty" data-testid="empty-week">
      <div class="empty__art" aria-hidden="true">🍲</div>
      <h1>Für diese Woche gibt es noch keinen Plan</h1>
      <p class="muted">{weekTitle(weekStart)}{weekStart === today ? '' : ''}</p>
      {planning && <p>Lass Claude einen Wochenplan erstellen, oder füge ihn selbst ein.</p>}
      <div class="actions">
        {planning && <a class="btn btn--primary" href="#/import">Plan importieren</a>}
        {upcoming && <a class="btn" href={`#/woche/${upcoming}`}>Woche vom {longDate(upcoming)} ansehen</a>}
        {!upcoming && earlier && <a class="btn" href={`#/woche/${earlier}`}>Letzte Woche vom {longDate(earlier)} ansehen</a>}
      </div>
      <p class="actions actions--nav">
        <a class="btn btn--ghost" href={`#/woche/${addDays(weekStart, -7)}`}>‹ Woche davor</a>
        <a class="btn btn--ghost" href={`#/woche/${addDays(weekStart, 7)}`}>Woche danach ›</a>
      </p>
    </div>
  );
}

export function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div class="empty" role="alert">
      <div class="empty__art" aria-hidden="true">📡</div>
      <h1>Das hat nicht geklappt</h1>
      <p>{message}</p>
      <button class="btn btn--primary" onClick={onRetry}>Nochmal versuchen</button>
    </div>
  );
}

export function ImportView({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState('');
  const [token, setToken] = useState(() => sessionStorage.getItem('wochenplaner:token') ?? '');
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [previewed, setPreviewed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parse = (): unknown | undefined => {
    try {
      setParseError(null);
      return JSON.parse(text);
    } catch (e) {
      setParseError(`Das ist kein gültiges JSON: ${(e as Error).message}`);
      return undefined;
    }
  };

  const run = async (dryRun: boolean) => {
    const json = parse();
    if (json === undefined) return;
    if (!token) {
      setOutcome({ ok: false, status: 0, message: 'Bitte das Import-Token eintragen.' });
      return;
    }
    sessionStorage.setItem('wochenplaner:token', token);
    setBusy(true);
    const o = await sendPlan(json, token, dryRun);
    setBusy(false);
    setOutcome(o);
    if (o.ok && dryRun) setPreviewed(text);
    if (o.ok && !dryRun) {
      setPreviewed(null);
      onSaved();
    }
  };

  const onFile = async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) {
      setText(await f.text());
      setOutcome(null);
      setPreviewed(null);
    }
  };

  let summary: { date: string; name: string }[] = [];
  try {
    const j = JSON.parse(text) as { meals?: { date: string; recipe?: { name?: string } }[] };
    summary = (j.meals ?? []).map((m) => ({ date: m.date, name: m.recipe?.name ?? 'Tandoor-Rezept' }));
  } catch {
    /* noch kein gültiges JSON */
  }
  const STATUS = { created: 'Neue Woche, wird angelegt.', replaced: 'Ersetzt die vorhandene Woche. Die alte Fassung bleibt als Version erhalten.', unchanged: 'Unverändert: Diese Fassung ist schon gespeichert.' };

  return (
    <section class="import">
      <h1>Plan importieren</h1>
      <p class="muted">Rückfallweg: JSON einfügen oder als Datei laden, prüfen, dann speichern.</p>
      <label class="field">
        <span>Import-Token</span>
        <input type="password" autocomplete="off" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span>Plan als JSON</span>
        <textarea rows={14} spellcheck={false} value={text} onInput={(e) => { setText((e.target as HTMLTextAreaElement).value); setOutcome(null); setPreviewed(null); }} placeholder='{ "schemaVersion": 1, "weekStart": "2027-01-04", … }' />
      </label>
      <div class="actions">
        <label class="btn">
          Datei wählen
          <input type="file" accept="application/json,.json" onChange={onFile} hidden />
        </label>
        <button class="btn" disabled={busy || !text.trim()} onClick={() => void run(true)}>Prüfen</button>
        <button class="btn btn--primary" disabled={busy || previewed !== text} onClick={() => void run(false)}>Speichern</button>
      </div>
      {parseError && <p class="msg msg--err" role="alert">{parseError}</p>}
      {outcome && !outcome.ok && (
        <div class="msg msg--err" role="alert">
          <strong>{outcome.status === 422 ? 'Der Plan ist nicht gültig:' : outcome.message}</strong>
          {outcome.issues && (
            <ul>
              {outcome.issues.map((i) => (
                <li key={i.path + i.message}><code>{i.path}</code> {i.message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {outcome?.ok && outcome.result && (
        <div class="msg msg--ok" role="status">
          <strong>{outcome.result.dryRun ? 'Vorschau:' : 'Gespeichert:'}</strong> {weekTitle(outcome.result.weekStart)}, {outcome.result.meals} Gerichte, Version {outcome.result.version}.{' '}
          {outcome.result.dryRun ? STATUS[outcome.result.status] : <a href="#/">Zur Woche</a>}
        </div>
      )}
      {summary.length > 0 && outcome?.ok && outcome.result?.dryRun && (
        <ul class="preview">
          {summary.map((s) => (
            <li key={s.date}><strong>{weekdayShort(s.date)} {Number(s.date.slice(8))}.</strong> {s.name}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

const SYNC_TEXT: Record<string, string> = { pending: 'wartet', failed: 'fehlgeschlagen', planned: 'noch nicht geschrieben (Trockenlauf)' };

/** Zeigt, ob Rezepte noch nach Tandoor übertragen werden müssen. Nichts, wenn alles erledigt oder die Anbindung aus ist. */
export function TandoorStatus({ data }: { data: ApiPlan }) {
  if (!data.tandoor?.enabled) return null;
  const open = Object.values(data.state).filter((s) => s.sync !== 'synced');
  if (open.length === 0) return <p class="muted tandoor-status" data-testid="tandoor-status">Tandoor: alle Rezepte übertragen ✓</p>;
  const kinds = [...new Set(open.map((s) => SYNC_TEXT[s.sync ?? 'pending'] ?? 'wartet'))].join(', ');
  return (
    <p class="note tandoor-status" data-testid="tandoor-status" role="status">
      Tandoor: {open.length} {open.length === 1 ? 'Gericht' : 'Gerichte'} noch nicht übertragen ({kinds}). Die App funktioniert trotzdem; die Übertragung wird wiederholt.
    </p>
  );
}

const REASON: Record<string, string> = { on_list: 'steht schon auf der Liste', sent: 'wurde schon gesendet', unknown: 'unbekannter Artikel' };

/** Senden an Bring!: erst Vorschau mit Abwahl, dann bewusst abschicken. Nie automatisch. */
function BringPanel({ weekStart }: { weekStart: string }) {
  const [pv, setPv] = useState<ShoppingPreview | null>(null);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<SendOutcome | null>(null);

  const refresh = async () => {
    const p = await loadShoppingPreview(weekStart);
    setPv(p);
    if (p) setPick(new Set(p.items.filter((i) => i.status === 'new').map((i) => i.name)));
  };
  useEffect(() => {
    void loadShoppingPreview(weekStart).then(setPv);
  }, [weekStart]);

  if (!pv?.enabled) return null;
  const toggle = (n: string) =>
    setPick((s) => {
      const x = new Set(s);
      if (x.has(n)) x.delete(n);
      else x.add(n);
      return x;
    });

  const send = async () => {
    setBusy(true);
    const o = await sendToBring(weekStart, [...pick]);
    setBusy(false);
    setOut(o);
    if (o.ok) await refresh();
  };

  return (
    <section class="bring" aria-label="An Bring! senden">
      {!open ? (
        <button
          class="btn btn--primary"
          onClick={async () => {
            setOut(null);
            await refresh();
            setOpen(true);
          }}
        >
          An Bring! senden
        </button>
      ) : (
        <div class="bring__box">
          <h2>An Bring! senden</h2>
          {!pv.write && <p class="note" role="note">Probelauf: Es wird nichts an Bring! gesendet.</p>}
          {pv.listError && <p class="msg msg--err" role="alert">Die Bring!-Liste ist gerade nicht lesbar ({pv.listError}). Senden ist gesperrt.</p>}
          <ul class="checklist">
            {pv.items.map((i) => (
              <li key={i.name}>
                <label class={i.status !== 'new' ? 'check check--done' : 'check'}>
                  <input type="checkbox" disabled={i.status !== 'new' || !!pv.listError} checked={pick.has(i.name)} onChange={() => toggle(i.name)} />
                  <span class="check__amount">{i.quantity ?? ''}</span>
                  <span class="check__text">
                    {i.name}
                    {i.status === 'on_list' && <em class="bring__tag"> steht schon auf der Liste{i.existing ? ` (${i.existing})` : ''}</em>}
                    {i.status === 'sent' && <em class="bring__tag"> schon gesendet</em>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div class="actions">
            <button class="btn btn--primary" disabled={busy || pick.size === 0 || !!pv.listError} onClick={() => void send()}>
              {pick.size} {pick.size === 1 ? 'Artikel' : 'Artikel'} senden
            </button>
            <button class="btn" onClick={() => setOpen(false)}>Schließen</button>
          </div>
          {out && !out.ok && <p class="msg msg--err" role="alert">{out.message}</p>}
          {out?.ok && (
            <div class="msg msg--ok" role="status">
              {out.dryRun ? 'Probelauf: ' : ''}{out.sent?.length ?? 0} Artikel {out.dryRun ? 'wären gesendet worden' : 'gesendet'}.
              {(out.skipped?.length ?? 0) > 0 && <> Übersprungen: {out.skipped!.map((s) => `${s.name} (${REASON[s.reason] ?? s.reason})`).join(', ')}.</>}
              {(out.failed?.length ?? 0) > 0 && <> Fehlgeschlagen: {out.failed!.map((f) => f.name).join(', ')}.</>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

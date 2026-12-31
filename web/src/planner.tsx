import { useEffect, useState } from 'preact/hooks';
import { weekStartOf } from '../../src/domain/dates';
import { isRecipeRef, type RecipeFull, type WeekPlan } from '../../src/domain/types';
import { loadWeek } from './api';
import { addDays, formatAmount, longDate, weekdayName, weekTitle } from './util';
import { DietBadge } from './views';
import { RATING_LABEL } from './api';

export interface MealInfo {
  date: string;
  reused: boolean;
  why: string;
  rating: string | null;
  timesCooked: number;
}
interface Proposal {
  plan: WeekPlan;
  info: MealInfo[];
}
interface PlannerInfo {
  available: boolean;
  preferences: { id: number; text: string }[];
}
interface DayInput {
  date: string;
  on: boolean;
  adults: number;
  children: number;
  maxMinutes: number | null;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const r = await fetch(url, { method, headers: body !== undefined ? { 'content-type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const j = (await r.json().catch(() => ({}))) as { message?: string };
    return r.ok ? { ok: true, data: j as T } : { ok: false, message: j.message ?? `Fehler ${r.status}` };
  } catch {
    return { ok: false, message: 'Server nicht erreichbar.' };
  }
}

const PEOPLE_KEY = 'wochenplaner:planen:personen';
/** Zuletzt gewählte Kochzeit je Wochentag, Index 0 = Montag */
const TIME_KEY = 'wochenplaner:planen:kochzeit';
/** „viel“ hat keine Obergrenze und ist der Standard */
const TIME_OPTIONS = [{ minutes: 20, label: 'wenig (bis 20 Min.)' }, { minutes: 40, label: 'mittel (bis 40 Min.)' }];

function savedTimes(): (number | null)[] {
  try {
    const v = JSON.parse(localStorage.getItem(TIME_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.map((n) => (TIME_OPTIONS.some((o) => o.minutes === n) ? (n as number) : null)) : [];
  } catch {
    return [];
  }
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <span class="stepper" role="group" aria-label={label}>
      <button class="btn btn--small" aria-label={`${label} weniger`} onClick={() => onChange(Math.max(0, value - 1))}>−</button>
      <output aria-label={label}>{value}</output>
      <button class="btn btn--small" aria-label={`${label} mehr`} onClick={() => onChange(Math.min(30, value + 1))}>+</button>
    </span>
  );
}

function Details({ r }: { r: RecipeFull }) {
  const stepOf = (i: number) => r.ingredients.filter((g) => (g.step ?? 1) === i + 1);
  return (
    <div class="plan-details">
      {r.variant && <p class="variant"><strong>Varianten:</strong> {r.variant}</p>}
      <ol>
        {r.steps.map((s, i) => (
          <li key={i}>
            {s}
            {stepOf(i).length > 0 && (
              <span class="muted"> · {stepOf(i).map((g) => [g.amount != null ? formatAmount(g.amount) : '', g.unit, g.name].filter(Boolean).join(' ')).join(', ')}</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function MealCard(props: { plan: WeekPlan; info?: MealInfo; date: string; busy: boolean; onSwap?: (date: string, reason: string, remember: boolean) => void }) {
  const m = props.plan.meals.find((x) => x.date === props.date)!;
  const r = isRecipeRef(m.recipe) ? null : m.recipe;
  const [open, setOpen] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [reason, setReason] = useState('');
  const [remember, setRemember] = useState(false);
  const info = props.info;
  return (
    <li class="plan-card" data-testid="plan-card">
      <div class="plan-card__head">
        <span class="plan-card__day">{weekdayName(m.date)}, {longDate(m.date)}</span>
        {m.eaters && <span class="badge">👪 {m.eaters.adults + m.eaters.children}</span>}
      </div>
      <h3 class="plan-card__name">{r ? r.name : `Tandoor-Rezept ${isRecipeRef(m.recipe) ? m.recipe.tandoorRecipeId : ''}`}</h3>
      <div class="chips">
        {r && <DietBadge diet={r.diet} />}
        {r?.totalMinutes ? <span class="badge">⏱ {r.totalMinutes} Min.</span> : m.maxMinutes ? <span class="badge badge--warn">⏱ Zeit unbekannt</span> : null}
        {info && (info.reused ? (
          <span class="badge badge--veg">★ Bekannt{info.rating ? ` · ${RATING_LABEL[info.rating]?.icon ?? ''} ${RATING_LABEL[info.rating]?.label ?? ''}` : ''}{info.timesCooked ? ` · ${info.timesCooked}× gekocht` : ''}</span>
        ) : (
          <span class="badge badge--warn">Neu</span>
        ))}
      </div>
      {info?.why && <p class="muted">{info.why}</p>}
      <div class="actions">
        {r && <button class="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Rezept ausblenden' : 'Rezept ansehen'}</button>}
        {props.onSwap && <button class="btn" disabled={props.busy} onClick={() => setSwapping(!swapping)}>Gefällt nicht – tauschen</button>}
      </div>
      {open && r && <Details r={r} />}
      {swapping && props.onSwap && (
        <div class="swap" role="group" aria-label="Tauschen">
          <label class="feedback__note">
            <span>Was passt nicht? (optional, hilft bei der Auswahl)</span>
            <textarea rows={2} maxLength={500} value={reason} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} placeholder="z. B. zu aufwendig, Kinder mögen keine Pilze" />
          </label>
          <label class="check"><input type="checkbox" checked={remember} onChange={() => setRemember(!remember)} /><span class="check__text">Als feste Vorliebe merken</span></label>
          <div class="actions">
            <button class="btn btn--primary" disabled={props.busy} onClick={() => props.onSwap!(props.date, reason, remember)}>{props.busy ? 'Suche …' : 'Anderes Gericht vorschlagen'}</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Preview(props: { proposal: Proposal; existing: boolean; busy: boolean; error: string; onSwap?: (d: string, reason: string, remember: boolean) => void; onAccept: () => void; onDiscard: () => void; acceptLabel?: string }) {
  const { plan, info } = props.proposal;
  return (
    <section class="proposal" data-testid="proposal" aria-labelledby="vorschlag">
      <h2 id="vorschlag">Vorschlag für {weekTitle(plan.weekStart)}</h2>
      {props.existing && <p class="note">Für diese Woche gibt es schon einen Plan. Übernehmen ersetzt ihn; die alte Fassung bleibt als Version gespeichert, Bewertungen unveränderter Gerichte bleiben erhalten.</p>}
      <ol class="plan-list">
        {plan.meals.map((m) => <MealCard key={m.date} plan={plan} date={m.date} info={info.find((i) => i.date === m.date)} busy={props.busy} onSwap={props.onSwap} />)}
      </ol>
      {props.error && <p class="note" role="alert">{props.error}</p>}
      <div class="actions">
        <button class="btn btn--primary btn--xl" disabled={props.busy} onClick={props.onAccept}>{props.acceptLabel ?? 'Übernehmen'}</button>
        <button class="btn" disabled={props.busy} onClick={props.onDiscard}>Verwerfen</button>
      </div>
    </section>
  );
}

export function PlannerView({ today }: { today: string }) {
  const [pi, setPi] = useState<PlannerInfo | null | undefined>(undefined);
  const [weeks, setWeeks] = useState<string[]>([]);
  const [weekStart, setWeekStart] = useState(addDays(weekStartOf(today), 7));
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(PEOPLE_KEY) ?? 'null') as { adults: number; children: number } | null;
    } catch {
      return null;
    }
  })();
  const mkDays = (ws: string): DayInput[] => {
    const times = savedTimes();
    return Array.from({ length: 7 }, (_, i) => ({ date: addDays(ws, i), on: i < 5, adults: saved?.adults ?? 2, children: saved?.children ?? 2, maxMinutes: times[i] ?? null }));
  };
  const [days, setDays] = useState<DayInput[]>(() => mkDays(weekStart));
  const [wishes, setWishes] = useState('');
  const [mix, setMix] = useState<'known' | 'balanced' | 'new'>('balanced');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);

  useEffect(() => {
    void call<PlannerInfo>('GET', '/api/planner').then((r) => setPi(r.ok ? r.data : null));
    void call<{ weeks: string[] }>('GET', '/api/plans').then((r) => r.ok && setWeeks(r.data.weeks));
  }, []);

  const setWeek = (ws: string) => {
    setWeekStart(ws);
    setDays((d) => mkDays(ws).map((n, i) => ({ ...n, on: d[i]!.on, adults: d[i]!.adults, children: d[i]!.children, maxMinutes: d[i]!.maxMinutes })));
  };
  const patch = (i: number, p: Partial<DayInput>) => setDays((d) => d.map((x, j) => (j === i ? { ...x, ...p } : x)));

  async function propose() {
    setError('');
    const chosen = days.filter((d) => d.on);
    if (chosen.length === 0) return setError('Bitte mindestens einen Tag auswählen.');
    if (chosen.some((d) => d.adults + d.children < 1)) return setError('An jedem gewählten Tag muss mindestens eine Person essen.');
    try {
      localStorage.setItem(PEOPLE_KEY, JSON.stringify({ adults: chosen[0]!.adults, children: chosen[0]!.children }));
      const times = savedTimes();
      localStorage.setItem(TIME_KEY, JSON.stringify(days.map((d, i) => (d.on ? d.maxMinutes : (times[i] ?? null)))));
    } catch {
      /* egal */
    }
    setBusy(true);
    const r = await call<Proposal>('POST', '/api/planner/propose', { weekStart, days: chosen.map(({ date, adults, children, maxMinutes }) => ({ date, adults, children, ...(maxMinutes ? { maxMinutes } : {}) })), wishes, mix });
    setBusy(false);
    if (r.ok) setProposal(r.data);
    else setError(r.message);
  }

  async function swap(date: string, reason: string, remember: boolean) {
    if (!proposal) return;
    setError('');
    setBusy(true);
    const r = await call<Proposal>('POST', '/api/planner/swap', { plan: proposal.plan, date, reason, remember });
    setBusy(false);
    if (r.ok) setProposal(r.data);
    else setError(r.message);
  }

  async function accept() {
    if (!proposal) return;
    setBusy(true);
    const r = await call<{ weekStart: string }>('POST', '/api/planner/accept', { plan: proposal.plan });
    setBusy(false);
    if (r.ok) location.hash = `#/woche/${r.data.weekStart}`;
    else setError(r.message);
  }

  if (pi === undefined) return <p class="loading" role="status">Lade …</p>;
  if (!pi?.available) {
    return (
      <div class="empty">
        <h1>Planen</h1>
        <p class="note">Die Planung ist noch nicht eingerichtet. Trage in der <code>.env</code> einen <code>GEMINI_API_KEY</code> ein und starte den Server neu (Anleitung: <code>docs/gemini-einrichten.md</code>).</p>
      </div>
    );
  }
  if (proposal) {
    return (
      <Preview proposal={proposal} existing={weeks.includes(proposal.plan.weekStart)} busy={busy} error={error} onSwap={swap} onAccept={accept} onDiscard={() => { setProposal(null); setError(''); }} />
    );
  }
  return (
    <div class="planner" data-testid="planner">
      <h1>Woche planen</h1>
      <div class="week__head">
        <button class="btn btn--icon" aria-label="Vorherige Woche" onClick={() => setWeek(addDays(weekStart, -7))}>‹</button>
        <h2 class="week__title">{weekTitle(weekStart)}{weeks.includes(weekStart) && <small> · schon geplant</small>}</h2>
        <button class="btn btn--icon" aria-label="Nächste Woche" onClick={() => setWeek(addDays(weekStart, 7))}>›</button>
      </div>
      <h2>Wer isst wann mit?</h2>
      <ul class="plan-days">
        {days.map((d, i) => (
          <li key={d.date} class={`plan-day${d.on ? '' : ' plan-day--off'}`}>
            <label class="check plan-day__on">
              <input type="checkbox" checked={d.on} onChange={() => patch(i, { on: !d.on })} />
              <span class="check__text">{weekdayName(d.date)} {Number(d.date.slice(8))}.</span>
            </label>
            {d.on ? (
              <span class="plan-day__people">
                <span>Erwachsene <Stepper label={`Erwachsene am ${weekdayName(d.date)}`} value={d.adults} onChange={(n) => patch(i, { adults: n })} /></span>
                <span>Kinder <Stepper label={`Kinder am ${weekdayName(d.date)}`} value={d.children} onChange={(n) => patch(i, { children: n })} /></span>
                <label class="plan-day__time">Kochzeit{' '}
                  <select aria-label={`Kochzeit am ${weekdayName(d.date)}`} value={String(d.maxMinutes ?? '')} onChange={(e) => patch(i, { maxMinutes: Number((e.target as HTMLSelectElement).value) || null })}>
                    {TIME_OPTIONS.map((o) => <option key={o.minutes} value={String(o.minutes)}>{o.label}</option>)}
                    <option value="">viel (mehr Zeit)</option>
                  </select>
                </label>
              </span>
            ) : (
              <span class="muted">kein Essen</span>
            )}
          </li>
        ))}
      </ul>
      <label class="feedback__note">
        <span>Wünsche für diese Woche (optional)</span>
        <textarea rows={3} maxLength={1000} value={wishes} onInput={(e) => setWishes((e.target as HTMLTextAreaElement).value)} placeholder="z. B. Dienstag etwas Schnelles, einmal Fisch, Reste vom Wochenende verwerten" />
      </label>
      <div class="settings__grid">
        <label>Rezepte
          <select value={mix} onChange={(e) => setMix((e.target as HTMLSelectElement).value as typeof mix)}>
            <option value="balanced">Mischung aus bekannten und neuen</option>
            <option value="known">Möglichst bekannte, gut bewertete</option>
            <option value="new">Möglichst neue</option>
          </select>
        </label>
      </div>
      {error && <p class="note" role="alert">{error}</p>}
      <div class="actions">
        <button class="btn btn--primary btn--xl" disabled={busy} onClick={propose}>{busy ? 'Plane … (kann eine halbe Minute dauern)' : 'Plan vorschlagen'}</button>
      </div>
    </div>
  );
}

/** Gespeichertes Gericht tauschen: Grund nennen, Ersatz ansehen, übernehmen. */
export function SwapView({ weekStart, date }: { weekStart: string; date: string }) {
  const [plan, setPlan] = useState<WeekPlan | null | undefined>(undefined);
  const [available, setAvailable] = useState(true);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void loadWeek(weekStart).then((r) => setPlan(r.kind === 'plan' ? r.data.plan : null));
    void call<PlannerInfo>('GET', '/api/planner').then((r) => setAvailable(r.ok && r.data.available));
  }, [weekStart]);
  if (plan === undefined) return <p class="loading" role="status">Lade …</p>;
  if (!plan || !plan.meals.some((m) => m.date === date)) return <div class="empty"><h1>Kein Gericht an diesem Tag</h1><a class="btn btn--primary" href="#/">Zur Wochenübersicht</a></div>;
  if (!available) return <div class="empty"><h1>Tauschen</h1><p class="note">Die Planung ist nicht eingerichtet (GEMINI_API_KEY fehlt).</p></div>;

  const swap = async (d: string, reason: string, remember: boolean) => {
    setError('');
    setBusy(true);
    const r = await call<Proposal>('POST', '/api/planner/swap', { plan, date: d, reason, remember });
    setBusy(false);
    if (r.ok) setProposal(r.data);
    else setError(r.message);
  };
  const accept = async () => {
    setBusy(true);
    const r = await call<{ weekStart: string }>('POST', '/api/planner/accept', { plan: proposal!.plan });
    setBusy(false);
    if (r.ok) location.hash = `#/rezept/${date}`;
    else setError(r.message);
  };
  const current = proposal ?? { plan, info: [] };
  return (
    <div class="planner">
      <h1>Gericht tauschen</h1>
      {proposal && <p class="muted">Ersatz für {weekdayName(date)}. Übernehmen speichert eine neue Version der Woche; die übrigen Gerichte bleiben unverändert.</p>}
      <Preview
        proposal={{ plan: { ...current.plan, meals: current.plan.meals.filter((m) => m.date === date) }, info: current.info }}
        existing={false}
        busy={busy}
        error={error}
        onSwap={swap}
        onAccept={proposal ? accept : () => (location.hash = `#/rezept/${date}`)}
        onDiscard={() => (proposal ? setProposal(null) : (location.hash = `#/rezept/${date}`))}
        acceptLabel={proposal ? 'Übernehmen' : 'Abbrechen'}
      />
    </div>
  );
}

export function PreferencesPanel() {
  const [list, setList] = useState<{ id: number; text: string }[] | null>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    void call<{ preferences: { id: number; text: string }[] }>('GET', '/api/preferences').then((r) => r.ok && setList(r.data.preferences));
  }, []);
  const add = async () => {
    if (!text.trim()) return;
    const r = await call<{ preferences: { id: number; text: string }[] }>('POST', '/api/preferences', { text });
    if (r.ok) {
      setList(r.data.preferences);
      setText('');
    }
  };
  const del = async (id: number) => {
    const r = await call<{ preferences: { id: number; text: string }[] }>('DELETE', `/api/preferences/${id}`);
    if (r.ok) setList(r.data.preferences);
  };
  return (
    <section class="feedback" data-testid="preferences">
      <h2>Vorlieben und Abneigungen</h2>
      <p class="muted">Diese Hinweise fließen in jede Planung ein, z. B. „Kinder mögen keine Pilze“ oder „freitags gern Fisch“.</p>
      <ul class="plainlist">
        {(list ?? []).map((p) => (
          <li key={p.id} class="pref">
            <span>{p.text}</span>
            <button class="btn btn--small" aria-label={`„${p.text}“ löschen`} onClick={() => del(p.id)}>✕</button>
          </li>
        ))}
        {list?.length === 0 && <li class="muted">Noch nichts hinterlegt.</li>}
      </ul>
      <label class="feedback__note">
        <span>Neu hinzufügen</span>
        <input type="text" value={text} maxLength={300} onInput={(e) => setText((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
      </label>
      <div class="actions"><button class="btn" onClick={add}>Hinzufügen</button></div>
    </section>
  );
}

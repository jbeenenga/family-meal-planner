import { useEffect, useState } from 'preact/hooks';
import { isRecipeRef } from '../../src/domain/types';
import type { ApiPlan } from './api';
import { usePlanning } from './mode';
import { weekStartOf } from '../../src/domain/dates';
import { addDays, useMediaQuery, weekdayName, weekTitle } from './util';
import { DietBadge, recipeOf } from './views';
import { WeekNav } from './weeknav';

interface Person {
  name: string;
  color: string;
}
interface CalEvent {
  date: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  title: string;
  persons: string[];
  icon?: string;
  /** feste Farbe, z. B. die der Mülltonne */
  color?: string;
}
interface Birthday {
  date: string;
  name: string;
  age: number | null;
  deceased: boolean;
  memorial?: boolean;
}
export interface WeekCalendar {
  enabled: boolean;
  fetchedAt: string | null;
  errors: string[];
  people: Person[];
  events: CalEvent[];
  /** fehlt in älteren Offline-Ständen */
  birthdays?: Birthday[];
}

const CACHE = 'wochenplaner:kalender:';

async function loadCalendar(weekStart: string): Promise<{ data: WeekCalendar; offline: boolean } | null> {
  try {
    const r = await fetch(`/api/calendar/${weekStart}`);
    if (r.ok) {
      const data = (await r.json()) as WeekCalendar;
      try {
        localStorage.setItem(CACHE + weekStart, JSON.stringify(data));
      } catch {
        /* egal */
      }
      return { data, offline: false };
    }
  } catch {
    /* offline */
  }
  const raw = localStorage.getItem(CACHE + weekStart);
  return raw ? { data: JSON.parse(raw) as WeekCalendar, offline: true } : null;
}

function Event({ e, color }: { e: CalEvent; color?: string }) {
  return (
    <li class="evt" style={color || e.color ? { borderLeftColor: color ?? e.color } : undefined}>
      {e.start ? <small class="evt__time">{e.start}</small> : e.allDay ? <small class="evt__time">ganztägig</small> : null}
      <span class="evt__title">{e.icon && <span class="evt__icon" aria-hidden="true">{e.icon} </span>}{e.title}</span>
    </li>
  );
}

function Birthdays({ list }: { list: Birthday[] }) {
  return (
    <>
      {list.map((b) => (
        <span key={`${b.name}${b.memorial ? '-todestag' : ''}`} class={`wo__birthday${b.deceased ? ' wo__birthday--deceased' : ''}`}>
          {b.memorial ? <span role="img" aria-label="Todestag">{'🕯\u00a0'}</span> : <span aria-hidden="true">{b.deceased ? '' : '🎂\u00a0'}</span>}
          {b.deceased && !b.memorial && '†\u00a0'}{b.name}
          {b.age !== null && <small> ({b.age}{'\u00a0'}{b.age === 1 ? 'Jahr' : 'Jahre'})</small>}
        </span>
      ))}
    </>
  );
}

function Meal({ date, plan }: { date: string; plan: ApiPlan | null }) {
  const m = plan?.plan.meals.find((x) => x.date === date);
  if (!m) return <span class="muted">–</span>;
  const r = recipeOf(m, plan ?? undefined);
  return (
    <a class="wo__meal" href={`#/rezept/${date}`}>
      <strong>{r ? r.name : `Tandoor-Rezept ${isRecipeRef(m.recipe) ? m.recipe.tandoorRecipeId : ''}`}</strong>
      {r && <DietBadge diet={r.diet} compact />}
    </a>
  );
}

/** Schmale Bildschirme: Tage untereinander statt sieben Spalten. Leere Zeilen entfallen. */
function DayList({ days, today, plan, cal }: { days: string[]; today: string; plan: ApiPlan | null; cal: WeekCalendar | undefined }) {
  return (
    <ul class="wolist">
      {days.map((d) => {
        const events = (cal?.events ?? []).filter((e) => e.date === d);
        const groups = [
          ...(cal?.people ?? []).map((p) => ({ name: p.name, color: p.color as string | undefined, events: events.filter((e) => e.persons.includes(p.name)) })),
          { name: 'Familie', color: undefined, events: events.filter((e) => e.persons.length === 0) },
        ].filter((g) => g.events.length > 0);
        return (
          <li key={d} class={`wolist__day${d === today ? ' wolist__day--today' : d < today ? ' wo__past' : ''}`} aria-current={d === today ? 'date' : undefined}>
            <div class="wolist__head">
              <h2>{weekdayName(d)} <small>{Number(d.slice(8))}.</small></h2>
              <span class="wo__birthdays"><Birthdays list={cal?.birthdays?.filter((b) => b.date === d) ?? []} /></span>
            </div>
            <Meal date={d} plan={plan} />
            {groups.map((g) => (
              <div class="wolist__person" key={g.name}>
                <span class="wolist__name">{g.name}</span>
                <ul class="evts">{g.events.map((e, i) => <Event key={i} e={e} color={g.color} />)}</ul>
              </div>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

/** Überblick für die ganze Familie: je Tag das Essen und die Termine jeder Person. */
export function WeekOverview({ weekStart, today, plan }: { weekStart: string; today: string; plan: ApiPlan | null }) {
  const [cal, setCal] = useState<{ data: WeekCalendar; offline: boolean } | null | undefined>(undefined);
  useEffect(() => {
    setCal(undefined);
    let alive = true;
    const load = () => void loadCalendar(weekStart).then((c) => alive && setCal(c));
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [weekStart]);

  const planning = usePlanning();
  const narrow = useMediaQuery('(max-width: 600px)');
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const data = cal?.data;
  const people = data?.people ?? [];
  const events = data?.events ?? [];
  const family = events.filter((e) => e.persons.length === 0);
  const showFamily = family.length > 0 || people.length === 0;
  const prevHref = `#/uebersicht/${addDays(weekStart, -7)}`;
  const nextHref = `#/uebersicht/${addDays(weekStart, 7)}`;
  return (
    <div class="wo" data-testid="week-overview">
      <WeekNav prev={prevHref} next={nextHref} />
      {cal?.offline && <p class="note">Offline: Stand der letzten Anzeige.</p>}
      {data && !data.enabled && <p class="note">Der Kalender ist noch nicht eingerichtet (<code>CALENDAR_ICAL_URLS</code> in der <code>.env</code>). Hier erscheinen dann die Termine jeder Person; das Essen siehst du schon jetzt.</p>}
      {planning && data?.enabled && people.length === 0 && <p class="note">Lege unter <a href="#/einstellungen">Einstellungen</a> die Namen an, damit Termine wie „Jonas: Zahnarzt“ der Person zugeordnet werden.</p>}
      {data?.errors.map((m) => <p class="note" role="alert" key={m}>{m}. Es werden die zuletzt geladenen Termine gezeigt.</p>)}
      {narrow ? <DayList days={days} today={today} plan={plan} cal={data} /> : (
      <div class="wo__scroll">
        <table class="wo__table" role="table" style={{ '--rows': 1 + people.length + (showFamily ? 1 : 0) }}>
          <thead role="rowgroup">
            <tr role="row">
              <td role="cell" class="wo__corner" />
              {days.map((d) => (
                <th role="columnheader" scope="col" key={d} class={d === today ? 'wo__today' : d < today ? 'wo__past' : undefined} aria-current={d === today ? 'date' : undefined}>
                  <div class="wo__head">
                    <span class="wo__date">
                      <span class="wo__dayname">{weekdayName(d).slice(0, 2)}</span>
                      <span class="wo__daynum">{Number(d.slice(8))}.</span>
                    </span>
                    <span class="wo__birthdays">
                      <Birthdays list={data?.birthdays?.filter((b) => b.date === d) ?? []} />
                    </span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            <tr role="row">
              <th role="rowheader" scope="row" class="wo__rowhead">🍽 Essen</th>
              {days.map((d) => (
                <td role="cell" key={d} class={d === today ? 'wo__today' : d < today ? 'wo__past' : undefined}>
                  <Meal date={d} plan={plan} />
                </td>
              ))}
            </tr>
            {people.map((p) => (
              <tr role="row" key={p.name}>
                <th role="rowheader" scope="row" class="wo__rowhead" style={{ borderLeftColor: p.color }}>{p.name}</th>
                {days.map((d) => (
                  <td role="cell" key={d} class={d === today ? 'wo__today' : d < today ? 'wo__past' : undefined}>
                    <ul class="evts">
                      {events.filter((e) => e.date === d && e.persons.includes(p.name)).map((e, i) => <Event key={i} e={e} color={p.color} />)}
                    </ul>
                  </td>
                ))}
              </tr>
            ))}
            {showFamily && (
              <tr role="row">
                <th role="rowheader" scope="row" class="wo__rowhead">Familie</th>
                {days.map((d) => (
                  <td role="cell" key={d} class={d === today ? 'wo__today' : d < today ? 'wo__past' : undefined}>
                    <ul class="evts">
                      {events.filter((e) => e.date === d && e.persons.length === 0).map((e, i) => <Event key={i} e={e} />)}
                    </ul>
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}
      {!plan && <p class="muted">Für diese Woche gibt es noch keinen Essensplan. {planning && <a href="#/planen">Jetzt planen</a>}</p>}
      <div class="muted wo__stamp">
        <h1 class="wo__range">{weekTitle(weekStart)}</h1>
        {weekStart !== weekStartOf(today) && <a class="wo__current" href="#/uebersicht">Zur aktuellen Woche</a>}
        {data?.enabled && <span>{data.fetchedAt ? `Kalender zuletzt abgerufen: ${new Date(data.fetchedAt).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' })} Uhr` : 'Kalender wurde noch nicht abgerufen.'}</span>}
      </div>
    </div>
  );
}

interface CalendarInfo {
  enabled: boolean;
  /** Abfuhrtermine eingerichtet */
  waste?: boolean;
  people: Person[];
}

export function CalendarSettings() {
  const [info, setInfo] = useState<CalendarInfo | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    void fetch('/api/calendar-people').then((r) => (r.ok ? r.json() : null)).then(setInfo).catch(() => setInfo(null));
  }, []);
  if (info === undefined) return null;
  if (!info) return null;
  const save = async (people: Person[]) => {
    try {
      const r = await fetch('/api/calendar-people', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ people }) });
      if (!r.ok) throw new Error();
      setInfo((await r.json()) as CalendarInfo);
      setMsg('Gespeichert.');
    } catch {
      setMsg('Konnte nicht gespeichert werden.');
    }
  };
  const refresh = async () => {
    setMsg('Rufe Kalender ab …');
    const r = await fetch('/api/calendar/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
    setMsg(r?.ok ? 'Kalender aktualisiert.' : 'Abruf fehlgeschlagen.');
  };
  const people = info.people;
  return (
    <section class="feedback" data-testid="calendar-settings">
      <h2>Kalender: Personen</h2>
      {!info.enabled && <p class="note">Der Kalender ist nicht eingerichtet: Trage in der <code>.env</code> die geheime iCal-Adresse als <code>CALENDAR_ICAL_URLS</code> ein (siehe README) und starte neu.</p>}
      <p class="muted">Ein Termin „<strong>Jonas: Zahnarzt</strong>“ erscheint in der Zeile von Jonas am jeweiligen Tag mit dem Titel „Zahnarzt“ und der Uhrzeit. Mehrere Namen gehen mit Komma oder „und“. Alles ohne bekannten Namen landet unter „Familie“.</p>
      <ul class="plainlist">
        {people.map((p, i) => (
          <li key={p.name} class="pref">
            <span class="pref__name"><input type="color" aria-label={`Farbe für ${p.name}`} value={p.color} onChange={(e) => save(people.map((x, j) => (j === i ? { ...x, color: (e.target as HTMLInputElement).value } : x)))} /> {p.name}</span>
            <button class="btn btn--small" aria-label={`${p.name} entfernen`} onClick={() => save(people.filter((_, j) => j !== i))}>✕</button>
          </li>
        ))}
        {people.length === 0 && <li class="muted">Noch keine Namen.</li>}
      </ul>
      <label class="feedback__note">
        <span>Name hinzufügen (so wie im Termintitel vor dem Doppelpunkt)</span>
        <input type="text" value={name} maxLength={30} onInput={(e) => setName((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && (void save([...people, { name: name.trim(), color: '' }]), setName(''))} />
      </label>
      <div class="actions">
        <button class="btn" disabled={!name.trim()} onClick={() => { void save([...people, { name: name.trim(), color: '' }]); setName(''); }}>Hinzufügen</button>
        {(info.enabled || info.waste) && <button class="btn" onClick={refresh}>Kalender jetzt abrufen</button>}
      </div>
      <p class="muted" role="status">{msg}</p>
    </section>
  );
}

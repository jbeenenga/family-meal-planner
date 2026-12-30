import type { SettingsStore } from '../domain/settings.js';
import { addDays } from '../domain/dates.js';
import { expandIcs, type CalEvent } from './ics.js';
import { assign, PALETTE, type AssignedEvent, type Person } from './people.js';

interface Source {
  fetchedAt: string | null;
  events: CalEvent[];
  error: string | null;
}

export interface CalendarOptions {
  /** Geheime iCal-Adressen (Google: Kalender → Einstellungen → „Geheime Adresse im iCal-Format“) */
  urls: string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Wie viele Tage zurück/voraus gelesen werden */
  daysBack?: number;
  daysAhead?: number;
}

export interface WeekCalendar {
  enabled: boolean;
  fetchedAt: string | null;
  errors: string[];
  people: Person[];
  events: AssignedEvent[];
}

const KEY = 'calendar.cache';
const PEOPLE = 'calendar.people';

export class CalendarService {
  private readonly doFetch: typeof fetch;
  private lastRefresh = 0;

  constructor(
    private readonly settings: SettingsStore,
    private readonly o: CalendarOptions,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.doFetch = o.fetch ?? fetch;
  }

  people(): Person[] {
    const raw = this.settings.getJson<{ name: string; color?: string }[]>(PEOPLE) ?? [];
    return raw.map((p, i) => ({ name: p.name, color: p.color ?? PALETTE[i % PALETTE.length]! }));
  }

  setPeople(input: unknown): Person[] {
    const list = Array.isArray(input) ? input : [];
    const out: Person[] = [];
    for (const p of list.slice(0, 12)) {
      const name = typeof p?.name === 'string' ? p.name.trim().slice(0, 30) : '';
      if (!name || out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
      const color = typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : PALETTE[out.length % PALETTE.length]!;
      out.push({ name, color });
    }
    this.settings.setJson(PEOPLE, out);
    return out;
  }

  private cache(): Record<string, Source> {
    return this.settings.getJson<Record<string, Source>>(KEY) ?? {};
  }

  /** Ruft alle Kalender ab. Fehlgeschlagene behalten ihren letzten Stand. Mindestens 30 s Abstand, außer force. */
  async refresh(force = false): Promise<void> {
    const t = Date.now();
    if (!force && t - this.lastRefresh < 30_000) return;
    this.lastRefresh = t;
    const today = this.now().toISOString().slice(0, 10);
    const from = addDays(today, -(this.o.daysBack ?? 14));
    const to = addDays(today, this.o.daysAhead ?? 90);
    const cache = this.cache();
    const next: Record<string, Source> = {};
    for (const [i, raw] of this.o.urls.entries()) {
      const id = String(i);
      const prev = cache[id];
      try {
        const res = await this.doFetch(raw.replace(/^webcals?:\/\//i, 'https://'), { signal: AbortSignal.timeout(this.o.timeoutMs ?? 30_000), headers: { accept: 'text/calendar' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        next[id] = { fetchedAt: this.now().toISOString(), events: expandIcs(await res.text(), from, to), error: null };
      } catch (e) {
        // Fehlertext ohne Adresse: sie enthält das Geheimnis
        const why = e instanceof Error && /^HTTP \d+$/.test(e.message) ? e.message : e instanceof Error && e.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht lesbar oder nicht erreichbar';
        next[id] = { fetchedAt: prev?.fetchedAt ?? null, events: prev?.events ?? [], error: `Kalender ${i + 1}: ${why}` };
      }
    }
    this.settings.setJson(KEY, next);
  }

  forWeek(weekStart: string): WeekCalendar {
    const people = this.people();
    const weekEnd = addDays(weekStart, 6);
    const sources = Object.values(this.cache());
    const events = sources
      .flatMap((s) => s.events)
      .filter((e) => e.date >= weekStart && e.date <= weekEnd)
      .map((e) => assign(e, people))
      .sort((a, b) => a.date.localeCompare(b.date) || Number(!!b.allDay) - Number(!!a.allDay) || (a.start ?? '').localeCompare(b.start ?? ''));
    const fetched = sources.map((s) => s.fetchedAt).filter((x): x is string => !!x).sort();
    return { enabled: true, fetchedAt: fetched.at(-1) ?? null, errors: sources.map((s) => s.error).filter((x): x is string => !!x), people, events };
  }
}

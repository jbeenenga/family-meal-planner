import type { SettingsStore } from '../domain/settings.js';
import { addDays, todayInBerlin } from '../domain/dates.js';
import { expandIcs, type CalEvent } from './ics.js';
import { birthdayOf, isMemorialOnly, memorialsOn, type Birthday } from './birthdays.js';
import type { LlmPort } from '../llm/port.js';
import { assign, PALETTE, type AssignedEvent, type Person } from './people.js';

interface Source {
  fetchedAt: string | null;
  events: CalEvent[];
  error: string | null;
}

export interface CalendarOptions {
  /** Geheime iCal-Adressen (Google: Kalender → Einstellungen → „Geheime Adresse im iCal-Format“) */
  urls: string[];
  /** iCal-Adressen mit Geburtstagen; ihre Einträge erscheinen beim Wochentag, nicht bei den Terminen */
  birthdayUrls?: string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Größter akzeptierter Kalender-Download in Bytes */
  maxBytes?: number;
  /** Wie viele Tage zurück/voraus gelesen werden */
  daysBack?: number;
  daysAhead?: number;
  /** Sprachmodell, das je Terminname einmalig ein Emoji wählt; fehlt es, gibt es keine Icons */
  iconLlm?: LlmPort;
}

export interface WeekCalendar {
  enabled: boolean;
  fetchedAt: string | null;
  errors: string[];
  people: Person[];
  events: AssignedEvent[];
  birthdays: Birthday[];
}

const KEY = 'calendar.cache';
const PEOPLE = 'calendar.people';
const ICONS = 'calendar.icons';
/** Cache-Schlüssel der Geburtstagsquellen beginnen damit, die der Termine sind reine Zahlen */
const BIRTHDAY = 'b';

/** Für das Icon zählt nur der Titel; ein Präfix „Name: “ (auch unbekannter Namen) wird nie an Gemini gesendet. */
export const iconTitle = (title: string) => title.replace(/^[^:\n]{1,40}:\s+/, '');
export const iconKey = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ');
/** Genau ein Emoji, nichts sonst */
export const isEmoji = (s: unknown): s is string => typeof s === 'string' && s.length <= 14 && /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*$/u.test(s);

const MAX_BYTES = 20 * 1024 * 1024;

class TooLarge extends Error {}

/** Wie res.text(), bricht aber ab, sobald mehr als `max` Bytes ankommen (auch ohne Content-Length). */
async function readText(res: Response, max: number): Promise<string> {
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  // Der Abbruch per throw beendet den Stream und damit den Download
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw new TooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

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
  refresh(force = false): Promise<void> {
    if (this.inflight) return this.inflight; // parallele Abrufe zusammenlegen
    const t = Date.now();
    if (!force && t - this.lastRefresh < 30_000) return Promise.resolve();
    this.lastRefresh = t;
    this.inflight = this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private inflight: Promise<void> | null = null;
  private iconsRetryAt = 0;

  private async doRefresh(): Promise<void> {
    const today = todayInBerlin(this.now());
    const from = addDays(today, -(this.o.daysBack ?? 14));
    const to = addDays(today, this.o.daysAhead ?? 90);
    const cache = this.cache();
    const next: Record<string, Source> = {};
    const sources = [
      ...this.o.urls.map((raw, i) => ({ id: String(i), raw, label: `Kalender ${i + 1}`, from, to })),
      // Geburtstage kehren jährlich wieder und sind wenige: weiteres Fenster, damit auch Blättern sie zeigt
      ...(this.o.birthdayUrls ?? []).map((raw, i) => ({ id: `${BIRTHDAY}${i}`, raw, label: `Geburtstagskalender ${i + 1}`, from: addDays(today, -370), to: addDays(today, 740) })),
    ];
    for (const { id, raw, label, from, to } of sources) {
      const prev = cache[id];
      try {
        const res = await this.doFetch(raw.replace(/^webcals?:\/\//i, 'https://'), { signal: AbortSignal.timeout(this.o.timeoutMs ?? 30_000), headers: { accept: 'text/calendar' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        next[id] = { fetchedAt: this.now().toISOString(), events: expandIcs(await readText(res, this.o.maxBytes ?? MAX_BYTES), from, to), error: null };
      } catch (e) {
        // Fehlertext ohne Adresse: sie enthält das Geheimnis
        const why = e instanceof Error && /^HTTP \d+$/.test(e.message) ? e.message : e instanceof Error && e.name === 'TimeoutError' ? 'Zeitüberschreitung' : e instanceof TooLarge ? 'zu groß' : 'nicht lesbar oder nicht erreichbar';
        next[id] = { fetchedAt: prev?.fetchedAt ?? null, events: prev?.events ?? [], error: `${label}: ${why}` };
      }
    }
    this.settings.setJson(KEY, next);
    this.iconsRun = this.ensureIcons().catch(() => 0);
  }

  private iconsRun: Promise<unknown> = Promise.resolve();
  /** Wartet, bis die Icon-Abfrage nach dem letzten Abruf fertig ist (für Tests und den manuellen Abruf). */
  whenIconsDone(): Promise<unknown> {
    return this.iconsRun;
  }

  private iconsBusy = false;

  /** Fragt für neue Terminnamen (ohne Personenpräfix) einmalig Emojis ab. Fehler: beim nächsten Abruf erneut. */
  async ensureIcons(): Promise<number> {
    if (!this.o.iconLlm || this.iconsBusy || Date.now() < this.iconsRetryAt) return 0;
    this.iconsBusy = true;
    try {
      const known = this.settings.getJson<Record<string, string>>(ICONS) ?? {};
      const people = this.people();
      const today = todayInBerlin(this.now());
      const todo = new Map<string, string>();
      for (const [id, s] of Object.entries(this.cache())) {
        if (id.startsWith(BIRTHDAY)) continue; // Namen aus dem Geburtstagskalender gehen nie an das Sprachmodell
        for (const e of s.events) {
          if (e.date < today) continue;
          const t = iconTitle(assign(e, people).title);
          if (!(iconKey(t) in known) && !todo.has(iconKey(t))) todo.set(iconKey(t), t);
        }
      }
      const titles = [...todo.values()].slice(0, 40);
      if (titles.length === 0) return 0;
      const raw = (await this.o.iconLlm.generateJson({
        system: 'Du wählst zu Terminnamen eines Familienkalenders je genau ein passendes Emoji. Antworte ausschließlich mit JSON.',
        prompt: `Wähle für jeden Terminnamen genau ein Emoji (z. B. Zahnarzt → 🦷, THW → ⚙️, Schwimmen → 🏊, Geburtstag → 🎂). Passt nichts, nimm 📌.\nAntwortformat: {"icons": {"<Terminname genau wie angegeben>": "<Emoji>"}}\nTerminnamen:\n${titles.map((t) => `- ${t}`).join('\n')}`,
      })) as { icons?: Record<string, unknown> } | null;
      let added = 0;
      for (const t of titles) {
        const icon = raw?.icons?.[t] ?? Object.entries(raw?.icons ?? {}).find(([k]) => iconKey(k) === iconKey(t))?.[1];
        // Antwort ohne gültiges Emoji: 📌 merken, damit der Titel nicht bei jedem Abruf neu gefragt wird
        known[iconKey(t)] = isEmoji(icon) ? icon : '📌';
        added++;
      }
      this.settings.setJson(ICONS, known);
      return added;
    } catch (e) {
      this.iconsRetryAt = Date.now() + 3_600_000; // bei Fehlern (Limit, Ausfall) eine Stunde Pause
      throw e;
    } finally {
      this.iconsBusy = false;
    }
  }

  forWeek(weekStart: string): WeekCalendar {
    const people = this.people();
    const weekEnd = addDays(weekStart, 6);
    const icons = this.settings.getJson<Record<string, string>>(ICONS) ?? {};
    const cache = Object.entries(this.cache());
    const sources = cache.map(([, s]) => s);
    const inWeek = (e: CalEvent) => e.date >= weekStart && e.date <= weekEnd;
    const entries = cache.filter(([id]) => id.startsWith(BIRTHDAY)).flatMap(([, s]) => s.events);
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const birthdays = [...entries.filter((e) => inWeek(e) && !isMemorialOnly(e)).map(birthdayOf), ...memorialsOn(entries, days)]
      .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'de'));
    const events = cache
      .filter(([id]) => !id.startsWith(BIRTHDAY))
      .flatMap(([, s]) => s.events)
      .filter(inWeek)
      .map((e) => assign(e, people))
      .map((e) => ({ ...e, icon: icons[iconKey(iconTitle(e.title))] }))
      .sort((a, b) => a.date.localeCompare(b.date) || Number(!!b.allDay) - Number(!!a.allDay) || (a.start ?? '').localeCompare(b.start ?? ''));
    const fetched = sources.map((s) => s.fetchedAt).filter((x): x is string => !!x).sort();
    return { enabled: true, fetchedAt: fetched.at(-1) ?? null, errors: sources.map((s) => s.error).filter((x): x is string => !!x), people, events, birthdays };
  }
}

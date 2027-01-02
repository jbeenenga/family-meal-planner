import { createHash } from 'node:crypto';
import { fetchErrorText } from '../calendar/download.js';
import { addDays, todayInBerlin } from '../domain/dates.js';
import type { SettingsStore } from '../domain/settings.js';
import type { Pickup, WasteProvider } from './providers.js';

const KEY = 'waste.cache';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Ab diesem Monat wird zusätzlich das Folgejahr geholt */
const NEXT_YEAR_FROM_MONTH = 11;

interface Year {
  fetchedAt: string | null;
  pickups: Pickup[];
  error: string | null;
}

interface Cache {
  /** Hash von Provider und Adresse; die Adresse selbst wird nicht gespeichert */
  source: string;
  years: Record<string, Year>;
}

const STYLES: [RegExp, string, string][] = [
  [/bio|grün/i, '🌱', '#8d5a2b'],
  [/papier|pappe/i, '📦', '#1e6fd9'],
  [/verpack|gelb|wertstoff|leicht/i, '♻️', '#e6b800'],
  [/rest|haus/i, '🗑️', '#555b61'],
];

export function styleOf(title: string): { icon: string; color: string } {
  const [, icon, color] = STYLES.find(([re]) => re.test(title)) ?? [null, '🚮', '#888888'];
  return { icon, color };
}

export class WasteService {
  private readonly source: string;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly settings: SettingsStore,
    private readonly provider: WasteProvider,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.source = createHash('sha256').update(provider.key).digest('hex');
  }

  private cache(): Cache {
    const c = this.settings.getJson<Cache>(KEY);
    return c?.source === this.source ? c : { source: this.source, years: {} };
  }

  /** Lädt fällige Jahre (älter als 30 Tage oder noch nie geladen), mit `force` alle. */
  refresh(force = false): Promise<void> {
    this.inflight ??= this.doRefresh(force).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async doRefresh(force: boolean): Promise<void> {
    const today = todayInBerlin(this.now());
    const year = Number(today.slice(0, 4));
    const wanted = Number(today.slice(5, 7)) >= NEXT_YEAR_FROM_MONTH ? [year, year + 1] : [year];
    const cache = this.cache();
    for (const y of wanted) {
      const prev = cache.years[y];
      if (!force && prev?.fetchedAt && this.now().getTime() - Date.parse(prev.fetchedAt) < MAX_AGE_MS) continue;
      try {
        cache.years[y] = { fetchedAt: this.now().toISOString(), pickups: await this.provider.fetchYear(y), error: null };
      } catch (e) {
        // Das Folgejahr ist oft noch nicht veröffentlicht: kein Fehler, beim nächsten Takt erneut
        cache.years[y] = { fetchedAt: prev?.fetchedAt ?? null, pickups: prev?.pickups ?? [], error: y === year ? `Abfuhrtermine: ${fetchErrorText(e)}` : null };
      }
    }
    for (const y of Object.keys(cache.years)) if (Number(y) < year - 1) delete cache.years[y];
    this.settings.setJson(KEY, cache);
  }

  /** Abholungen der Woche im Format der Kalendertermine (ganztägig, ohne Person). */
  forWeek(weekStart: string) {
    const weekEnd = addDays(weekStart, 6);
    const years = Object.values(this.cache().years);
    const unique = new Map<string, Pickup>();
    for (const p of years.flatMap((y) => y.pickups)) if (p.date >= weekStart && p.date <= weekEnd) unique.set(`${p.date}|${p.title}`, p);
    const events = [...unique.values()]
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'de'))
      .map((p) => ({ uid: `waste-${p.date}-${p.title}`, date: p.date, start: null, end: null, allDay: true, title: p.title, persons: [] as string[], ...styleOf(p.title) }));
    return { events, errors: years.map((y) => y.error).filter((x): x is string => !!x) };
  }
}

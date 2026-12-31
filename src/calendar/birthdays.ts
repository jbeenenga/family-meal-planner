import type { CalEvent } from './ics.js';

export interface Birthday {
  date: string;
  name: string;
  /** Alter an diesem Tag; bei Verstorbenen das Alter, das sie erreicht hätten. null = Geburtsjahr unbekannt */
  age: number | null;
  deceased: boolean;
  /** true = Eintrag zum Todestag, nicht zum Geburtstag */
  memorial?: boolean;
}

// „Name (1999)“, „Name (*1999)“, „Name (*1910 +2022)“, „Name (*1910 +14.03.2022)“; statt „+“ geht auch „†“
const YEARS = /^(.*?)\s*\(\s*(?:\*?\s*(\d{4}))?\s*(?:[,;]?\s*[+†]\s*(?:(\d{1,2})\.(\d{1,2})\.)?(\d{4}))?\s*\)$/;

function parseTitle(raw: string) {
  const title = raw.trim();
  const [, name, born, day, month, died] = YEARS.exec(title) ?? [];
  if (!name || (!born && !died)) return { name: title, born: undefined, died: undefined, deathDay: undefined };
  const deathDay = day && month ? `${month.padStart(2, '0')}-${day.padStart(2, '0')}` : undefined;
  return { name, born, died, deathDay };
}

/** Liest Name, Geburts- und Todesjahr aus dem Termintitel. Ohne erkennbare Klammer bleibt der Titel der Name. */
export function birthdayOf(e: Pick<CalEvent, 'date' | 'title'>): Birthday {
  const { name, born, died } = parseTitle(e.title);
  const age = born ? Number(e.date.slice(0, 4)) - Number(born) : null;
  return { date: e.date, name, age: age !== null && age >= 0 ? age : null, deceased: !!died };
}

/** Termin, der nur für den Todestag angelegt ist (kein Geburtsjahr, Termin auf dem Todestag): kein Geburtstag. */
export function isMemorialOnly(e: Pick<CalEvent, 'date' | 'title'>): boolean {
  const { born, deathDay } = parseTitle(e.title);
  return !born && deathDay === e.date.slice(5);
}

/**
 * Todestage an den angegebenen Tagen, ab dem Jahr nach dem Tod. Sie stehen nicht als eigener Termin
 * im Kalender, sondern als volles Datum im Titel des Geburtstags; `entries` sind alle Geburtstagstermine.
 */
export function memorialsOn(entries: Pick<CalEvent, 'title'>[], days: string[]): Birthday[] {
  const out = new Map<string, Birthday>();
  for (const { title } of entries) {
    const { name, died, deathDay } = parseTitle(title);
    if (!died || !deathDay) continue;
    for (const date of days) {
      if (date.slice(5) === deathDay && date.slice(0, 4) > died) out.set(`${date}|${name}`, { date, name, age: null, deceased: true, memorial: true });
    }
  }
  return [...out.values()];
}

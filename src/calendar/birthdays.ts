import type { CalEvent } from './ics.js';

export interface Birthday {
  date: string;
  name: string;
  /** Alter an diesem Tag; bei Verstorbenen das Alter, das sie erreicht hätten. null = Geburtsjahr unbekannt */
  age: number | null;
  deceased: boolean;
}

// „Name (1999)“, „Name (*1999)“, „Name (*1910 +2022)“; statt „+“ geht auch „†“
const YEARS = /^(.*?)\s*\(\s*(?:\*?\s*(\d{4}))?\s*(?:[,;]?\s*[+†]\s*(\d{4}))?\s*\)$/;

/** Liest Name, Geburts- und Todesjahr aus dem Termintitel. Ohne erkennbare Klammer bleibt der Titel der Name. */
export function birthdayOf(e: Pick<CalEvent, 'date' | 'title'>): Birthday {
  const title = e.title.trim();
  const m = YEARS.exec(title);
  const [, name, born, died] = m ?? [];
  if (!name || (!born && !died)) return { date: e.date, name: title, age: null, deceased: false };
  const age = born ? Number(e.date.slice(0, 4)) - Number(born) : null;
  return { date: e.date, name, age: age !== null && age >= 0 ? age : null, deceased: !!died };
}

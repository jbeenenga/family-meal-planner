// Datumslogik ohne Zeitzonen-Fallen: Kalendertage werden als "YYYY-MM-DD" behandelt.
export const TIME_ZONE = 'Europe/Berlin';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDate(s: string): Date | null {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return formatDate(d) === s ? d : null;
}

export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, days: number): string {
  const d = parseDate(s);
  if (!d) throw new Error(`Ungültiges Datum: ${s}`);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDate(d);
}

/** 1 = Montag … 7 = Sonntag */
export function isoWeekday(s: string): number {
  const d = parseDate(s);
  if (!d) throw new Error(`Ungültiges Datum: ${s}`);
  return d.getUTCDay() === 0 ? 7 : d.getUTCDay();
}

export function weekStartOf(s: string): string {
  return addDays(s, 1 - isoWeekday(s));
}

/** Heutiges Kalenderdatum in Europe/Berlin. */
export function todayInBerlin(now: Date = new Date()): string {
  // Aus den Einzelteilen zusammensetzen: wie ein Locale das fertige Datum schreibt, unterscheidet sich je nach Browser
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => p.find((x) => x.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

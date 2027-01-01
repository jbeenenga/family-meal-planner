import { useEffect, useState } from 'preact/hooks';
import { addDays, isoWeekday, parseDate, todayInBerlin } from '../../src/domain/dates';

export { addDays, isoWeekday, todayInBerlin };

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

export const weekdayName = (date: string) => WEEKDAYS[isoWeekday(date) - 1]!;
export const weekdayShort = (date: string) => weekdayName(date).slice(0, 2);

export function longDate(date: string): string {
  const d = parseDate(date)!;
  return `${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`;
}

export function weekTitle(weekStart: string): string {
  const a = parseDate(weekStart)!;
  const b = parseDate(addDays(weekStart, 6))!;
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  return sameMonth
    ? `${a.getUTCDate()}. bis ${b.getUTCDate()}. ${MONTHS[b.getUTCMonth()]}`
    : `${longDate(weekStart)} bis ${longDate(addDays(weekStart, 6))}`;
}

/** Testhilfe: ?heute=YYYY-MM-DD überschreibt das heutige Datum. */
const override = new URLSearchParams(location.search).get('heute');
export const getToday = (): string => (override && parseDate(override) ? override : todayInBerlin());

/** Aktuelles Datum; wechselt um Mitternacht (Europe/Berlin) ohne Neuladen. */
export function useToday(): string {
  const [today, setToday] = useState(getToday());
  useEffect(() => {
    const check = () => setToday((t) => (getToday() !== t ? getToday() : t));
    const id = setInterval(check, 15_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}

/** Persistente Menge (z. B. abgehakte Zutaten). */
export function useCheckSet(storageKey: string): [Set<string>, (id: string) => void] {
  const read = () => {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem(storageKey) ?? '[]') as string[]);
    } catch {
      return new Set<string>();
    }
  };
  const [set, setSet] = useState<Set<string>>(read);
  useEffect(() => setSet(read()), [storageKey]);
  const toggle = (id: string) =>
    setSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      localStorage.setItem(storageKey, JSON.stringify([...next]));
      return next;
    });
  return [set, toggle];
}

export function formatAmount(n: number): string {
  const r = Math.round(n * 100) / 100;
  const frac: Record<number, string> = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
  const whole = Math.floor(r);
  const f = frac[Math.round((r - whole) * 100) / 100];
  if (f) return whole ? `${whole} ${f}` : f;
  return String(r).replace('.', ',');
}

export interface TimerHint {
  label: string;
  seconds: number;
}

/** Findet Zeitangaben in einem Schritt, z. B. "4 bis 5 min" oder "40 min". Startwert ist die untere Grenze. */
export function findTimers(step: string): TimerHint[] {
  const out: TimerHint[] = [];
  const re = /(\d+(?:,\d+)?)(?:\s*(?:bis|–|-)\s*(\d+(?:,\d+)?))?\s*(min(?:uten)?|Std\.?|Stunden?)\b/gi;
  for (const m of step.matchAll(re)) {
    const lo = parseFloat(m[1]!.replace(',', '.'));
    const unit = m[3]!.toLowerCase().startsWith('s') ? 3600 : 60;
    out.push({ label: m[2] ? `${m[1]}–${m[2]} ${m[3]}` : `${m[1]} ${m[3]}`, seconds: Math.round(lo * unit) });
  }
  return out;
}

/** Folgt einer CSS-Media-Query, auch beim Drehen des Geräts. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const f = () => setMatches(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return matches;
}

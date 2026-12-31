/** Einstellungen und Zeitplan der Diashow. Reine Logik, auch im Browser verwendet. */
export interface SlideshowSettings {
  enabled: boolean;
  /** Sekunden ohne Bedienung bis zum Start */
  idleSeconds: number;
  /** Sekunden je Bild */
  secondsPerImage: number;
  /** Wochentage, an denen sie laufen darf: 1 = Montag … 7 = Sonntag */
  days: number[];
  /** Uhrzeitfenster "HH:MM" (Europe/Berlin); von > bis = über Mitternacht */
  from: string;
  to: string;
  /** Immich-Album als Bildquelle; leer = Favoriten */
  albumId: string;
}

export const DEFAULT_SLIDESHOW: SlideshowSettings = {
  enabled: true,
  idleSeconds: 120,
  secondsPerImage: 12,
  days: [1, 2, 3, 4, 5, 6, 7],
  from: '06:00',
  to: '22:00',
  albumId: '',
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALBUM_ID = /^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i;

/** Prüft und begrenzt Eingaben; Unbrauchbares fällt auf den bisherigen Wert zurück. */
export function normalizeSlideshow(input: unknown, base: SlideshowSettings = DEFAULT_SLIDESHOW): SlideshowSettings {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const num = (v: unknown, min: number, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);
  const days = Array.isArray(i.days) ? [...new Set(i.days.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7))].sort() : base.days;
  return {
    enabled: typeof i.enabled === 'boolean' ? i.enabled : base.enabled,
    idleSeconds: num(i.idleSeconds, 3, 3600, base.idleSeconds),
    secondsPerImage: num(i.secondsPerImage, 3, 300, base.secondsPerImage),
    days,
    from: typeof i.from === 'string' && HHMM.test(i.from) ? i.from : base.from,
    to: typeof i.to === 'string' && HHMM.test(i.to) ? i.to : base.to,
    albumId: typeof i.albumId === 'string' && ALBUM_ID.test(i.albumId) ? i.albumId : base.albumId,
  };
}

const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function berlinParts(now: Date): { weekday: number; minutes: number } {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  return { weekday: WD[get('weekday')]!, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

/** Darf die Diashow zu diesem Zeitpunkt laufen? */
export function slideshowAllowedNow(s: SlideshowSettings, now: Date): boolean {
  if (!s.enabled) return false;
  const { weekday, minutes } = berlinParts(now);
  const from = toMin(s.from);
  const to = toMin(s.to);
  if (from === to) return s.days.includes(weekday);
  if (from < to) return s.days.includes(weekday) && minutes >= from && minutes < to;
  // über Mitternacht: abends zählt der heutige Tag, nach Mitternacht der Vortag
  if (minutes >= from) return s.days.includes(weekday);
  if (minutes < to) return s.days.includes(weekday === 1 ? 7 : weekday - 1);
  return false;
}

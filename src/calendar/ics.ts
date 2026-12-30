import ICAL from 'ical.js';

/** Ein Termin an einem Tag (mehrtägige Termine erscheinen an jedem Tag). */
export interface CalEvent {
  uid: string;
  /** YYYY-MM-DD in Europe/Berlin */
  date: string;
  /** HH:MM oder null (ganztägig bzw. Folgetag eines mehrtägigen Termins) */
  start: string | null;
  end: string | null;
  allDay: boolean;
  title: string;
}

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function berlin(d: Date): { date: string; time: string } {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateOf = (t: ICAL.Time) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

function addDay(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function parts(t: ICAL.Time): { date: string; time: string | null } {
  if (t.isDate) return { date: dateOf(t), time: null };
  // Ohne bekannte Zeitzone („floating“, z. B. TZID ohne VTIMEZONE) gilt die Uhrzeit als Berliner Ortszeit,
  // unabhängig von der Zeitzone des Prozesses (CI und Container laufen oft in UTC)
  if (t.zone?.tzid === 'floating') return { date: dateOf(t), time: `${pad(t.hour)}:${pad(t.minute)}` };
  const b = berlin(t.toJSDate());
  return { date: b.date, time: b.time };
}

/**
 * Liest eine iCal-Datei (Google-Kalender) und liefert die Termine zwischen `from` und `to` (einschließlich),
 * wiederkehrende Termine ausgeklappt, abgesagte weggelassen, Ausnahmen berücksichtigt.
 */
export function expandIcs(text: string, from: string, to: string, maxPerEvent = 800): CalEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    const id = String(tz.getFirstPropertyValue('tzid'));
    if (!ICAL.TimezoneService.has(id)) ICAL.TimezoneService.register(new ICAL.Timezone(tz));
  }
  const masters = new Map<string, ICAL.Component>();
  const exceptions = new Map<string, ICAL.Component[]>();
  const singles: ICAL.Component[] = [];
  for (const v of root.getAllSubcomponents('vevent')) {
    const uid = String(v.getFirstPropertyValue('uid') ?? '');
    if (v.hasProperty('recurrence-id')) exceptions.set(uid, [...(exceptions.get(uid) ?? []), v]);
    else if (v.hasProperty('rrule')) masters.set(uid, v);
    else singles.push(v);
  }
  const out: CalEvent[] = [];

  const emit = (uid: string, title: string, s: ICAL.Time, e: ICAL.Time | null) => {
    const a = parts(s);
    const b = e ? parts(e) : { date: a.date, time: null };
    let last = b.date;
    // Ende ist exklusiv: bei Ganztägigen oder Ende genau 00:00 gehört der Endtag nicht mehr dazu
    if (e && (s.isDate || b.time === '00:00') && last > a.date) last = addDay(last, -1);
    if (last < a.date) last = a.date;
    for (let d = a.date, i = 0; d <= last && i < 60; d = addDay(d, 1), i++) {
      if (d < from || d > to) continue;
      const first = d === a.date;
      const isLast = d === last;
      out.push({
        uid,
        date: d,
        start: first && a.time ? a.time : null,
        end: isLast && b.time && b.time !== '00:00' ? b.time : null,
        allDay: !a.time || !first,
        title,
      });
    }
  };

  const handle = (v: ICAL.Component) => {
    if (String(v.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') return;
    const ev = new ICAL.Event(v);
    emit(ev.uid, ev.summary || '(ohne Titel)', ev.startDate, ev.endDate);
  };
  for (const v of singles) handle(v);

  for (const [uid, v] of masters) {
    if (String(v.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') continue;
    const ev = new ICAL.Event(v);
    for (const x of exceptions.get(uid) ?? []) ev.relateException(new ICAL.Event(x));
    const it = ev.iterator();
    // Vorkommen vor dem Fenster zählen nicht gegen das Limit (nur gegen eine grobe Obergrenze), sonst verschwinden alte Serien
    for (let n = 0, inWindow = 0; n < 100_000 && inWindow < maxPerEvent; n++) {
      const next = it.next();
      if (!next) break;
      const det = ev.getOccurrenceDetails(next);
      const day = parts(det.startDate).date;
      if (day > to) break;
      if (day >= from) inWindow++;
      if (String(det.item.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') continue;
      emit(uid, det.item.summary || ev.summary || '(ohne Titel)', det.startDate, det.endDate);
    }
  }
  // Ausnahmen, deren Serie nicht (mehr) existiert, als Einzeltermine
  for (const [uid, list] of exceptions) if (!masters.has(uid)) for (const v of list) handle(v);

  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title, 'de'));
}

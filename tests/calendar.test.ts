import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assign } from '../src/calendar/people.js';
import { CalendarService } from '../src/calendar/service.js';
import { expandIcs } from '../src/calendar/ics.js';
import { birthdayOf, isMemorialOnly, memorialsOn } from '../src/calendar/birthdays.js';
import { SettingsStore } from '../src/domain/settings.js';

const ics = readFileSync(new URL('./fixtures/kalender.ics', import.meta.url), 'utf8');
const week = (from: string, to: string) => expandIcs(ics, from, to);

describe('iCal lesen', () => {
  const ev = week('2027-01-04', '2027-01-10');
  const by = (t: string) => ev.filter((e) => e.title === t);

  it('Termin mit Zeitzone Berlin', () => {
    expect(by('Jonas: Zahnarzt')).toEqual([expect.objectContaining({ date: '2027-01-04', start: '10:00', end: '11:00', allDay: false })]);
  });
  it('UTC-Zeit wird nach Berlin umgerechnet', () => {
    expect(by('Anna: Chor')[0]).toMatchObject({ date: '2027-01-05', start: '15:30' });
  });
  it('ganztägig ohne Uhrzeit', () => {
    expect(by('Mia: Ausflug Schule')).toEqual([expect.objectContaining({ date: '2027-01-06', start: null, allDay: true })]);
  });
  it('mehrtägig: an jedem Tag, Endtag exklusiv', () => {
    expect(by('Familie unterwegs').map((e) => e.date)).toEqual(['2027-01-07', '2027-01-08', '2027-01-09']);
  });
  it('wöchentlich wiederkehrend mit Ausnahme-Datum und verschobenem Termin', () => {
    const all = week('2027-01-01', '2027-02-07').filter((e) => e.title === 'Mia, Anna: Schwimmen');
    // Mo 4.1., (11.1. entfällt), 18.1. verschoben auf 18:00, 25.1.; danach UNTIL
    expect(all.map((e) => `${e.date} ${e.start}`)).toEqual(['2027-01-04 17:00', '2027-01-18 18:00', '2027-01-25 17:00']);
  });
  it('abgesagte Termine fehlen', () => {
    expect(ev.some((e) => e.title.includes('Abgesagt'))).toBe(false);
  });
  it('Sommerzeit stimmt', () => {
    expect(week('2027-07-05', '2027-07-11').find((e) => e.title.includes('Sommertermin'))).toMatchObject({ start: '08:00' });
  });
});

describe('Personen zuordnen', () => {
  const people = [{ name: 'Jonas', color: '#111111' }, { name: 'Anna', color: '#222222' }, { name: 'Mia', color: '#333333' }];
  const e = (title: string) => ({ uid: 'u', date: '2027-01-04', start: '10:00', end: null, allDay: false, title });
  it('Name vor dem Doppelpunkt, unabhängig von Groß-/Kleinschreibung', () => {
    expect(assign(e('jonas: Zahnarzt'), people)).toMatchObject({ persons: ['Jonas'], title: 'Zahnarzt' });
  });
  it('mehrere Namen', () => {
    expect(assign(e('Mia, Anna: Schwimmen'), people).persons).toEqual(['Mia', 'Anna']);
    expect(assign(e('Mia und Anna: Schwimmen'), people).persons).toEqual(['Mia', 'Anna']);
  });
  it('unbekannter Name oder kein Doppelpunkt: Familie, voller Titel', () => {
    expect(assign(e('Oma: Besuch'), people)).toMatchObject({ persons: [], title: 'Oma: Besuch' });
    expect(assign(e('Müllabfuhr'), people)).toMatchObject({ persons: [], title: 'Müllabfuhr' });
    expect(assign(e('Jonas, Oma: Essen'), people).persons).toEqual([]);
  });
  it('Uhrzeit im Titel stört nicht', () => {
    expect(assign(e('Anna: Arzt 10:30'), people)).toMatchObject({ persons: ['Anna'], title: 'Arzt 10:30' });
  });
});

describe('Kalender-Dienst', () => {
  const mk = (fetchImpl: typeof fetch) => {
    const settings = new SettingsStore();
    const svc = new CalendarService(settings, { urls: ['webcal://geheim.example/abc.ics'], fetch: fetchImpl }, () => new Date('2027-01-04T08:00:00Z'));
    svc.setPeople([{ name: 'Jonas' }, { name: 'Anna' }, { name: 'Mia', color: '#ff0000' }, { name: 'jonas' }]);
    return svc;
  };
  const ok = (async () => new Response(ics, { status: 200 })) as unknown as typeof fetch;

  it('zu großer Download wird abgebrochen, der letzte Stand bleibt', async () => {
    let body = ics;
    const settings = new SettingsStore();
    const fake = (async () => new Response(body)) as unknown as typeof fetch;
    const svc = new CalendarService(settings, { urls: ['https://geheim.example/abc.ics'], fetch: fake, maxBytes: Buffer.byteLength(ics) }, () => new Date('2027-01-04T08:00:00Z'));
    await svc.refresh(true);
    expect(svc.forWeek('2027-01-04').errors).toEqual([]);
    body = `${ics}x`;
    await svc.refresh(true);
    const w = svc.forWeek('2027-01-04');
    expect(w.errors).toEqual(['Kalender 1: zu groß']);
    expect(w.events.length).toBeGreaterThan(0);
  });

  it('lädt, ordnet zu und liefert die Woche; webcal wird zu https', async () => {
    let url = '';
    const svc = mk((async (u: string) => ((url = u), new Response(ics))) as unknown as typeof fetch);
    expect(svc.people().map((p) => p.name)).toEqual(['Jonas', 'Anna', 'Mia']);
    await svc.refresh(true);
    expect(url).toBe('https://geheim.example/abc.ics');
    const w = svc.forWeek('2027-01-04');
    expect(w.errors).toEqual([]);
    expect(w.events.find((e) => e.title === 'Zahnarzt')).toMatchObject({ persons: ['Jonas'], start: '10:00' });
    expect(w.events.find((e) => e.title === 'Familie unterwegs')!.persons).toEqual([]);
  });

  it('bei Fehlern bleibt der letzte Stand, die Fehlermeldung enthält die Adresse nicht', async () => {
    const svc = mk(ok);
    await svc.refresh(true);
    (svc as unknown as { doFetch: typeof fetch }).doFetch = (async () => {
      throw new Error('connect ECONNREFUSED https://geheim.example/abc.ics');
    }) as unknown as typeof fetch;
    await svc.refresh(true);
    const w = svc.forWeek('2027-01-04');
    expect(w.events.length).toBeGreaterThan(3);
    expect(w.errors).toEqual(['Kalender 1: nicht lesbar oder nicht erreichbar']);
    expect(JSON.stringify(w)).not.toContain('geheim');
  });

  it('HTTP-Fehler werden gemeldet', async () => {
    const svc = mk((async () => new Response('x', { status: 404 })) as unknown as typeof fetch);
    await svc.refresh(true);
    expect(svc.forWeek('2027-01-04').errors).toEqual(['Kalender 1: HTTP 404']);
  });
});

describe('Alte Serien', () => {
  it('täglicher Termin seit Jahren verschwindet nicht (Limit zählt nur im Fenster)', () => {
    const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:alt', 'DTSTART:20180101T070000Z', 'DTEND:20180101T073000Z', 'RRULE:FREQ=DAILY', 'SUMMARY:Tabletten', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const r = expandIcs(text, '2027-01-04', '2027-01-10');
    expect(r.map((e) => e.date)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10']);
  });
});

describe('Icons für Termine', () => {
  const mk = (llm: { generateJson: (r: { system: string; prompt: string }) => Promise<unknown> }) => {
    const settings = new SettingsStore();
    const svc = new CalendarService(
      settings,
      { urls: ['https://x.example/a.ics'], fetch: (async () => new Response(ics)) as unknown as typeof fetch, iconLlm: { model: 'fake', ...llm } },
      () => new Date('2027-01-04T08:00:00Z'),
    );
    svc.setPeople([{ name: 'Jonas' }, { name: 'Anna' }, { name: 'Mia' }]);
    return svc;
  };

  it('fragt neue Titel einmalig ab (ohne Personennamen), speichert und zeigt sie an', async () => {
    const prompts: string[] = [];
    const svc = mk({
      generateJson: async (r) => {
        prompts.push(r.prompt);
        return { icons: { Zahnarzt: '🦷', Chor: '🎤', Schwimmen: '🏊', 'Ausflug Schule': 'kein emoji', 'Familie unterwegs': '🚗' } };
      },
    });
    await svc.refresh(true);
    await svc.whenIconsDone();
    expect(svc.forWeek('2027-01-04').events.some((e) => e.icon)).toBe(true);
    expect(prompts[0]).toContain('- Zahnarzt');
    expect(prompts[0]).not.toContain('Jonas');
    const w = svc.forWeek('2027-01-04').events;
    expect(w.find((e) => e.title === 'Zahnarzt')!.icon).toBe('🦷');
    expect(w.find((e) => e.title === 'Ausflug Schule')!.icon).toBe('📌'); // ungültige Antwort: Standard-Icon, nicht erneut gefragt
    prompts.length = 0;
    await svc.ensureIcons();
    expect(prompts.filter((p) => p.includes('- Ausflug Schule') || p.includes('- Zahnarzt'))).toEqual([]);
  });

  it('Modellfehler stören den Kalender nicht und lösen eine Pause aus (keine Anfrage bei jedem Abruf)', async () => {
    let calls = 0;
    const svc = mk({ generateJson: async () => { calls++; throw new Error('503'); } });
    await svc.refresh(true);
    await svc.whenIconsDone();
    expect(calls).toBe(1);
    expect(svc.forWeek('2027-01-04').events.every((e) => !e.icon)).toBe(true);
    expect(svc.forWeek('2027-01-04').events.length).toBeGreaterThan(3);
    await svc.ensureIcons();
    expect(calls).toBe(1);
  });

  it('sendet nie den Teil vor dem Doppelpunkt, auch bei unbekannten Namen', async () => {
    const prompts: string[] = [];
    const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:o1', 'DTSTART:20270105T150000Z', 'DTEND:20270105T160000Z', 'SUMMARY:Oma: Kaffeetrinken', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const svc = new CalendarService(new SettingsStore(), { urls: ['https://x.example/a.ics'], fetch: (async () => new Response(text)) as unknown as typeof fetch, iconLlm: { model: 'f', generateJson: async (r) => { prompts.push(r.prompt); return { icons: { Kaffeetrinken: '☕' } }; } } }, () => new Date('2027-01-04T08:00:00Z'));
    await svc.refresh(true);
    await svc.whenIconsDone();
    expect(prompts[0]).toContain('- Kaffeetrinken');
    expect(prompts[0]).not.toContain('Oma');
    expect(svc.forWeek('2027-01-04').events[0]!.icon).toBe('☕');
  });
});

describe('Zeitzonen', () => {
  it('Uhrzeit ohne VTIMEZONE bleibt Berliner Ortszeit, egal in welcher Prozess-Zeitzone', () => {
    const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:z1', 'DTSTART;TZID=Europe/Berlin:20270106T100000', 'DTEND;TZID=Europe/Berlin:20270106T110000', 'SUMMARY:Zahnarzt', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:z2', 'DTSTART:20270106T090000Z', 'DTEND:20270106T100000Z', 'SUMMARY:UTC-Termin', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const r = expandIcs(text, '2027-01-06', '2027-01-06');
    expect(r.find((e) => e.title === 'Zahnarzt')!.start).toBe('10:00');
    expect(r.find((e) => e.title === 'UTC-Termin')!.start).toBe('10:00');
  });
});

describe('Geburtstage', () => {
  const b = (title: string) => birthdayOf({ date: '2027-01-06', title });

  it('liest Geburts- und Todesjahr aus dem Titel', () => {
    expect(b('Klaus (1999)')).toEqual({ date: '2027-01-06', name: 'Klaus', age: 28, deceased: false });
    expect(b('Klaus (*1999)')).toMatchObject({ name: 'Klaus', age: 28, deceased: false });
    expect(b('Klara (*1910 +2022)')).toMatchObject({ name: 'Klara', age: 117, deceased: true });
    expect(b('Klara (*1910, † 2022)')).toMatchObject({ name: 'Klara', age: 117, deceased: true });
    expect(b('Klara (+2022)')).toMatchObject({ name: 'Klara', age: null, deceased: true });
  });

  it('Todestag aus dem vollen Datum, ab dem Jahr nach dem Tod', () => {
    const entries = [{ title: 'Klara (*1910 +14.3.2022)' }, { title: 'Klara (*1910 +14.3.2022)' }, { title: 'Otto (*1920 +2001)' }];
    expect(b(entries[0]!.title)).toMatchObject({ name: 'Klara', age: 117, deceased: true });
    expect(memorialsOn(entries, ['2027-03-13', '2027-03-14'])).toEqual([{ date: '2027-03-14', name: 'Klara', age: null, deceased: true, memorial: true }]);
    expect(memorialsOn(entries, ['2022-03-14'])).toEqual([]);
  });

  it('nur Todestag bekannt: Termin auf dem Todestag zählt nicht als Geburtstag', () => {
    const only = (title: string, date: string) => isMemorialOnly({ title, date });
    expect(only('Klara (+14.03.2022)', '2027-03-14')).toBe(true);
    expect(only('Klara (+14.03.2022)', '2027-05-01')).toBe(false); // Termin am Geburtstag, Jahr unbekannt
    expect(only('Klara (*1910 +14.03.2022)', '2027-03-14')).toBe(false); // am selben Tag geboren
    expect(only('Klara (+2022)', '2027-03-14')).toBe(false);
  });

  it('ohne Jahr bleibt der Titel der Name', () => {
    for (const t of ['Oma Erna', 'Klaus (Nachbar)', '(1999)', 'Klaus ()']) expect(b(t)).toMatchObject({ name: t, age: null, deceased: false });
  });

  const yearly = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//DE
BEGIN:VEVENT
UID:k@test
DTSTART;VALUE=DATE:19990106
DTEND;VALUE=DATE:19990107
RRULE:FREQ=YEARLY
SUMMARY:Klaus (*1999)
END:VEVENT
END:VCALENDAR
`;

  it('eigene Quelle: nicht bei den Terminen, nie ans Sprachmodell, auch beim Blättern ins nächste Jahr', async () => {
    const prompts: string[] = [];
    const svc = new CalendarService(
      new SettingsStore(),
      {
        urls: [],
        birthdayUrls: ['https://geheim.example/geb.ics'],
        fetch: (async () => new Response(yearly)) as unknown as typeof fetch,
        iconLlm: { model: 'fake', generateJson: async (r: { prompt: string }) => (prompts.push(r.prompt), {}) },
      },
      () => new Date('2027-01-04T08:00:00Z'),
    );
    await svc.refresh(true);
    await svc.whenIconsDone();
    expect(prompts).toEqual([]);
    const w = svc.forWeek('2027-01-04');
    expect(w.events).toEqual([]);
    expect(w.birthdays).toEqual([{ date: '2027-01-06', name: 'Klaus', age: 28, deceased: false }]);
    expect(svc.forWeek('2028-01-03').birthdays).toMatchObject([{ date: '2028-01-06', age: 29 }]);
  });
});

import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { PlanService } from '../src/domain/planService.js';
import { SettingsStore } from '../src/domain/settings.js';
import { buildApp } from '../src/server/app.js';
import { openDb } from '../src/store/db.js';
import { createWasteProvider } from '../src/waste/providers.js';
import { styleOf, WasteService } from '../src/waste/service.js';

const ics = (...events: [string, string][]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap(([d, s], i) => ['BEGIN:VEVENT', `UID:${i}`, `DTSTART;VALUE=DATE:${d}`, `SUMMARY:${s}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');

const LINK = 'https://www.awg-bassum.de/abfuhrkalender.html?year=2026&city=Musterort&street=Musterstr.&slug=Musterstr.------Musterort&ical=1';

/** Beantwortet nur veröffentlichte Jahre, sonst HTTP 500 wie die AWG */
function setup(start: string, published: Record<string, string>, settings = new SettingsStore()) {
  const urls: string[] = [];
  const clock = { now: new Date(start) };
  const fake = (async (u: string) => {
    urls.push(u);
    const body = published[new URL(u).searchParams.get('year')!];
    return body ? new Response(body) : new Response('Fehler', { status: 500 });
  }) as unknown as typeof fetch;
  const svc = new WasteService(settings, createWasteProvider('awg-bassum', { url: LINK, fetch: fake })!, () => clock.now);
  const years = () => urls.splice(0).map((u) => new URL(u).searchParams.get('year'));
  return { svc, urls, years, clock };
}

const y2027 = ics(['20261214', 'Altpapier'], ['20270105', 'Bioabfall'], ['20271221', 'Restabfall']);

describe('Provider', () => {
  it('awg-bassum ersetzt das Jahr und behält Ort und Straße', async () => {
    const { svc, urls } = setup('2027-03-01T08:00:00Z', { 2027: y2027 });
    await svc.refresh();
    expect(urls).toEqual([LINK.replace('year=2026', 'year=2027')]);
  });

  it('ical ersetzt {year}; unbekannter Name liefert nichts', async () => {
    let url = '';
    const fake = (async (u: string) => ((url = u), new Response(ics(['20270105', 'Papier'])))) as unknown as typeof fetch;
    const p = createWasteProvider('ical', { url: 'webcal://abfuhr.example/{year}.ics', fetch: fake })!;
    expect(await p.fetchYear(2027)).toEqual([{ date: '2027-01-05', title: 'Papier' }]);
    expect(url).toBe('https://abfuhr.example/2027.ics');
    expect(createWasteProvider('toString', { url })).toBeUndefined();
    expect(loadConfig({}).wasteProvider).toBe('ical');
  });
});

describe('Abfuhr-Dienst', () => {
  it('liefert die Woche ganztägig mit Symbol und Farbe', async () => {
    const { svc } = setup('2027-01-04T08:00:00Z', { 2027: y2027 });
    await svc.refresh();
    expect(svc.forWeek('2027-01-04')).toMatchObject({ errors: [], events: [{ date: '2027-01-05', title: 'Bioabfall', allDay: true, persons: [], icon: '🌱' }] });
    expect(['Restabfall', 'Altpapier', 'Verpackungstonne', 'Schadstoffe'].map((t) => styleOf(t).icon)).toEqual(['🗑️', '📦', '♻️', '🚮']);
  });

  it('lädt nur einmal im Monat neu', async () => {
    const { svc, years, clock } = setup('2027-03-01T08:00:00Z', { 2027: y2027 });
    await svc.refresh();
    expect(years()).toEqual(['2027']);
    clock.now = new Date('2027-03-30T08:00:00Z');
    await svc.refresh();
    expect(years()).toEqual([]);
    clock.now = new Date('2027-04-01T08:00:00Z');
    await svc.refresh();
    expect(years()).toEqual(['2027']);
  });

  it('holt ab November das Folgejahr; solange es fehlt, ohne Fehlermeldung erneut', async () => {
    const published: Record<string, string> = { 2027: y2027 };
    const { svc, years, clock } = setup('2027-11-01T08:00:00Z', published);
    await svc.refresh();
    expect(years()).toEqual(['2027', '2028']);
    expect(svc.forWeek('2027-12-20').errors).toEqual([]);
    published['2028'] = ics(['20271221', 'Restabfall'], ['20280104', 'Bioabfall']);
    clock.now = new Date('2027-11-02T08:00:00Z');
    await svc.refresh();
    expect(years()).toEqual(['2028']);
    // Überlappender Dezember erscheint nur einmal, das neue Jahr ist schon da
    expect(svc.forWeek('2027-12-20').events).toHaveLength(1);
    expect(svc.forWeek('2028-01-03').events).toMatchObject([{ date: '2028-01-04' }]);
  });

  it('bei Fehlern bleibt der letzte Stand, die Meldung enthält die Adresse nicht', async () => {
    const published: Record<string, string> = { 2027: y2027 };
    const { svc } = setup('2027-01-04T08:00:00Z', published);
    await svc.refresh();
    delete published['2027'];
    await svc.refresh(true);
    const w = svc.forWeek('2027-01-04');
    expect(w.events).toHaveLength(1);
    expect(w.errors).toEqual(['Abfuhrtermine: HTTP 500']);
    expect(JSON.stringify(w)).not.toContain('Musterstr');
  });

  it('geänderte Adresse verwirft den alten Stand', async () => {
    const settings = new SettingsStore();
    const { svc } = setup('2027-01-04T08:00:00Z', { 2027: y2027 }, settings);
    await svc.refresh();
    const other = new WasteService(settings, createWasteProvider('ical', { url: 'https://abfuhr.example/x.ics' })!);
    expect(other.forWeek('2027-01-04').events).toEqual([]);
  });

  it('erscheint in /api/calendar auch ohne Google-Kalender', async () => {
    const { svc } = setup('2027-01-04T08:00:00Z', { 2027: y2027 });
    const app = buildApp({ config: loadConfig({}), service: new PlanService(openDb(':memory:')), waste: svc });
    expect((await app.inject({ method: 'POST', url: '/api/calendar/refresh', payload: {} })).statusCode).toBe(200);
    const res = (await app.inject('/api/calendar/2027-01-04')).json();
    expect(res).toMatchObject({ enabled: false, events: [{ title: 'Bioabfall' }] });
    await app.close();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { addDays, isoWeekday, todayInBerlin, weekStartOf } from '../src/domain/dates.js';

describe('Datumslogik', () => {
  it('addDays über den Jahreswechsel', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-04', -1)).toBe('2027-01-03');
  });

  it('Schaltjahr', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });

  it('Wochentag und Wochenstart (Montag)', () => {
    expect(isoWeekday('2027-01-04')).toBe(1);
    expect(isoWeekday('2027-01-10')).toBe(7);
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28'); // Freitag → Montag im Vorjahr
    expect(weekStartOf('2027-01-10')).toBe('2027-01-04');
  });

  it('heutiges Datum in Berlin: Mitternacht und Zeitumstellung', () => {
    // 23:30 UTC am 31.12. ist in Berlin (UTC+1) schon der 1.1.
    expect(todayInBerlin(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(todayInBerlin(new Date('2026-12-31T22:59:00Z'))).toBe('2026-12-31');
    // Sommerzeit (UTC+2)
    expect(todayInBerlin(new Date('2027-06-30T22:30:00Z'))).toBe('2027-07-01');
  });

  it('hängt nicht davon ab, wie das Locale ein Datum schreibt', () => {
    // Manche Browser schreiben en-CA als 12/31/2026
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype as unknown as { format: unknown }, 'format', 'get').mockReturnValue(() => '12/31/2026');
    expect(todayInBerlin(new Date('2026-12-31T12:00:00Z'))).toBe('2026-12-31');
    spy.mockRestore();
  });
});

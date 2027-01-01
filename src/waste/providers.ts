import { MAX_BYTES, readText } from '../calendar/download.js';
import { expandIcs } from '../calendar/ics.js';

/** Eine Abholung an einem Tag. */
export interface Pickup {
  /** YYYY-MM-DD */
  date: string;
  /** Abfallart, z. B. „Bioabfall“ */
  title: string;
}

/** Anbindung an ein Entsorgungsunternehmen. Neue Unternehmen: Interface erfüllen und unten eintragen. */
export interface WasteProvider {
  /** Kennzeichnet Provider samt Konfiguration; ändert sie sich, wird neu geladen */
  readonly key: string;
  /** Abholungen eines Jahres (gern mit etwas Überlappung). Wirft, wenn das Jahr (noch) nicht abrufbar ist. */
  fetchYear(year: number): Promise<Pickup[]>;
}

export interface ProviderOptions {
  url: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

function icalProvider(id: string, o: ProviderOptions, urlFor: (year: number) => string): WasteProvider {
  const doFetch = o.fetch ?? fetch;
  return {
    key: `${id} ${o.url}`,
    async fetchYear(year) {
      const res = await doFetch(urlFor(year).replace(/^webcals?:\/\//i, 'https://'), { signal: AbortSignal.timeout(o.timeoutMs ?? 30_000), headers: { accept: 'text/calendar' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Die Jahreskalender enthalten oft schon den Dezember davor
      const events = expandIcs(await readText(res, MAX_BYTES), `${year - 1}-12-01`, `${year + 1}-01-31`);
      if (events.length === 0) throw new Error('Kalender ohne Termine');
      return events.map(({ date, title }) => ({ date, title }));
    },
  };
}

const PROVIDERS: Record<string, (o: ProviderOptions) => WasteProvider> = {
  ical: (o) => icalProvider('ical', o, (year) => o.url.replace(/\{year\}|%7Byear%7D/gi, String(year))),
  // AWG Bassum: Der Link von der Webseite enthält Ort und Straße; nur das Jahr wechselt
  'awg-bassum': (o) =>
    icalProvider('awg-bassum', o, (year) => {
      const url = new URL(o.url);
      url.searchParams.set('year', String(year));
      url.searchParams.set('ical', '1');
      return url.toString();
    }),
};

export const WASTE_PROVIDERS = Object.keys(PROVIDERS);

export function createWasteProvider(name: string, options: ProviderOptions): WasteProvider | undefined {
  return Object.hasOwn(PROVIDERS, name) ? PROVIDERS[name]!(options) : undefined;
}

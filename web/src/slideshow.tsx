import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { setPlanning, usePlanning } from './mode';
import { PreferencesPanel } from './planner';
import { CalendarSettings } from './week';
import { applyTheme, storedTheme, type Theme } from './theme';
import { DEFAULT_SLIDESHOW, slideshowAllowedNow, type SlideshowSettings } from '../../src/domain/slideshow';

export interface SlideshowInfo {
  available: boolean;
  settings: SlideshowSettings;
}

export async function loadSlideshow(): Promise<SlideshowInfo | null> {
  try {
    const r = await fetch('/api/slideshow');
    return r.ok ? ((await r.json()) as SlideshowInfo) : null;
  } catch {
    return null;
  }
}

export async function saveSlideshow(patch: Partial<SlideshowSettings>): Promise<SlideshowInfo | null> {
  try {
    const r = await fetch('/api/slideshow', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    if (!r.ok) return null;
    const info = (await r.json()) as SlideshowInfo;
    window.dispatchEvent(new CustomEvent('slideshow-changed'));
    return info;
  } catch {
    return null;
  }
}

interface Album {
  id: string;
  name: string;
  count: number;
}

const ACTIVITY = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;

/** Zeigt nach Inaktivität Bilder aus Immich (Album oder Favoriten); ein Tipp beendet die Show. */
export function Slideshow({ blocked }: { blocked: boolean }) {
  const [info, setInfo] = useState<SlideshowInfo | null>(null);
  const [ids, setIds] = useState<string[] | null>(null);
  const [idx, setIdx] = useState(0);
  const last = useRef(Date.now());
  const starting = useRef(false);
  const infoRef = useRef(info);
  infoRef.current = info;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const idsRef = useRef(ids);
  idsRef.current = ids;

  useEffect(() => {
    let alive = true;
    const load = () => void loadSlideshow().then((i) => alive && i && setInfo(i));
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    window.addEventListener('slideshow-changed', load);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener('slideshow-changed', load);
    };
  }, []);

  useEffect(() => {
    const touch = () => {
      last.current = Date.now();
      if (idsRef.current) setIds(null);
    };
    for (const e of ACTIVITY) window.addEventListener(e, touch, { passive: true, capture: true });
    const start = () => {
      last.current = Date.now() - (infoRef.current?.settings.idleSeconds ?? 0) * 1000;
    };
    window.addEventListener('slideshow-start', start);
    const tick = setInterval(() => {
      const i = infoRef.current;
      if (!i?.available || idsRef.current || starting.current || blockedRef.current) return;
      const s = i.settings ?? DEFAULT_SLIDESHOW;
      if (!slideshowAllowedNow(s, new Date())) return;
      if (Date.now() - last.current < s.idleSeconds * 1000) return;
      starting.current = true;
      void fetch('/api/slideshow/images')
        .then((r) => (r.ok ? (r.json() as Promise<{ ids: string[] }>) : { ids: [] as string[] }))
        .catch(() => ({ ids: [] as string[] }))
        .then(({ ids: list }) => {
          starting.current = false;
          // Ohne Bilder: nach der nächsten Wartezeit erneut versuchen
          if (list.length === 0) last.current = Date.now();
          else {
            setIdx(0);
            setIds(list);
          }
        });
    }, 1000);
    return () => {
      for (const e of ACTIVITY) window.removeEventListener(e, touch, { capture: true });
      window.removeEventListener('slideshow-start', start);
      clearInterval(tick);
    };
  }, []);

  const per = (info?.settings.secondsPerImage ?? DEFAULT_SLIDESHOW.secondsPerImage) * 1000;
  useEffect(() => {
    if (!ids) return;
    const t = setInterval(() => setIdx((n) => n + 1), per);
    return () => clearInterval(t);
  }, [ids, per]);
  // Beginnt Bedienung (z. B. Timer startet) oder endet das Zeitfenster, stoppt die Show
  useEffect(() => {
    if (!ids) return;
    const t = setInterval(() => {
      if (blockedRef.current || !slideshowAllowedNow(infoRef.current?.settings ?? DEFAULT_SLIDESHOW, new Date())) setIds(null);
    }, 5000);
    return () => clearInterval(t);
  }, [ids]);

  if (!ids || ids.length === 0) return null;
  const cur = ids[idx % ids.length]!;
  const next = ids[(idx + 1) % ids.length]!;
  const time = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date());
  return (
    <div class="slideshow" role="presentation" data-testid="slideshow">
      <div key={cur} class="slideshow__slide">
        <img class="slideshow__bg" src={`/api/slideshow/asset/${cur}`} alt="" aria-hidden="true" />
        <img class="slideshow__img" src={`/api/slideshow/asset/${cur}`} alt="" />
      </div>
      <img class="slideshow__preload" src={`/api/slideshow/asset/${next}`} alt="" aria-hidden="true" />
      <span class="slideshow__clock">{time}</span>
      <span class="slideshow__hint">Zum Beenden tippen</span>
    </div>
  );
}

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

const THEMES: { value: Theme; label: string }[] = [
  { value: 'auto', label: '◐ Automatisch' },
  { value: 'light', label: '☀ Hell' },
  { value: 'dark', label: '☾ Dunkel' },
];

function ThemeSettings() {
  const [theme, setTheme] = useState(storedTheme);
  return (
    <section class="feedback">
      <h2>Darstellung</h2>
      <div class="rating" role="group" aria-label="Darstellung">
        {THEMES.map((t) => (
          <button key={t.value} class={`btn${theme === t.value ? ' is-on' : ''}`} aria-pressed={theme === t.value} onClick={() => { applyTheme(t.value); setTheme(t.value); }}>{t.label}</button>
        ))}
      </div>
    </section>
  );
}

function ModeSettings({ planning }: { planning: boolean }) {
  return (
    <section class="feedback">
      <h2>Modus</h2>
      <label class="check"><input type="checkbox" checked={planning} onChange={() => setPlanning(!planning)} /><span class="check__text">Planung aktiv</span></label>
      <p class="muted">Aus: nur anzeigen, damit nichts aus Versehen geändert wird. An: planen, bewerten, an Bring! senden und alle Einstellungen. Gilt nur für dieses Gerät.</p>
    </section>
  );
}

export function SettingsView() {
  const planning = usePlanning();
  const [info, setInfo] = useState<SlideshowInfo | null | undefined>(undefined);
  const [msg, setMsg] = useState('');
  // undefined = lädt noch, null = Abruf fehlgeschlagen
  const [albums, setAlbums] = useState<Album[] | null | undefined>(undefined);
  useEffect(() => {
    void loadSlideshow().then(setInfo);
  }, []);
  useEffect(() => {
    if (!info?.available) return;
    void fetch('/api/slideshow/albums')
      .then((r) => (r.ok ? (r.json() as Promise<{ albums: Album[] }>) : null))
      .then((r) => setAlbums(r?.albums ?? null))
      .catch(() => setAlbums(null));
  }, [info?.available]);
  const shell = (content: ComponentChildren) => (
    <div class="settings" data-testid="settings">
      <h1>Einstellungen</h1>
      <ModeSettings planning={planning} />
      <ThemeSettings />
      {content}
    </div>
  );
  if (!planning) return shell(null);
  if (info === undefined) return shell(<p class="loading" role="status">Lade Einstellungen …</p>);
  if (!info) return shell(<p class="note">Einstellungen konnten nicht geladen werden (Server nicht erreichbar?).</p>);
  const s = info.settings;
  const update = async (patch: Partial<SlideshowSettings>) => {
    const r = await saveSlideshow(patch);
    if (r) {
      setInfo(r);
      setMsg('Gespeichert.');
    } else setMsg('Konnte nicht gespeichert werden.');
  };
  const toggleDay = (d: number) => update({ days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d] });
  return shell(
    <>
      <section class="feedback">
        <h2>Diashow</h2>
        {!info.available && <p class="note">Immich ist nicht angebunden (IMMICH_ENABLED, IMMICH_URL und IMMICH_API_KEY in der .env). Die Einstellungen gelten, sobald es verbunden ist.</p>}
        <label class="check"><input type="checkbox" checked={s.enabled} onChange={() => update({ enabled: !s.enabled })} /><span class="check__text">Diashow mit Fotos aus Immich anzeigen</span></label>
        <div class="settings__grid">
          {info.available && (
            <label>Bilder aus
              <select value={s.albumId} onChange={(e) => update({ albumId: (e.target as HTMLSelectElement).value })}>
                <option value="" selected={!s.albumId}>Favoriten</option>
                {s.albumId && !albums?.some((a) => a.id === s.albumId) && (
                  <option value={s.albumId} selected>{albums === undefined ? 'Lade Album …' : 'Gewähltes Album (nicht gefunden)'}</option>
                )}
                {albums?.map((a) => <option key={a.id} value={a.id} selected={a.id === s.albumId}>Album: {a.name} ({a.count})</option>)}
              </select>
            </label>
          )}
          <label>Start nach
            <select value={s.idleSeconds} onChange={(e) => update({ idleSeconds: Number((e.target as HTMLSelectElement).value) })}>
              {[...new Set([60, 120, 180, 300, 600, 900, s.idleSeconds])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v < 60 ? `${v} Sek.` : `${v / 60} Min.`}</option>)}
            </select>
          </label>
          <label>Sekunden je Bild
            <select value={s.secondsPerImage} onChange={(e) => update({ secondsPerImage: Number((e.target as HTMLSelectElement).value) })}>
              {[...new Set([6, 10, 12, 20, 30, 60, s.secondsPerImage])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label>Von <input type="time" value={s.from} onChange={(e) => update({ from: (e.target as HTMLInputElement).value })} /></label>
          <label>Bis <input type="time" value={s.to} onChange={(e) => update({ to: (e.target as HTMLInputElement).value })} /></label>
        </div>
        {albums === null && <p class="note">Die Alben konnten nicht geladen werden. Ist Immich erreichbar, und darf der API-Key Alben lesen (album.read)?</p>}
        <div class="rating" role="group" aria-label="Wochentage">
          {DAYS.map((n, i) => (
            <button key={n} class={`btn${s.days.includes(i + 1) ? ' is-on' : ''}`} aria-pressed={s.days.includes(i + 1)} onClick={() => toggleDay(i + 1)}>{n}</button>
          ))}
        </div>
        <p class="muted">Läuft nur im Zeitfenster an den gewählten Tagen. „Von“ später als „Bis“ heißt: über Mitternacht. Im Kochmodus und bei laufenden Timern startet die Show nicht.</p>
        <div class="actions">
          <button class="btn btn--primary" disabled={!info.available} onClick={() => { location.hash = '#/'; window.dispatchEvent(new Event('slideshow-start')); }}>Diashow jetzt testen</button>
        </div>
        <p class="muted" role="status">{msg}</p>
      </section>
      <CalendarSettings />
      <PreferencesPanel />
    </>,
  );
}

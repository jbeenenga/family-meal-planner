import { LOGIN_EVENT, LoginView, fetchSession, logout } from './login';
import { useEffect, useState, useCallback } from 'preact/hooks';
import { loadWeek, type ApiPlan, type LoadResult } from './api';
import { CookView } from './cook';
import { PlannerView, SwapView } from './planner';
import { WeekOverview } from './week';
import { SettingsView, Slideshow } from './slideshow';
import { Home, ImportView, RecipeView, ShoppingView, EmptyWeek, ErrorView, OverviewView } from './views';
import { addDays, useToday } from './util';
import { weekStartOf } from '../../src/domain/dates';
import { dismissTimer, formatRemaining, useTimers } from './timers';

function useHash(): string {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const f = () => setHash(location.hash || '#/');
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return hash;
}

type Theme = 'auto' | 'light' | 'dark';

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('wochenplaner:theme') as Theme) || 'auto');
  useEffect(() => {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('wochenplaner:theme', theme);
  }, [theme]);
  const next = () => setTheme((t) => (t === 'auto' ? 'light' : t === 'light' ? 'dark' : 'auto'));
  return [theme, next];
}

const MENU = [
  { route: 'heute', routes: ['heute', 'woche'], href: '#/', icon: '📅', label: 'Woche' },
  { route: 'uebersicht', routes: ['uebersicht'], href: '#/uebersicht', icon: '👀', label: 'Überblick' },
  { route: 'planen', routes: ['planen', 'tauschen'], href: '#/planen', icon: '✨', label: 'Planen' },
  { route: 'einkauf', routes: ['einkauf'], href: '#/einkauf', icon: '🛒', label: 'Einkauf' },
  { route: 'auswertung', routes: ['auswertung'], href: '#/auswertung', icon: '📊', label: 'Auswertung' },
  { route: 'einstellungen', routes: ['einstellungen'], href: '#/einstellungen', icon: '⚙️', label: 'Einstellungen' },
  { route: 'import', routes: ['import'], href: '#/import', icon: '⬆️', label: 'Import' },
];

export function App() {
  const [auth, setAuth] = useState<{ required: boolean; login: boolean }>({ required: false, login: false });
  const hash = useHash();
  const today = useToday();
  const [theme, cycleTheme] = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [result, setResult] = useState<LoadResult | null>(null);
  const parts = hash.replace(/^#\/?/, '').split('/');
  const route = parts[0] || 'heute';
  const explicitWeek = route === 'woche' || route === 'uebersicht' || route === 'einkauf' ? parts[1] : undefined;
  const weekStart = explicitWeek ?? weekStartOf(today);

  const reload = useCallback(() => {
    void loadWeek(weekStart).then(setResult);
  }, [weekStart]);
  // Anmeldung: beim Start prüfen und bei jeder 401-Antwort der API die Anmeldeseite zeigen
  useEffect(() => {
    void fetchSession().then((s) => s && setAuth({ required: s.required, login: s.required && !s.authenticated }));
    const f = () => setAuth((a) => ({ ...a, required: true, login: true }));
    window.addEventListener(LOGIN_EVENT, f);
    return () => window.removeEventListener(LOGIN_EVENT, f);
  }, []);
  useEffect(() => {
    setResult(null);
    reload();
  }, [reload]);
  // Beim Zurückkehren in die App (z. B. neuer Plan vom Handy) neu laden
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [reload]);

  // Menü schließt nach dem Seitenwechsel und mit Escape
  useEffect(() => setMenuOpen(false), [hash]);
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, []);
  const pageLabel = MENU.find((m) => m.routes.includes(route))?.label ?? (route === 'rezept' ? 'Rezept' : '');

  const timers = useTimers();
  const cooking = route === 'kochen';
  const plan: ApiPlan | null = result?.kind === 'plan' ? result.data : null;

  const themeLabel = theme === 'auto' ? 'Automatisch' : theme === 'light' ? 'Hell' : 'Dunkel';

  let body;
  if (route === 'import') body = <ImportView onSaved={reload} />;
  else if (route === 'uebersicht') body = <WeekOverview weekStart={weekStart} today={today} plan={result?.kind === 'plan' ? result.data : null} />;
  else if (route === 'auswertung') body = <OverviewView />;
  else if (route === 'einstellungen') body = <SettingsView />;
  else if (route === 'planen') body = <PlannerView today={today} />;
  else if (route === 'tauschen') body = <SwapView weekStart={parts[1] ?? weekStart} date={parts[2] ?? today} />;
  else if (!result) body = <p class="loading" role="status">Lade Plan …</p>;
  else if (result.kind === 'error') body = <ErrorView message={result.message} onRetry={reload} />;
  else if (result.kind === 'none') body = <EmptyWeek weekStart={weekStart} weeks={result.weeks} today={today} />;
  else if (route === 'rezept') body = <RecipeView data={result.data} date={parts[1] ?? today} onChanged={reload} />;
  else if (route === 'kochen') body = <CookView data={result.data} date={parts[1] ?? today} />;
  else if (route === 'einkauf') body = <ShoppingView data={result.data} prevWeek={addDays(weekStart, -7)} nextWeek={addDays(weekStart, 7)} isCurrent={!explicitWeek} />;
  else body = <Home data={result.data} today={today} prevWeek={addDays(weekStart, -7)} nextWeek={addDays(weekStart, 7)} isCurrent={!explicitWeek} />;

  if (auth.login) {
    return <LoginView onDone={() => { setAuth({ required: true, login: false }); setResult(null); reload(); }} />;
  }

  return (
    <div class={`shell${cooking ? ' shell--cook' : ''}`}>
      {!cooking && (
        <header class="topbar">
          <button class="btn burger" aria-expanded={menuOpen} aria-controls="menu" aria-label="Menü" onClick={() => setMenuOpen(!menuOpen)}>
            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
          </button>
          <a class="brand" href="#/">
            <span class="brand__mark" aria-hidden="true">◐</span> <span class="brand__name">Wochenplaner</span>
          </a>
          <span class="topbar__page" aria-live="polite">{pageLabel}</span>
          {menuOpen && <div class="menu__backdrop" onClick={() => setMenuOpen(false)} />}
          {menuOpen && (
            <nav class="menu" id="menu" aria-label="Hauptnavigation">
              {MENU.map((m) => (
                <a key={m.route} href={m.href} aria-current={m.routes.includes(route) ? 'page' : undefined}>
                  <span aria-hidden="true">{m.icon}</span> {m.label}
                </a>
              ))}
              {auth.required && (
                <button class="menu__logout" onClick={() => void logout().then(() => setAuth({ required: true, login: true }))}>
                  <span aria-hidden="true">🔒</span> Abmelden
                </button>
              )}
            </nav>
          )}
          <div class="topbar__end">
            {result?.kind === 'plan' && result.offline && <span class="badge badge--warn">Offline · letzter Stand</span>}
            <button class="btn btn--ghost" onClick={cycleTheme} aria-label={`Darstellung: ${themeLabel}. Tippen zum Wechseln`}>
              {theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐'} <span class="btn__label">{themeLabel}</span>
            </button>
          </div>
        </header>
      )}
      <main class="main" id="main">{body}</main>
      <Slideshow blocked={cooking || timers.length > 0} />
      {timers.length > 0 && (
        <aside class="timerdock" aria-label="Timer" aria-live="polite">
          {timers.map((t) => (
            <div key={t.id} class={`timerchip${t.done ? ' timerchip--done' : ''}`}>
              <span class="timerchip__label">{t.label}</span>
              <strong class="timerchip__time">{t.done ? 'Fertig!' : formatRemaining(t.endsAt - Date.now())}</strong>
              <button class="btn btn--small" onClick={() => dismissTimer(t.id)} aria-label={`Timer ${t.label} beenden`}>✕</button>
            </div>
          ))}
        </aside>
      )}
      {plan && <span hidden data-week={plan.weekStart} data-version={plan.version} />}
    </div>
  );
}

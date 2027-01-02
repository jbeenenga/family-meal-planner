import { LOGIN_EVENT, LoginView, fetchSession, logout } from './login';
import { useEffect, useState, useCallback } from 'preact/hooks';
import { loadWeek, type ApiPlan, type LoadResult } from './api';
import { CookView } from './cook';
import { PlannerView, SwapView } from './planner';
import { WeekOverview } from './week';
import { SettingsView, Slideshow } from './slideshow';
import { Home, ImportView, RecipeView, ShoppingView, EmptyWeek, ErrorView, OverviewView } from './views';
import { addDays, useToday } from './util';
import { parseDate, weekStartOf } from '../../src/domain/dates';
import { usePlanning } from './mode';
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
  const planning = usePlanning();
  const today = useToday();
  const [menuOpen, setMenuOpen] = useState(false);
  const [result, setResult] = useState<LoadResult | null>(null);
  const parts = hash.replace(/^#\/?/, '').split('/');
  const route = parts[0] || 'heute';
  const explicitWeek = route === 'woche' || route === 'uebersicht' || route === 'einkauf' ? parts[1] : undefined;
  // Rezept und Kochmodus gehören zur Woche ihres Datums, nicht immer zur laufenden
  const mealDate = (route === 'rezept' || route === 'kochen') && parseDate(parts[1] ?? '') ? parts[1] : undefined;
  const weekStart = explicitWeek ?? weekStartOf(mealDate ?? today);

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
  const timers = useTimers();
  const cooking = route === 'kochen';
  const plan: ApiPlan | null = result?.kind === 'plan' ? result.data : null;

  // Seiten, die nur zum Ändern da sind
  const planningOnly = route === 'planen' || route === 'tauschen' || route === 'import';
  let body;
  if (planningOnly && !planning) body = <div class="empty"><h1>Anzeigemodus</h1><p class="muted">Zum Ändern in den Einstellungen die Planung einschalten.</p><a class="btn btn--primary" href="#/einstellungen">Zu den Einstellungen</a></div>;
  else if (route === 'import') body = <ImportView onSaved={reload} />;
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
    <div class={`shell${cooking ? ' shell--cook' : ''}${timers.length > 0 ? ' shell--timers' : ''}`} style={{ '--timers': timers.length }}>
      {!cooking && (
        <>
          <button class="btn burger" aria-expanded={menuOpen} aria-controls="menu" aria-label="Menü" onClick={() => setMenuOpen(!menuOpen)}>
            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
          </button>
          {menuOpen && <div class="menu__backdrop" onClick={() => setMenuOpen(false)} />}
          {menuOpen && (
            <nav class="menu" id="menu" aria-label="Hauptnavigation">
              {MENU.filter((m) => planning || (m.route !== 'planen' && m.route !== 'import')).map((m) => (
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
          {result?.kind === 'plan' && result.offline && <span class="badge badge--warn offline" role="status">Offline · letzter Stand</span>}
        </>
      )}
      {planning && <span class="planmark" role="img" aria-label="Planung aktiv" title="Planung aktiv">✏️</span>}
      <main class={`main${route === 'uebersicht' ? ' main--wide' : ''}`} id="main">{body}</main>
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

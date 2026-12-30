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

export function App() {
  const hash = useHash();
  const today = useToday();
  const [theme, cycleTheme] = useTheme();
  const [result, setResult] = useState<LoadResult | null>(null);
  const parts = hash.replace(/^#\/?/, '').split('/');
  const route = parts[0] || 'heute';
  const explicitWeek = route === 'woche' || route === 'uebersicht' ? parts[1] : undefined;
  const weekStart = explicitWeek ?? weekStartOf(today);

  const reload = useCallback(() => {
    void loadWeek(weekStart).then(setResult);
  }, [weekStart]);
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
  else if (route === 'einkauf') body = <ShoppingView data={result.data} />;
  else body = <Home data={result.data} today={today} prevWeek={addDays(weekStart, -7)} nextWeek={addDays(weekStart, 7)} isCurrent={!explicitWeek} />;

  return (
    <div class={`shell${cooking ? ' shell--cook' : ''}`}>
      {!cooking && (
        <header class="topbar">
          <a class="brand" href="#/">
            <span class="brand__mark" aria-hidden="true">◐</span> Wochenplaner
          </a>
          <nav class="nav" aria-label="Hauptnavigation">
            <a href="#/" aria-current={route === 'heute' || route === 'woche' ? 'page' : undefined}>Woche</a>
            <a href="#/uebersicht" aria-current={route === 'uebersicht' ? 'page' : undefined}>Überblick</a>
            <a href="#/planen" aria-current={route === 'planen' ? 'page' : undefined}>Planen</a>
            <a href="#/einkauf" aria-current={route === 'einkauf' ? 'page' : undefined}>Einkauf</a>
            <a href="#/auswertung" aria-current={route === 'auswertung' ? 'page' : undefined}>Auswertung</a>
            <a href="#/einstellungen" aria-current={route === 'einstellungen' ? 'page' : undefined}>Einstellungen</a>
            <a href="#/import" aria-current={route === 'import' ? 'page' : undefined}>Import</a>
          </nav>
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

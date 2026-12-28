import { useEffect, useState } from 'preact/hooks';
import type { ApiPlan } from './api';
import { recipeOf } from './views';
import { findTimers, formatAmount } from './util';
import { startTimer } from './timers';

type WakeLockSentinelLike = { release: () => Promise<void> };

/** Hält den Bildschirm an. Nur über HTTPS verfügbar; liefert einen Status für den Hinweis. */
function useWakeLock(): 'on' | 'off' | 'unsupported' {
  const [state, setState] = useState<'on' | 'off' | 'unsupported'>('off');
  useEffect(() => {
    const wl = (navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
    if (!wl) {
      setState('unsupported');
      return;
    }
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        sentinel = await wl.request('screen');
        if (!cancelled) setState('on');
      } catch {
        if (!cancelled) setState('off');
      }
    };
    void acquire();
    const onVis = () => document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void sentinel?.release();
    };
  }, []);
  return state;
}

export function CookView({ data, date }: { data: ApiPlan; date: string }) {
  const meal = data.plan.meals.find((m) => m.date === date);
  const r = meal ? recipeOf(meal, data) : null;
  const [step, setStep] = useState(0);
  const [showIng, setShowIng] = useState(false);
  const wake = useWakeLock();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!r) return;
      if (e.key === 'ArrowRight') setStep((s) => Math.min(r.steps.length - 1, s + 1));
      if (e.key === 'ArrowLeft') setStep((s) => Math.max(0, s - 1));
      if (e.key === 'Escape') location.hash = `#/rezept/${date}`;
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [r, date]);

  if (!r) {
    return (
      <div class="empty">
        <h1>Kein Rezept zum Kochen</h1>
        <a class="btn btn--primary" href="#/">Zur Wochenübersicht</a>
      </div>
    );
  }
  const last = step === r.steps.length - 1;
  const text = r.steps[step]!;
  const timers = findTimers(text);

  return (
    <div class="cook" data-testid="cook">
      <header class="cook__bar">
        <a class="btn" href={`#/rezept/${date}`}>✕ Beenden</a>
        <strong class="cook__title">{r.name}</strong>
        <button class="btn" aria-pressed={showIng} onClick={() => setShowIng((v) => !v)}>Zutaten</button>
      </header>
      <div class="cook__progress" role="progressbar" aria-valuemin={1} aria-valuemax={r.steps.length} aria-valuenow={step + 1} aria-label="Fortschritt">
        <div style={{ width: `${((step + 1) / r.steps.length) * 100}%` }} />
      </div>

      {showIng ? (
        <section class="cook__ing" aria-label="Zutaten">
          <ul>
            {r.ingredients.map((ing, i) => (
              <li key={i}>
                <strong>{[ing.amount != null ? formatAmount(ing.amount) : '', ing.unit].filter(Boolean).join(' ')}</strong> {ing.name}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section class="cook__step" aria-live="polite">
          <p class="cook__count">Schritt {step + 1} von {r.steps.length}</p>
          <p class="cook__text">{text}</p>
          {timers.length > 0 && (
            <div class="cook__timers">
              {timers.map((t, i) => (
                <button key={i} class="btn btn--primary btn--xl" onClick={() => startTimer(`Schritt ${step + 1}: ${t.label}`, t.seconds)}>
                  ⏱ Timer {t.label}
                </button>
              ))}
            </div>
          )}
          {last && r.variant && <p class="variant"><strong>Varianten:</strong> {r.variant}</p>}
        </section>
      )}

      <footer class="cook__nav">
        <button class="btn btn--xl" disabled={step === 0} onClick={() => setStep(step - 1)}>‹ Zurück</button>
        {last ? (
          <a class="btn btn--primary btn--xl" href="#/">Fertig, guten Appetit</a>
        ) : (
          <button class="btn btn--primary btn--xl" onClick={() => setStep(step + 1)}>Weiter ›</button>
        )}
      </footer>
      <p class="cook__wake muted">
        {wake === 'on' && 'Bildschirm bleibt an.'}
        {wake === 'off' && 'Bildschirm kann ausgehen.'}
        {wake === 'unsupported' && 'Bildschirm-Wachhalten braucht HTTPS und ein aktuelles Safari.'}
      </p>
    </div>
  );
}

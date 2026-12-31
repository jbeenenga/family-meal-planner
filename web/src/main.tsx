import { render } from 'preact';
import { App } from './app';
import { installAuthWatcher } from './login';
import { applyTheme } from './theme';
import './styles.css';

// Einmalige Übernahme der Browser-Daten (Häkchen, Darstellung, Token) aus der Zeit vor der Umbenennung
try {
  for (const k of Object.keys(localStorage)) {
    if (k.startsWith('wochentisch:')) {
      const neu = k.replace('wochentisch:', 'wochenplaner:');
      if (localStorage.getItem(neu) === null) localStorage.setItem(neu, localStorage.getItem(k)!);
      localStorage.removeItem(k);
    }
  }
} catch {
  /* Speicher nicht verfügbar */
}

applyTheme();
installAuthWatcher();
render(<App />, document.getElementById('app')!);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

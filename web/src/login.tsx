import { createContext } from 'preact';
import { useState } from 'preact/hooks';

/** true = mit dem Nur-Lesen-Passwort angemeldet: Bedienelemente zum Ändern ausblenden (der Server lehnt sie ohnehin ab) */
export const ReadOnly = createContext(false);

export const LOGIN_EVENT = 'wochenplaner:login-required';

/** Meldet jede 401-Antwort „login_required“ der eigenen API, damit die App die Anmeldeseite zeigt. */
export function installAuthWatcher(): void {
  const orig = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await orig(...args);
    if (res.status === 401) {
      void res
        .clone()
        .json()
        .then((b: { error?: string }) => b.error === 'login_required' && window.dispatchEvent(new Event(LOGIN_EVENT)))
        .catch(() => undefined);
    }
    return res;
  };
}

export async function fetchSession(): Promise<{ required: boolean; authenticated: boolean; readOnly?: boolean } | null> {
  try {
    const r = await fetch('/api/session');
    return r.ok ? ((await r.json()) as { required: boolean; authenticated: boolean; readOnly?: boolean }) : null;
  } catch {
    return null; // offline: nicht aussperren, der zuletzt geladene Stand bleibt sichtbar
  }
}

export async function logout(): Promise<void> {
  await fetch('/api/logout', { method: 'POST' }).catch(() => undefined);
}

export function LoginView({ onDone }: { onDone: (readOnly: boolean) => void }) {
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      if (r.ok) return onDone(!!((await r.json()) as { readOnly?: boolean }).readOnly);
      const b = (await r.json().catch(() => ({}))) as { message?: string };
      setMsg(b.message ?? 'Anmeldung fehlgeschlagen.');
    } catch {
      setMsg('Keine Verbindung zum Server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main class="login" id="main">
      <form class="login__box" onSubmit={submit}>
        <h1><span class="brand__mark" aria-hidden="true">◐</span> Wochenplaner</h1>
        <p class="muted">Bitte anmelden. Auf diesem Gerät musst du das nur selten tun.</p>
        <label>
          Passwort
          <input type="password" name="password" autocomplete="current-password" autofocus required value={pw} onInput={(e) => setPw((e.target as HTMLInputElement).value)} />
        </label>
        {msg && <p class="note" role="alert">{msg}</p>}
        <button class="btn btn--primary" type="submit" disabled={busy || !pw}>{busy ? 'Prüfe …' : 'Anmelden'}</button>
      </form>
    </main>
  );
}

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'wp_session';
const DAY = 86_400_000;

const sha = (s: string) => createHash('sha256').update(s).digest();

/**
 * Passwortschutz für das Dashboard: ein gemeinsames Passwort, Sitzung als signiertes Cookie.
 * Der Signaturschlüssel stammt aus dem Passwort, ein neues Passwort beendet also alle Sitzungen.
 * Die Sitzung verlängert sich bei Nutzung (gleitend).
 */
export function makeAuth(password: string, days: number, scope: 'session' | 'view' = 'session') {
  // Der Bereich geht in den Schlüssel ein: ein Nur-Lesen-Cookie lässt sich nicht zum vollen umdeuten
  const key = sha(`wochenplaner-${scope}:${password}`);
  const sign = (p: string) => createHmac('sha256', key).update(p).digest('base64url');
  const maxAge = Math.round(days * 86_400);
  return {
    maxAge,
    checkPassword(given: unknown): boolean {
      if (typeof given !== 'string') return false;
      return timingSafeEqual(sha(given), sha(password));
    },
    issue(now = Date.now()): string {
      const exp = String(now + days * DAY);
      return `${exp}.${sign(exp)}`;
    },
    /** ok: gültige Sitzung; renew: älter als ein Tag, Cookie neu ausstellen */
    verify(value: string | undefined, now = Date.now()): { ok: boolean; renew: boolean } {
      if (!value) return { ok: false, renew: false };
      const i = value.indexOf('.');
      if (i < 1) return { ok: false, renew: false };
      const exp = value.slice(0, i);
      const mac = Buffer.from(value.slice(i + 1));
      const want = Buffer.from(sign(exp));
      if (mac.length !== want.length || !timingSafeEqual(mac, want)) return { ok: false, renew: false };
      const t = Number(exp);
      if (!Number.isFinite(t) || t <= now) return { ok: false, renew: false };
      return { ok: true, renew: t - now < (days - 1) * DAY };
    },
  };
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

export function cookieHeader(value: string, maxAge: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

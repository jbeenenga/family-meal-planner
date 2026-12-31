import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PlanService } from '../src/domain/planService.js';
import { buildApp } from '../src/server/app.js';
import { makeAuth } from '../src/server/auth.js';
import { openDb } from '../src/store/db.js';
import { loadConfig } from '../src/config.js';

const example = () => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const mk = (env: Record<string, string> = {}) =>
  buildApp({ config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim', DASHBOARD_PASSWORD: 'sehr-geheim', ...env }), service: new PlanService(openDb(':memory:')), now: () => new Date('2027-01-06T10:00:00Z') });
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;

describe('Anmeldung', () => {
  it('ohne Passwort in der Konfiguration ist alles offen', async () => {
    const app = buildApp({ config: loadConfig({}), service: new PlanService(openDb(':memory:')) });
    expect((await app.inject('/api/plans')).statusCode).toBe(200);
    expect((await app.inject('/api/session')).json()).toEqual({ required: false, authenticated: true, readOnly: false });
  });

  it('API verlangt die Anmeldung, /health und die Oberfläche nicht', async () => {
    const app = mk();
    expect((await app.inject('/health')).statusCode).toBe(200);
    const r = await app.inject('/api/plans');
    expect(r.statusCode).toBe(401);
    expect(r.json().error).toBe('login_required');
    expect((await app.inject({ method: 'PUT', url: '/api/plans/2027-01-04/meals/2027-01-04/state', payload: { rating: 'ok' } })).statusCode).toBe(401);
    expect((await app.inject('/api/session')).json()).toEqual({ required: true, authenticated: false, readOnly: false });
  });

  it('auch kodiert geschriebene Pfade verlangen die Anmeldung', async () => {
    const app = mk();
    expect((await app.inject('/%61pi/plans')).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/a%70i/preferences', payload: { text: 'x' } })).statusCode).toBe(401);
  });

  it('falsches Passwort: 401 ohne Cookie; richtiges: Cookie, danach Zugriff', async () => {
    const app = mk();
    const bad = await app.inject({ method: 'POST', url: '/api/login', payload: { password: 'falsch' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.headers['set-cookie']).toBeUndefined();
    const ok = await app.inject({ method: 'POST', url: '/api/login', payload: { password: 'sehr-geheim' } });
    expect(ok.statusCode).toBe(200);
    const header = String(ok.headers['set-cookie']);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).toMatch(/Max-Age=15552000/); // 180 Tage
    const cookie = cookieOf(ok);
    expect((await app.inject({ url: '/api/plans', headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/session', headers: { cookie } })).json()).toEqual({ required: true, authenticated: true, readOnly: false });
  });

  it('gefälschtes oder fremd signiertes Cookie wird abgelehnt', async () => {
    const app = mk();
    const fremd = makeAuth('anderes-passwort', 180).issue();
    expect((await app.inject({ url: '/api/plans', headers: { cookie: `wp_session=${fremd}` } })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/plans', headers: { cookie: 'wp_session=9999999999999.abc' } })).statusCode).toBe(401);
  });

  it('Sitzung läuft ab und verlängert sich bei Nutzung', () => {
    const a = makeAuth('pw-pw-pw-pw', 180);
    const t0 = 1_800_000_000_000;
    const v = a.issue(t0);
    expect(a.verify(v, t0 + 3_600_000)).toEqual({ ok: true, renew: false });
    expect(a.verify(v, t0 + 2 * 86_400_000)).toEqual({ ok: true, renew: true });
    expect(a.verify(v, t0 + 181 * 86_400_000).ok).toBe(false);
  });

  it('Import mit IMPORT_TOKEN geht ohne Cookie, ohne Token nicht', async () => {
    const app = mk();
    const bad = await app.inject({ method: 'POST', url: '/api/plans', payload: example() });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error).toBe('unauthorized'); // vom Import-Handler, nicht von der Anmeldung
    const ok = await app.inject({ method: 'POST', url: '/api/plans', payload: example(), headers: { authorization: 'Bearer geheim-geheim' } });
    expect(ok.statusCode).toBe(201);
  });

  it('Ein gültiges Token öffnet keine anderen Endpunkte', async () => {
    const app = mk();
    expect((await app.inject({ url: '/api/plans', headers: { authorization: 'Bearer geheim-geheim' } })).statusCode).toBe(401);
  });

  it('Abmelden löscht das Cookie, Fehlversuche werden begrenzt', async () => {
    const app = mk();
    const out = await app.inject({ method: 'POST', url: '/api/logout' });
    expect(String(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await app.inject({ method: 'POST', url: '/api/login', payload: { password: `x${i}` } })).statusCode;
    expect(last).toBe(429);
  });

  it('SESSION_DAYS ist einstellbar', async () => {
    const app = mk({ SESSION_DAYS: '30' });
    const r = await app.inject({ method: 'POST', url: '/api/login', payload: { password: 'sehr-geheim' } });
    expect(String(r.headers['set-cookie'])).toMatch(/Max-Age=2592000/);
  });
});

describe('Härtung', () => {
  const post = (app: ReturnType<typeof mk>, token?: string) =>
    app.inject({ method: 'POST', url: '/api/plans?dryRun=1', payload: example(), headers: token ? { authorization: `Bearer ${token}` } : {} });

  it('falsche IMPORT_TOKEN werden begrenzt, richtige zählen nicht', async () => {
    const app = mk();
    for (let i = 0; i < 15; i++) expect((await post(app, 'geheim-geheim')).statusCode).toBe(200);
    for (let i = 0; i < 10; i++) expect((await post(app, 'falsch')).statusCode).toBe(401);
    const r = await post(app, 'geheim-geheim');
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBe('60');
  });

  it('Anfragen ohne Token zählen nicht mit', async () => {
    const app = mk();
    for (let i = 0; i < 15; i++) expect((await post(app)).statusCode).toBe(401);
    expect((await post(app, 'geheim-geheim')).statusCode).toBe(200);
  });

  it('jede Antwort trägt die Content-Security-Policy', async () => {
    const r = await mk().inject('/health');
    expect(r.headers['content-security-policy']).toContain("default-src 'self'; img-src 'self' data:");
  });
});

describe('Nur-Lesen-Passwort', () => {
  const env = { DASHBOARD_VIEW_PASSWORD: 'nur-gucken' };
  const login = async (app: ReturnType<typeof mk>, password: string) => app.inject({ method: 'POST', url: '/api/login', payload: { password } });

  it('darf lesen, aber nichts ändern', async () => {
    const app = mk(env);
    const r = await login(app, 'nur-gucken');
    expect(r.json()).toEqual({ ok: true, readOnly: true });
    const headers = { cookie: cookieOf(r) };
    expect((await app.inject({ url: '/api/session', headers })).json()).toEqual({ required: true, authenticated: true, readOnly: true });
    expect((await app.inject({ url: '/api/plans', headers })).statusCode).toBe(200);
    for (const [method, url] of [['PUT', '/api/plans/2027-01-04/meals/2027-01-04/state'], ['POST', '/api/preferences'], ['DELETE', '/api/preferences/1'], ['PUT', '/api/slideshow'], ['POST', '/api/planner/propose'], ['POST', '/api/shopping/2027-01-04/send'], ['PUT', '/%61pi/slideshow']] as const) {
      const w = await app.inject({ method, url, headers, payload: {} });
      expect(`${url} ${w.statusCode}`).toBe(`${url} 403`);
    }
    expect((await app.inject({ method: 'POST', url: '/api/logout', headers })).statusCode).toBe(200);
  });

  it('das Hauptpasswort behält alle Rechte', async () => {
    const app = mk(env);
    const headers = { cookie: cookieOf(await login(app, 'sehr-geheim')) };
    expect((await app.inject({ url: '/api/session', headers })).json().readOnly).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/preferences', headers, payload: { text: 'x' } })).statusCode).toBe(200);
  });

  it('ohne DASHBOARD_VIEW_PASSWORD gilt nur das Hauptpasswort', async () => {
    expect((await login(mk(), 'nur-gucken')).statusCode).toBe(401);
  });
});

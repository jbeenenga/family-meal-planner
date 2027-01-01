import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { Config } from '../config.js';
import { todayInBerlin, weekStartOf, parseDate } from '../domain/dates.js';
import { PlanService, RATINGS, STATUSES, type StatePatch } from '../domain/planService.js';
import { formatIssues, planSchema, validatePlan } from '../domain/validate.js';
import type { TandoorSync } from '../tandoor/sync.js';
import type { ShoppingService } from '../shopping/service.js';
import { registerMcp } from '../mcp/server.js';
import type { TandoorPort } from '../tandoor/port.js';
import type { Db } from '../store/db.js';
import { SettingsStore } from '../domain/settings.js';
import type { ImmichClient } from '../immich/client.js';
import { Planner, PlannerError } from '../planner/planner.js';
import type { CalendarService } from '../calendar/service.js';
import type { WasteService } from '../waste/service.js';
import { cookieHeader, makeAuth, readCookie, SESSION_COOKIE } from './auth.js';
import { limiter } from './limiter.js';

export interface AppOptions {
  config: Config;
  service: PlanService;
  webRoot?: string;
  /** Tandoor-Anbindung; fehlt sie, ist sie aus */
  tandoor?: { sync: TandoorSync; baseUrl: string; write: boolean; port?: TandoorPort };
  /** Einstellungen (Diashow); ohne Angabe nur im Speicher */
  settings?: SettingsStore;
  /** Kalenderanzeige (Google-Kalender per iCal); fehlt sie, ist sie aus */
  calendar?: CalendarService;
  /** Abfuhrtermine der Müllabfuhr; erscheinen bei den Terminen der Familie */
  waste?: WasteService;
  /** Planung per Sprachmodell; fehlt sie, ist sie aus */
  planner?: Planner;
  /** Immich für die Diashow; fehlt er, ist sie nicht verfügbar */
  immich?: ImmichClient;
  /** MCP-Server unter /mcp; fehlt er, ist er aus */
  mcp?: { token: string; db: Db };
  /** Bring!-Anbindung über Home Assistant; fehlt sie, ist sie aus */
  shopping?: ShoppingService;
  logger?: boolean;
  now?: () => Date;
}

function tokenOk(req: FastifyRequest, expected: string): boolean {
  const h = req.headers.authorization ?? '';
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Alles kommt von der eigenen Adresse; `data:` nur für Bilder.
 * frame-ancestors, base-uri und form-action erben nicht von default-src und stehen deshalb eigens da.
 */
const CSP = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export function buildApp(opts: AppOptions): FastifyInstance {
  const { config, service } = opts;
  const now = opts.now ?? (() => new Date());
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024, trustProxy: config.trustProxy });
  app.addHook('onSend', async (_req, reply) => {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
  });

  app.get('/health', async () => ({ status: 'ok' }));

  // Nur falsche Tokens zählen; wer zu oft danebenliegt, wartet auch mit dem richtigen
  const tokenFails = limiter(10);
  /** Prüft das IMPORT_TOKEN; bei false ist die Antwort schon gesendet. */
  const importAuthorized = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (tokenFails.blocked(req.ip)) {
      void reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited', message: 'Zu viele Fehlversuche, bitte eine Minute warten.' });
      return false;
    }
    if (config.importToken && tokenOk(req, config.importToken)) return true;
    if (req.headers.authorization) tokenFails(req.ip);
    void reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized', message: 'Token fehlt oder ist falsch.' });
    return false;
  };

  // Anmeldung: nur aktiv, wenn DASHBOARD_PASSWORD gesetzt ist
  const auth = config.dashboardPassword ? makeAuth(config.dashboardPassword, config.sessionDays) : null;
  const loginTries = limiter(10);
  /** Routen mit eigenem Token (IMPORT_TOKEN) brauchen kein Cookie; ihre Handler prüfen das Token selbst */
  const OWN_TOKEN = [
    ['POST', /^\/api\/plans$/],
    ['POST', /^\/api\/tandoor\/sync$/],
    ['POST', /^\/api\/tandoor\/rebuild\/[^/]+$/],
    ['POST', /^\/api\/shopping\/test-item$/],
  ] as const;
  const secure = (req: FastifyRequest) => req.protocol === 'https';
  if (auth) {
    app.addHook('onRequest', async (req, reply) => {
      // Das Muster der gefundenen Route prüfen, nicht req.url: der Router dekodiert %xx erst beim Zuordnen
      const path = req.routeOptions.url ?? '';
      if (!path.startsWith('/api/') || path === '/api/login' || path === '/api/session' || path === '/api/logout') return;
      if (OWN_TOKEN.some(([m, re]) => m === req.method && re.test(path))) return;
      const s = auth.verify(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (!s.ok) return reply.code(401).send({ error: 'login_required', message: 'Bitte anmelden.' });
      if (s.renew) reply.header('set-cookie', cookieHeader(auth.issue(), auth.maxAge, secure(req)));
    });
  }
  app.get('/api/session', async (req) => ({
    required: !!auth,
    authenticated: !auth || auth.verify(readCookie(req.headers.cookie, SESSION_COOKIE)).ok,
  }));
  app.post<{ Body: { password?: unknown } }>('/api/login', async (req, reply) => {
    if (!auth) return { ok: true };
    if (!loginTries(req.ip)) return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited', message: 'Zu viele Versuche, bitte eine Minute warten.' });
    if (!auth.checkPassword(req.body?.password)) return reply.code(401).send({ error: 'bad_password', message: 'Das Passwort stimmt nicht.' });
    reply.header('set-cookie', cookieHeader(auth.issue(), auth.maxAge, secure(req)));
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => {
    reply.header('set-cookie', cookieHeader('', 0, secure(req)));
    return { ok: true };
  });

  const tandoorMeta = () => ({ enabled: !!opts.tandoor, baseUrl: opts.tandoor?.baseUrl ?? null, write: opts.tandoor?.write ?? false });

  app.get('/api/tandoor/status', async () => ({ ...tandoorMeta(), ...(opts.tandoor ? opts.tandoor.sync.status() : {}) }));

  app.post('/api/tandoor/sync', async (req, reply) => {
    if (!opts.tandoor) return reply.code(404).send({ error: 'tandoor_disabled', message: 'Die Tandoor-Anbindung ist abgeschaltet.' });
    if (!importAuthorized(req, reply)) return reply;
    const weeks = service.listWeeks().slice(0, 8);
    const results: Record<string, unknown> = {};
    for (const w of weeks) {
      results[w] = await opts.tandoor.sync.syncWeek(w);
      await opts.tandoor.sync.syncFeedback(w).catch(() => undefined);
    }
    return { ...tandoorMeta(), ...opts.tandoor.sync.status(), results };
  });

  app.get<{ Params: { weekStart: string } }>('/api/shopping/:weekStart', async (req, reply) => {
    if (!parseDate(req.params.weekStart)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    if (!opts.shopping?.enabled) return { enabled: false, write: false, listError: null, weekStart: req.params.weekStart, items: [] };
    const pv = await opts.shopping.preview(req.params.weekStart);
    if (!pv) return reply.code(404).send({ error: 'no_plan', message: 'Für diese Woche gibt es keinen Plan.' });
    return pv;
  });

  app.post<{ Params: { weekStart: string }; Body: { items?: unknown } }>('/api/shopping/:weekStart/send', async (req, reply) => {
    if (!parseDate(req.params.weekStart)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    const names = (req.body as { items?: unknown } | null)?.items;
    if (!Array.isArray(names) || !names.every((n) => typeof n === 'string') || names.length > 300) {
      return reply.code(400).send({ error: 'bad_request', message: 'Erwartet { "items": ["Artikelname", …] }.' });
    }
    if (!opts.shopping) return reply.code(404).send({ error: 'disabled', message: 'Die Bring!-Anbindung ist abgeschaltet.' });
    const r = await opts.shopping.send(req.params.weekStart, names as string[]);
    if ('error' in r) return reply.code(r.error === 'busy' ? 409 : r.error === 'no_plan' ? 404 : r.error === 'disabled' ? 404 : 502).send(r);
    req.log.info({ week: req.params.weekStart, sent: r.sent.length, failed: r.failed.length, dryRun: r.dryRun }, 'bring send');
    return r;
  });

  app.post('/api/shopping/test-item', async (req, reply) => {
    if (!opts.shopping?.enabled) return reply.code(404).send({ error: 'disabled', message: 'Die Bring!-Anbindung ist abgeschaltet.' });
    if (!importAuthorized(req, reply)) return reply;
    try {
      return await opts.shopping.sendTestItem();
    } catch (e) {
      return reply.code(502).send({ error: 'ha_error', message: e instanceof Error ? e.message : 'Fehler' });
    }
  });

  app.post<{ Params: { weekStart: string } }>('/api/tandoor/rebuild/:weekStart', async (req, reply) => {
    if (!opts.tandoor) return reply.code(404).send({ error: 'tandoor_disabled', message: 'Die Tandoor-Anbindung ist abgeschaltet.' });
    if (!importAuthorized(req, reply)) return reply;
    if (!parseDate(req.params.weekStart)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    try {
      const r = await opts.tandoor.sync.rebuildWeek(req.params.weekStart);
      req.log.info({ week: req.params.weekStart, deleted: r.deleted.length, skipped: r.skipped.length }, 'tandoor rebuild');
      return r;
    } catch (e) {
      return reply.code(409).send({ error: 'rebuild_failed', message: e instanceof Error ? e.message.slice(0, 300) : 'Fehler' });
    }
  });

  // Bewertung, Notiz, Status: vom Dashboard im Heimnetz aus, ohne Token (wie das Abhaken)
  app.put<{ Params: { weekStart: string; date: string }; Body: unknown }>('/api/plans/:weekStart/meals/:date/state', async (req, reply) => {
    const { weekStart, date } = req.params;
    if (!parseDate(weekStart) || !parseDate(date)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: StatePatch = {};
    if ('rating' in b) {
      if (b.rating !== null && !RATINGS.includes(b.rating as never)) return reply.code(400).send({ error: 'bad_request', message: 'rating: again, ok, never oder null.' });
      patch.rating = b.rating as StatePatch['rating'];
    }
    if ('status' in b) {
      if (b.status !== null && !STATUSES.includes(b.status as never)) return reply.code(400).send({ error: 'bad_request', message: 'status: cooked, skipped oder null.' });
      patch.status = b.status as StatePatch['status'];
    }
    if ('note' in b) {
      if (b.note !== null && typeof b.note !== 'string') return reply.code(400).send({ error: 'bad_request', message: 'note: Text oder null.' });
      patch.note = b.note as string | null;
    }
    const st = service.setState(weekStart, date, 'lunch', patch);
    if (!st) return reply.code(404).send({ error: 'no_meal', message: 'Gericht nicht gefunden.' });
    // Bewertung ins Tandoor-Kochprotokoll: im Hintergrund, ein Fehler dort ändert nichts am Speichern
    if (opts.tandoor && ('rating' in b || 'note' in b)) void opts.tandoor.sync.syncFeedback(weekStart).catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor feedback'));
    return st;
  });

  app.post<{ Params: { weekStart: string; date: string }; Body: { toDate?: unknown } }>('/api/plans/:weekStart/meals/:date/move', async (req, reply) => {
    const { weekStart, date } = req.params;
    const toDate = (req.body as { toDate?: unknown } | null)?.toDate;
    if (!parseDate(weekStart) || !parseDate(date) || typeof toDate !== 'string') return reply.code(400).send({ error: 'bad_request', message: 'Erwartet { "toDate": "YYYY-MM-DD" }.' });
    const r = service.moveMeal(weekStart, date, 'lunch', toDate);
    if (!r.ok) return reply.code(409).send({ error: 'move_failed', message: r.message });
    if (opts.tandoor) void opts.tandoor.sync.syncWeek(weekStart).catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor sync'));
    return r;
  });

  app.delete<{ Params: { weekStart: string; date: string } }>('/api/plans/:weekStart/meals/:date', async (req, reply) => {
    const { weekStart, date } = req.params;
    if (!parseDate(weekStart) || !parseDate(date)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    const r = service.deleteMeal(weekStart, date, 'lunch');
    if (!r.ok) return reply.code(404).send({ error: 'no_meal', message: r.message });
    if (opts.tandoor) void opts.tandoor.sync.syncWeek(weekStart).catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor sync'));
    return r;
  });

  app.put<{ Params: { weekStart: string; date: string }; Body: unknown }>('/api/plans/:weekStart/meals/:date/eaters', async (req, reply) => {
    const { weekStart, date } = req.params;
    const { adults, children } = (req.body ?? {}) as Record<string, unknown>;
    const ok = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 30;
    if (!parseDate(weekStart) || !parseDate(date) || !ok(adults) || !ok(children) || adults + children < 1) {
      return reply.code(400).send({ error: 'bad_request', message: 'Erwartet { "adults": 0–30, "children": 0–30 }, zusammen mindestens 1.' });
    }
    const r = service.setEaters(weekStart, date, 'lunch', { adults, children });
    if (!r.ok) return reply.code(404).send({ error: 'no_meal', message: r.message });
    if (opts.tandoor) void opts.tandoor.sync.updateServings(weekStart, date, 'lunch').catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor sync'));
    return r;
  });

  app.get('/api/overview', async () => service.overview());

  app.get<{ Querystring: { minRating?: string; diet?: string; notCookedSince?: string } }>('/api/known-recipes', async (req, reply) => {
    const q = req.query;
    if (q.minRating && !RATINGS.includes(q.minRating as never)) return reply.code(400).send({ error: 'bad_request', message: 'minRating: again, ok oder never.' });
    return {
      recipes: service
        .knownRecipes({ minRating: q.minRating as never, diet: q.diet as never, notCookedSince: q.notCookedSince })
        .map((r) => ({ ...r, recipe: undefined })),
    };
  });

  if (opts.mcp) registerMcp(app, { token: opts.mcp.token, db: opts.mcp.db, service, tandoor: opts.tandoor, now });

  const settings = opts.settings ?? new SettingsStore();
  // Planung per Sprachmodell: vom Dashboard im Heimnetz aus; wegen des Kontingents begrenzt
  const planHits: number[] = [];
  /** Wird vom Planer erst nach der Eingabeprüfung aufgerufen: ungültige Anfragen kosten nichts. */
  const usePlanQuota = () => {
    const t = Date.now();
    while (planHits.length && t - planHits[0]! > 3_600_000) planHits.shift();
    if (planHits.length >= 20) throw new PlannerError('Zu viele Planungen in der letzten Stunde.', 'limit');
    planHits.push(t);
  };
  const plannerError = (e: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (e instanceof PlannerError && e.kind === 'limit') return reply.code(429).send({ error: 'rate_limited', message: e.message });
    if (e instanceof PlannerError) return reply.code(e.kind === 'input' ? 400 : e.kind === 'invalid' ? 422 : 502).send({ error: `planner_${e.kind}`, message: e.message });
    return reply.code(500).send({ error: 'planner_error', message: 'Unerwarteter Fehler bei der Planung.' });
  };
  app.get('/api/planner', async () => ({ available: !!opts.planner, preferences: settings.preferences() }));
  app.post('/api/planner/propose', async (req, reply) => {
    if (!opts.planner) return reply.code(404).send({ error: 'disabled', message: 'Die Planung ist nicht eingerichtet (GEMINI_API_KEY fehlt).' });
    try {
      return await opts.planner.propose((req.body ?? {}) as never, usePlanQuota);
    } catch (e) {
      return plannerError(e, reply);
    }
  });
  app.post<{ Body: { plan?: unknown; date?: unknown; reason?: unknown; remember?: unknown } }>('/api/planner/swap', async (req, reply) => {
    if (!opts.planner) return reply.code(404).send({ error: 'disabled', message: 'Die Planung ist nicht eingerichtet (GEMINI_API_KEY fehlt).' });
    const b = req.body ?? {};
    if (typeof b.date !== 'string' || typeof b.reason !== 'string') return reply.code(400).send({ error: 'bad_request', message: 'Erwartet { plan, date, reason, remember? }.' });
    try {
      return await opts.planner.swap(b.plan as never, b.date, b.reason, b.remember === true, usePlanQuota);
    } catch (e) {
      return plannerError(e, reply);
    }
  });
  app.post<{ Body: { plan?: unknown } }>('/api/planner/accept', async (req, reply) => {
    const v = validatePlan((req.body ?? {}).plan);
    if (!v.ok) return reply.code(422).send({ error: 'validation', message: formatIssues(v.issues), issues: v.issues });
    const imp = service.import(v.plan);
    if (opts.tandoor) void opts.tandoor.sync.syncWeek(imp.weekStart).catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor sync'));
    req.log.info({ weekStart: imp.weekStart, status: imp.status, version: imp.version }, 'plan accepted from planner');
    return imp;
  });
  app.get('/api/preferences', async () => ({ preferences: settings.preferences() }));
  app.post<{ Body: { text?: unknown } }>('/api/preferences', async (req, reply) => {
    const p = typeof req.body?.text === 'string' ? settings.addPreference(req.body.text) : null;
    if (!p) return reply.code(400).send({ error: 'bad_request', message: 'Erwartet { "text": "…" } (nicht leer, höchstens 100 Einträge).' });
    return { preference: p, preferences: settings.preferences() };
  });
  app.delete<{ Params: { id: string } }>('/api/preferences/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return reply.code(400).send({ error: 'bad_request', message: 'Ungültige ID.' });
    settings.removePreference(id);
    return { preferences: settings.preferences() };
  });

  app.get<{ Params: { weekStart: string } }>('/api/calendar/:weekStart', async (req, reply) => {
    if (!parseDate(req.params.weekStart) || weekStartOf(req.params.weekStart) !== req.params.weekStart) return reply.code(400).send({ error: 'bad_date', message: 'weekStart muss ein Montag sein (YYYY-MM-DD).' });
    const cal = opts.calendar?.forWeek(req.params.weekStart) ?? { enabled: false, fetchedAt: null, errors: [], people: [], events: [], birthdays: [] };
    if (!opts.waste) return cal;
    const waste = opts.waste.forWeek(req.params.weekStart);
    // Ganztägiges zuerst je Tag, die Tonnen ganz oben
    const events = [...waste.events, ...cal.events].sort((a, b) => a.date.localeCompare(b.date));
    return { ...cal, errors: [...cal.errors, ...waste.errors], events };
  });
  app.get('/api/calendar-people', async () => ({ enabled: !!opts.calendar, waste: !!opts.waste, people: opts.calendar?.people() ?? [] }));
  app.put<{ Body: { people?: unknown } }>('/api/calendar-people', async (req, reply) => {
    if (!opts.calendar) return reply.code(404).send({ error: 'disabled', message: 'Der Kalender ist nicht eingerichtet (CALENDAR_ICAL_URLS fehlt).' });
    return { enabled: true, waste: !!opts.waste, people: opts.calendar.setPeople(req.body?.people) };
  });
  let lastManualRefresh = 0;
  app.post('/api/calendar/refresh', async (_req, reply) => {
    const { calendar, waste } = opts;
    if (!calendar && !waste) return reply.code(404).send({ error: 'disabled', message: 'Der Kalender ist nicht eingerichtet (CALENDAR_ICAL_URLS fehlt).' });
    // Missbrauchsschutz: häufige Klicks lösen keinen neuen Abruf der fremden Adressen aus
    if (Date.now() - lastManualRefresh > 10_000) {
      lastManualRefresh = Date.now();
      await Promise.all([calendar?.refresh(true), waste?.refresh(true)]);
    }
    // Auf neue Icons höchstens kurz warten; sie erscheinen sonst beim nächsten Laden
    if (calendar) await Promise.race([calendar.whenIconsDone(), new Promise((r) => setTimeout(r, 8000).unref())]);
    return { ok: true };
  });

  app.get('/api/slideshow', async () => ({ available: !!opts.immich, settings: settings.slideshow() }));
  app.put('/api/slideshow', async (req) => ({ available: !!opts.immich, settings: settings.setSlideshow(req.body) }));

  app.get('/api/slideshow/albums', async (_req, reply) => {
    if (!opts.immich) return reply.code(404).send({ error: 'disabled', message: 'Immich ist nicht angebunden.' });
    try {
      return { albums: await opts.immich.albums() };
    } catch (e) {
      return reply.code(502).send({ error: 'immich_error', message: e instanceof Error ? e.message : 'Fehler' });
    }
  });

  app.get('/api/slideshow/images', async (_req, reply) => {
    if (!opts.immich) return reply.code(404).send({ error: 'disabled', message: 'Immich ist nicht angebunden.' });
    try {
      const { albumId } = settings.slideshow();
      const ids = [...(await (albumId ? opts.immich.albumImageIds(albumId) : opts.immich.favoriteIds()))];
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j]!, ids[i]!];
      }
      return { ids };
    } catch (e) {
      return reply.code(502).send({ error: 'immich_error', message: e instanceof Error ? e.message : 'Fehler' });
    }
  });

  app.get<{ Params: { id: string } }>('/api/slideshow/asset/:id', async (req, reply) => {
    if (!opts.immich) return reply.code(404).send({ error: 'disabled', message: 'Immich ist nicht angebunden.' });
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.code(400).send({ error: 'bad_id', message: 'Ungültige Bild-ID.' });
    try {
      const r = await opts.immich.preview(req.params.id);
      return reply
        .header('content-type', r.headers.get('content-type') ?? 'image/jpeg')
        .header('cache-control', 'private, max-age=86400')
        .send(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      return reply.code(502).send({ error: 'immich_error', message: e instanceof Error ? e.message : 'Fehler' });
    }
  });

  app.get('/api/schema', async () => planSchema);

  app.get('/api/plans', async () => ({ weeks: service.listWeeks(), today: todayInBerlin(now()) }));

  app.get('/api/plans/current', async (_req, reply) => {
    const today = todayInBerlin(now());
    const weekStart = weekStartOf(today);
    const stored = service.get(weekStart);
    if (!stored) return reply.code(404).send({ error: 'no_plan', message: 'Für diese Woche gibt es noch keinen Plan.', weekStart });
    return { ...stored, tandoor: tandoorMeta() };
  });

  app.get<{ Params: { weekStart: string } }>('/api/plans/:weekStart', async (req, reply) => {
    const { weekStart } = req.params;
    if (!parseDate(weekStart)) return reply.code(400).send({ error: 'bad_date', message: 'Ungültiges Datum, erwartet YYYY-MM-DD.' });
    const stored = service.get(weekStart);
    if (!stored) return reply.code(404).send({ error: 'no_plan', message: 'Für diese Woche gibt es keinen Plan.', weekStart });
    return { ...stored, tandoor: tandoorMeta() };
  });

  app.post<{ Querystring: { dryRun?: string } }>('/api/plans', async (req, reply) => {
    if (!config.importToken) {
      return reply.code(503).send({ error: 'import_disabled', message: 'Import ist nicht konfiguriert (IMPORT_TOKEN fehlt).' });
    }
    if (!importAuthorized(req, reply)) return reply;
    const result = validatePlan(req.body);
    if (!result.ok) {
      return reply.code(422).send({ error: 'validation', message: formatIssues(result.issues), issues: result.issues });
    }
    const dryRun = req.query.dryRun === '1' || req.query.dryRun === 'true';
    const imp = service.import(result.plan, { dryRun });
    // Übertragung nach Tandoor im Hintergrund: ein Fehler dort lässt den Import nie scheitern
    if (!dryRun && opts.tandoor) void opts.tandoor.sync.syncWeek(imp.weekStart).catch((e: unknown) => req.log.warn({ err: String(e) }, 'tandoor sync'));
    req.log.info({ weekStart: imp.weekStart, status: imp.status, version: imp.version, dryRun }, 'plan import');
    return reply.code(dryRun || imp.status === 'unchanged' ? 200 : imp.status === 'created' ? 201 : 200).send({ ...imp, dryRun });
  });

  const webRoot = opts.webRoot;
  if (webRoot && existsSync(webRoot)) {
    void app.register(fastifyStatic, { root: webRoot, wildcard: false, cacheControl: false });
    app.get('/*', async (req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found', message: 'Unbekannter Endpunkt.' });
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }

  return app;
}

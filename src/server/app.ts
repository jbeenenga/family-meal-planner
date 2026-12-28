import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { Config } from '../config.js';
import { todayInBerlin, weekStartOf, parseDate } from '../domain/dates.js';
import { PlanService } from '../domain/planService.js';
import { formatIssues, planSchema, validatePlan } from '../domain/validate.js';
import type { TandoorSync } from '../tandoor/sync.js';

export interface AppOptions {
  config: Config;
  service: PlanService;
  webRoot?: string;
  /** Tandoor-Anbindung; fehlt sie, ist sie aus */
  tandoor?: { sync: TandoorSync; baseUrl: string; write: boolean };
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

export function buildApp(opts: AppOptions): FastifyInstance {
  const { config, service } = opts;
  const now = opts.now ?? (() => new Date());
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024 });

  app.get('/health', async () => ({ status: 'ok' }));

  const tandoorMeta = () => ({ enabled: !!opts.tandoor, baseUrl: opts.tandoor?.baseUrl ?? null, write: opts.tandoor?.write ?? false });

  app.get('/api/tandoor/status', async () => ({ ...tandoorMeta(), ...(opts.tandoor ? opts.tandoor.sync.status() : {}) }));

  app.post('/api/tandoor/sync', async (req, reply) => {
    if (!opts.tandoor) return reply.code(404).send({ error: 'tandoor_disabled', message: 'Die Tandoor-Anbindung ist abgeschaltet.' });
    if (!config.importToken || !tokenOk(req, config.importToken)) return reply.code(401).send({ error: 'unauthorized', message: 'Token fehlt oder ist falsch.' });
    const weeks = service.listWeeks().slice(0, 8);
    const results: Record<string, unknown> = {};
    for (const w of weeks) results[w] = await opts.tandoor.sync.syncWeek(w);
    return { ...tandoorMeta(), ...opts.tandoor.sync.status(), results };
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
    if (!tokenOk(req, config.importToken)) {
      return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized', message: 'Token fehlt oder ist falsch.' });
    }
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

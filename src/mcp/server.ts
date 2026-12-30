import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { Db } from '../store/db.js';
import { todayInBerlin, weekStartOf } from '../domain/dates.js';
import { RATINGS, type PlanService } from '../domain/planService.js';
import { isRecipeRef } from '../domain/types.js';
import { formatIssues, planSchema, validatePlan } from '../domain/validate.js';
import type { TandoorSync } from '../tandoor/sync.js';
import type { TandoorPort } from '../tandoor/port.js';

export interface McpDeps {
  token: string;
  db: Db;
  service: PlanService;
  tandoor?: { sync: TandoorSync; port?: TandoorPort };
  now?: () => Date;
}

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (msg: string) => ({ isError: true, content: [{ type: 'text' as const, text: msg }] });

/** Baut je Anfrage einen frischen Server (zustandslos). Es gibt bewusst kein Lösch-Werkzeug und keines für Bring!. */
export function createMcpServer(d: McpDeps): McpServer {
  const now = d.now ?? (() => new Date());
  const server = new McpServer({ name: 'wochenplaner', version: '1.0.0' });
  const log = (tool: string, ok: boolean, detail: string) =>
    d.db.prepare('INSERT INTO mcp_log (at, tool, ok, detail) VALUES (?,?,?,?)').run(now().toISOString(), tool, ok ? 1 : 0, detail.slice(0, 300));

  server.registerTool(
    'get_plan_schema',
    { description: 'Liefert das JSON-Schema für Wochenpläne (schemaVersion 1). Vor save_week_plan lesen.', inputSchema: {} },
    async () => {
      log('get_plan_schema', true, '');
      return text(planSchema);
    },
  );

  server.registerTool(
    'save_week_plan',
    {
      description:
        'Speichert einen Wochenplan (idempotent: gleicher Plan = keine Änderung, geänderter Plan = neue Version; Bewertungen unveränderter Gerichte bleiben). Bei Validierungsfehlern kommen deutsche Meldungen mit Feldpfad zurück. Mit dryRun=true wird nur geprüft.',
      inputSchema: { plan: z.record(z.string(), z.unknown()).describe('Wochenplan nach get_plan_schema'), dryRun: z.boolean().optional() },
    },
    async ({ plan, dryRun }) => {
      const v = validatePlan(plan);
      if (!v.ok) {
        log('save_week_plan', false, `validation: ${v.issues.length} Fehler`);
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: 'validation', message: formatIssues(v.issues), issues: v.issues }, null, 2) }] };
      }
      const r = d.service.import(v.plan, { dryRun: !!dryRun });
      if (!dryRun && d.tandoor) void d.tandoor.sync.syncWeek(r.weekStart).catch(() => undefined);
      log('save_week_plan', true, `${r.weekStart} ${r.status} v${r.version}${dryRun ? ' dryRun' : ''}`);
      return text({ ...r, dryRun: !!dryRun });
    },
  );

  server.registerTool(
    'get_week_plan',
    { description: 'Liest den gespeicherten Plan einer Woche samt Bewertungen/Status je Gericht. Ohne weekStart: aktuelle Woche.', inputSchema: { weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() } },
    async ({ weekStart }) => {
      const w = weekStart ?? weekStartOf(todayInBerlin(now()));
      const s = d.service.get(w);
      log('get_week_plan', !!s, w);
      if (!s) return fail(`Für die Woche ${w} gibt es keinen Plan.`);
      return text({ weekStart: s.weekStart, version: s.version, importedAt: s.importedAt, plan: s.plan, state: s.state });
    },
  );

  server.registerTool(
    'get_recent_meals',
    { description: 'Was in den letzten Wochen geplant/gekocht wurde, mit Bewertung und Notiz. Zum Vermeiden von Wiederholungen und zur Ernährungsbalance.', inputSchema: { weeks: z.number().int().min(1).max(26).optional() } },
    async ({ weeks }) => {
      const list = d.service.listWeeks().slice(0, weeks ?? 8);
      const meals = list.flatMap((w) => {
        const s = d.service.get(w);
        return (s?.plan.meals ?? []).map((m) => {
          const st = s!.state[`${m.date}|${m.mealType}`];
          const r = isRecipeRef(m.recipe) ? (s!.refRecipes[m.recipe.tandoorRecipeId] ?? null) : m.recipe;
          return { date: m.date, name: r?.name ?? `Tandoor-Rezept ${isRecipeRef(m.recipe) ? m.recipe.tandoorRecipeId : ''}`, diet: r?.diet ?? null, key: r?.key ?? null, rating: st?.rating ?? null, note: st?.note ?? null, status: st?.status ?? null };
        });
      });
      meals.sort((a, b) => b.date.localeCompare(a.date));
      log('get_recent_meals', true, `${list.length} Wochen`);
      return text({ weeks: list, meals });
    },
  );

  server.registerTool(
    'get_known_recipes',
    {
      description:
        'Alle bekannten Rezepte mit Bewertung (again/ok/never), Kochhäufigkeit und letztem Kochdatum. Gut bewertete Rezepte lassen sich wieder einplanen: das vollständige Rezept (recipe) unverändert mit gleichem key in den Plan übernehmen, oder per tandoorRecipeId referenzieren.',
      inputSchema: {
        minRating: z.enum(RATINGS).optional().describe('again = nur Favoriten, ok = ok und besser'),
        diet: z.enum(['vegetarian', 'fish', 'meat']).optional(),
        notCookedSince: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Nur Rezepte, die seit diesem Datum nicht gekocht wurden'),
        includeRecipe: z.boolean().optional().describe('Vollständiges Rezept mitliefern (Standard: nein)'),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (a) => {
      const recipes = d.service.knownRecipes({ minRating: a.minRating, diet: a.diet, notCookedSince: a.notCookedSince, limit: a.limit ?? 50 }).map((r) => (a.includeRecipe ? r : { ...r, recipe: undefined }));
      log('get_known_recipes', true, `${recipes.length} Treffer`);
      return text({ recipes });
    },
  );

  server.registerTool(
    'search_recipes',
    { description: 'Sucht Rezepte nach Name: in den bekannten Rezepten der App und (nur lesend) in Tandoor. Treffer aus Tandoor lassen sich per tandoorRecipeId in einen Plan aufnehmen.', inputSchema: { query: z.string().min(1).max(100) } },
    async ({ query }) => {
      const q = query.toLowerCase();
      const known = d.service.knownRecipes().filter((r) => r.name.toLowerCase().includes(q)).slice(0, 15).map((r) => ({ key: r.key, name: r.name, tandoorRecipeId: r.tandoorRecipeId, rating: r.rating, timesCooked: r.timesCooked }));
      let tandoor: { id: number; name: string; rating: number | null }[] = [];
      let tandoorError: string | null = null;
      if (d.tandoor?.port) {
        try {
          tandoor = await d.tandoor.port.searchRecipes(query, 15);
        } catch {
          tandoorError = 'Tandoor nicht erreichbar';
        }
      }
      log('search_recipes', true, `${known.length}+${tandoor.length}`);
      return text({ known, tandoor, tandoorError });
    },
  );

  return server;
}

function bearerOk(req: FastifyRequest, expected: string): boolean {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Einfaches Fenster: höchstens `max` Ereignisse je Schlüssel pro Minute. */
function limiter(max: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = Date.now();
    if (hits.size > 500) for (const [k, v] of hits) if (v.every((x) => t - x >= 60_000)) hits.delete(k);
    const arr = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (arr.length >= max) {
      hits.set(key, arr);
      return false;
    }
    arr.push(t);
    hits.set(key, arr);
    return true;
  };
}

export function registerMcp(app: FastifyInstance, d: McpDeps): void {
  const authFail = limiter(10);
  const calls = limiter(120);

  app.route({
    method: ['GET', 'DELETE'],
    url: '/mcp',
    handler: async (_req, reply) => reply.code(405).header('Allow', 'POST').send({ jsonrpc: '2.0', error: { code: -32000, message: 'Nur POST (zustandsloser Modus).' }, id: null }),
  });

  app.post('/mcp', { bodyLimit: 512 * 1024 }, async (req, reply) => {
    if (!bearerOk(req, d.token)) {
      if (!authFail(req.ip)) return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited', message: 'Zu viele Fehlversuche.' });
      return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized', message: 'Token fehlt oder ist falsch.' });
    }
    if (!calls('mcp')) return reply.code(429).header('Retry-After', '30').send({ error: 'rate_limited', message: 'Zu viele Anfragen.' });
    const server = createMcpServer(d);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req.raw, reply.raw, req.body);
    } catch (e) {
      req.log.error({ err: e instanceof Error ? e.message : String(e) }, 'mcp');
      if (!reply.raw.headersSent) reply.raw.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Interner Fehler' }, id: null }));
    }
  });
}

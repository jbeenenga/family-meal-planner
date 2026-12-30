import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { PlanService } from '../src/domain/planService.js';
import { buildApp } from '../src/server/app.js';
import { openDb } from '../src/store/db.js';
import { loadConfig } from '../src/config.js';
import { MockTandoor } from '../src/tandoor/mock.js';
import { TandoorSync } from '../src/tandoor/sync.js';

const example = () => JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8'));
const TOKEN = 'x'.repeat(40);

let app: FastifyInstance;
let url: string;
let service: PlanService;
let db: ReturnType<typeof openDb>;
let mock: MockTandoor;

beforeEach(async () => {
  db = openDb(':memory:');
  service = new PlanService(db);
  mock = new MockTandoor();
  app = buildApp({
    config: loadConfig({ IMPORT_TOKEN: 'geheim-geheim' }),
    service,
    tandoor: { sync: new TandoorSync(db, service, mock, { write: true, mealPlan: true }), baseUrl: 'http://t', write: true, port: mock },
    mcp: { token: TOKEN, db },
    now: () => new Date('2027-01-06T10:00:00Z'),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}/mcp`;
});
afterEach(async () => {
  await app.close();
});

async function connect(token = TOKEN) {
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const call = async (c: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const raw = r.content[0]!.text;
  let data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { isError: !!r.isError, data };
};

describe('MCP', () => {
  it('ohne oder mit falschem Token: 401', async () => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain('Bearer');
    await expect(connect('falsch')).rejects.toThrow();
  });

  it('bietet genau die vorgesehenen Werkzeuge an, ohne Lösch- und Bring!-Werkzeug', async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['get_known_recipes', 'get_plan_schema', 'get_recent_meals', 'get_week_plan', 'save_week_plan', 'search_recipes']);
    await c.close();
  });

  it('save_week_plan: Fehler mit Feldpfad, dryRun, speichern, idempotent', async () => {
    const c = await connect();
    const bad = example();
    bad.meals[0].date = '2027-02-01';
    const e = await call(c, 'save_week_plan', { plan: bad });
    expect(e.isError).toBe(true);
    expect(e.data.issues[0].path).toMatch(/^\/meals\/0/);
    expect((await call(c, 'save_week_plan', { plan: example(), dryRun: true })).data).toMatchObject({ status: 'created', dryRun: true });
    expect(service.listWeeks()).toEqual([]);
    expect((await call(c, 'save_week_plan', { plan: example() })).data).toMatchObject({ status: 'created', version: 1 });
    expect((await call(c, 'save_week_plan', { plan: example() })).data.status).toBe('unchanged');
    await c.close();
  });

  it('Lesewerkzeuge: Plan, bekannte Rezepte mit Bewertung, Suche, letzte Gerichte', async () => {
    service.import(example());
    service.setState('2027-01-04', '2027-01-05', 'lunch', { rating: 'again', note: 'top' });
    const c = await connect();
    expect((await call(c, 'get_week_plan')).data.plan.meals).toHaveLength(7);
    expect((await call(c, 'get_week_plan', { weekStart: '2030-01-07' })).isError).toBe(true);
    const known = (await call(c, 'get_known_recipes', { minRating: 'again', includeRecipe: true })).data.recipes;
    expect(known).toHaveLength(1);
    expect(known[0].recipe.steps.length).toBeGreaterThan(0);
    const recent = (await call(c, 'get_recent_meals')).data.meals;
    expect(recent.find((m: { rating: string | null }) => m.rating === 'again')).toMatchObject({ note: 'top' });
    const name = known[0].name.split(' ')[0];
    expect((await call(c, 'search_recipes', { query: name })).data.known.length).toBeGreaterThan(0);
    expect((await call(c, 'get_plan_schema')).data.$schema).toBeTruthy();
    await c.close();
    const log = db.prepare('SELECT tool FROM mcp_log').all() as { tool: string }[];
    expect(log.length).toBeGreaterThan(3);
    expect(JSON.stringify(log)).not.toContain(TOKEN);
  });
});

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { PlanService } from '../domain/planService.js';
import { validatePlan } from '../domain/validate.js';
import { openDb } from '../store/db.js';
import { buildApp } from './app.js';

const config = loadConfig();
const db = openDb(config.databasePath);
const service = new PlanService(db);

// Startinhalt: Beispielplan, solange noch nichts gespeichert ist
const examplePath = fileURLToPath(new URL('../../beispielplan.json', import.meta.url));
if (service.listWeeks().length === 0 && process.env.SEED_EXAMPLE !== 'false' && existsSync(examplePath)) {
  const r = validatePlan(JSON.parse(readFileSync(examplePath, 'utf8')));
  if (r.ok) service.import(r.plan);
}

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));
const app = buildApp({ config, service, webRoot, logger: true });

const close = async () => {
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGTERM', close);
process.on('SIGINT', close);

app.listen({ port: config.port, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

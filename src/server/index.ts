import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { PlanService } from '../domain/planService.js';
import { validatePlan } from '../domain/validate.js';
import { openDb } from '../store/db.js';
import { TandoorClient } from '../tandoor/client.js';
import { TandoorSync } from '../tandoor/sync.js';
import type { TandoorPort } from '../tandoor/port.js';
import { HaShopping } from '../shopping/ha.js';
import { ShoppingService } from '../shopping/service.js';
import { buildApp } from './app.js';
import { ImmichClient } from '../immich/client.js';
import { SettingsStore } from '../domain/settings.js';
import { GeminiClient } from '../llm/gemini.js';
import { Planner } from '../planner/planner.js';
import { CalendarService } from '../calendar/service.js';
import { createWasteProvider, WASTE_PROVIDERS } from '../waste/providers.js';
import { WasteService } from '../waste/service.js';

const config = loadConfig();
const db = openDb(config.databasePath);
const service = new PlanService(db);

// Startinhalt: Beispielplan, solange noch nichts gespeichert ist
const examplePath = fileURLToPath(new URL('../../beispielplan.json', import.meta.url));
if (service.listWeeks().length === 0 && process.env.SEED_EXAMPLE === 'true' && existsSync(examplePath)) {
  const r = validatePlan(JSON.parse(readFileSync(examplePath, 'utf8')));
  if (r.ok) service.import(r.plan);
}

// Mit gesetztem Passwort nie ungeschützt starten, auch wenn es zu kurz ist
if (config.dashboardPassword && config.dashboardPassword.length < 8) {
  console.error('DASHBOARD_PASSWORD ist zu kurz (mindestens 8 Zeichen). Start abgebrochen.');
  process.exit(1);
}

let tandoor: { sync: TandoorSync; baseUrl: string; write: boolean; port?: TandoorPort } | undefined;
if (config.tandoorEnabled) {
  if (!config.tandoorUrl || !config.tandoorToken) {
    console.error('TANDOOR_ENABLED ist gesetzt, aber TANDOOR_URL oder TANDOOR_TOKEN fehlt. Tandoor bleibt aus.');
  } else {
    const client = new TandoorClient({
      baseUrl: config.tandoorUrl,
      token: config.tandoorToken,
      mealTypeName: config.tandoorMealType,
      allowWrite: config.tandoorWrite,
    });
    tandoor = {
      port: client,
      sync: new TandoorSync(db, service, client, { write: config.tandoorWrite, mealPlan: config.tandoorMealPlan }),
      baseUrl: config.tandoorUrl,
      write: config.tandoorWrite,
    };
  }
}

let shopping: ShoppingService | undefined;
if (config.haEnabled) {
  if (!config.haUrl || !config.haToken) {
    console.error('HA_ENABLED ist gesetzt, aber HA_URL oder HA_TOKEN fehlt. Bring! bleibt aus.');
  } else {
    shopping = new ShoppingService(db, service, new HaShopping({ baseUrl: config.haUrl, token: config.haToken, entityId: config.haTodoEntity, allowWrite: config.haWrite }), config.haWrite);
  }
}

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));
let mcp: { token: string; db: typeof db } | undefined;
if (config.mcpToken) {
  if (config.mcpToken.length < 32) console.error('MCP_TOKEN ist zu kurz (mindestens 32 Zeichen). MCP bleibt aus.');
  else mcp = { token: config.mcpToken, db };
}

let immich: ImmichClient | undefined;
if (config.immichEnabled) {
  if (!config.immichUrl || !config.immichApiKey) console.error('IMMICH_ENABLED ist gesetzt, aber IMMICH_URL oder IMMICH_API_KEY fehlt. Diashow bleibt aus.');
  else immich = new ImmichClient({ baseUrl: config.immichUrl, apiKey: config.immichApiKey });
}

const settings = new SettingsStore(db);
const llm = config.geminiApiKey ? new GeminiClient({ apiKey: config.geminiApiKey, model: config.geminiModel, baseUrl: config.geminiBaseUrl || undefined, requestsPerMinute: config.geminiRpm, thinkingLevel: config.geminiThinking }) : undefined;
const planner = llm ? new Planner(llm, service, settings) : undefined;

// Gleiches Modell: derselbe Client, damit sich beide das Limit pro Minute teilen
const iconLlm = config.geminiApiKey && config.calendarIcons ? (config.geminiIconModel === config.geminiModel ? llm : new GeminiClient({ apiKey: config.geminiApiKey, model: config.geminiIconModel, baseUrl: config.geminiBaseUrl || undefined, requestsPerMinute: config.geminiRpm, thinkingLevel: config.geminiThinking })) : undefined;
const calendar = config.calendarUrls.length || config.calendarBirthdayUrls.length ? new CalendarService(settings, { urls: config.calendarUrls, birthdayUrls: config.calendarBirthdayUrls, iconLlm }) : undefined;

let waste: WasteService | undefined;
if (config.wasteUrl) {
  const provider = createWasteProvider(config.wasteProvider, { url: config.wasteUrl });
  if (!provider) console.error(`WASTE_PROVIDER „${config.wasteProvider}“ ist unbekannt (möglich: ${WASTE_PROVIDERS.join(', ')}). Abfuhrtermine bleiben aus.`);
  else waste = new WasteService(settings, provider);
}

const app = buildApp({ config, service, webRoot, tandoor, shopping, mcp, immich, planner, calendar, waste, settings, logger: true });

// Abfuhrtermine: der Dienst lädt nur monatlich neu; der häufigere Takt holt Fehlschläge und das neue Jahr nach
if (waste) {
  const w = waste;
  const sync = () => void w.refresh().catch(() => undefined);
  setInterval(sync, 12 * 60 * 60 * 1000).unref();
  setTimeout(sync, 2000).unref();
}

// Kalender regelmäßig abrufen (Standard alle 15 Minuten); bei Fehlern bleibt der letzte Stand sichtbar
if (calendar) {
  const poll = () => void calendar.refresh().catch(() => undefined);
  setInterval(poll, config.calendarRefreshMinutes * 60 * 1000).unref();
  setTimeout(poll, 3000).unref();
}

// Offene Übertragungen regelmäßig wiederholen (Tandoor war evtl. nicht erreichbar)
if (tandoor) {
  const t = tandoor;
  const retry = () => {
    const s = t.sync.status();
    if (s.failed + s.pending + s.feedbackPending === 0) return;
    void (async () => {
      for (const w of service.listWeeks().slice(0, 8)) {
        if (s.failed + s.pending > 0) await t.sync.syncWeek(w).catch(() => undefined);
        await t.sync.syncFeedback(w).catch(() => undefined);
      }
    })();
  };
  setInterval(retry, 10 * 60 * 1000).unref();
  setTimeout(retry, 5000).unref();
}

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

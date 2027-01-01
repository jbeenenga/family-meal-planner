export interface Config {
  port: number;
  databasePath: string;
  importToken: string;
  tandoorEnabled: boolean;
  tandoorUrl: string;
  tandoorToken: string;
  /** false = Trockenlauf: Tandoor wird nur gelesen */
  tandoorWrite: boolean;
  tandoorMealPlan: boolean;
  tandoorMealType: string;
  haEnabled: boolean;
  haUrl: string;
  haToken: string;
  haTodoEntity: string;
  /** false = Probelauf: nichts wird an Bring! gesendet */
  haWrite: boolean;
  /** Statischer Bearer-Token für /mcp (mind. 32 Zeichen); leer = MCP aus */
  mcpToken: string;
  /** Gemini für die Planung; leerer Key = Planung im Dashboard aus */
  geminiApiKey: string;
  geminiModel: string;
  geminiIconModel: string;
  geminiRpm: number;
  trustProxy: boolean;
  dashboardPassword: string;
  sessionDays: number;
  geminiThinking: string;
  geminiBaseUrl: string;
  /** Geheime iCal-Adressen, durch Komma getrennt; leer = Kalender aus */
  calendarUrls: string[];
  calendarBirthdayUrls: string[];
  calendarRefreshMinutes: number;
  /** Gemini wählt je Terminnamen einmalig ein Emoji (benötigt GEMINI_API_KEY) */
  calendarIcons: boolean;
  /** Müllabfuhr: Name des Providers (siehe src/waste/providers.ts) */
  wasteProvider: string;
  /** Adresse des Abfuhrkalenders; leer = aus */
  wasteUrl: string;
  immichEnabled: boolean;
  immichUrl: string;
  immichApiKey: string;
}

const bool = (v: string | undefined, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(v.toLowerCase()));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    databasePath: env.DATABASE_PATH ?? './data/wochenplaner.db',
    importToken: env.IMPORT_TOKEN ?? '',
    tandoorEnabled: bool(env.TANDOOR_ENABLED),
    tandoorUrl: env.TANDOOR_URL ?? '',
    tandoorToken: env.TANDOOR_TOKEN ?? '',
    tandoorWrite: bool(env.TANDOOR_WRITE),
    tandoorMealPlan: bool(env.TANDOOR_MEALPLAN_ENABLED, true),
    tandoorMealType: env.TANDOOR_MEAL_TYPE ?? 'Mittagessen',
    haEnabled: bool(env.HA_ENABLED),
    haUrl: env.HA_URL ?? '',
    haToken: env.HA_TOKEN ?? '',
    haTodoEntity: env.HA_TODO_ENTITY ?? 'todo.einkaufen',
    haWrite: bool(env.HA_WRITE),
    mcpToken: env.MCP_TOKEN ?? '',
    geminiApiKey: env.GEMINI_API_KEY ?? '',
    geminiModel: env.GEMINI_MODEL ?? 'gemini-3.5-flash',
    dashboardPassword: env.DASHBOARD_PASSWORD ?? '',
    sessionDays: Math.min(365, Math.max(1, Number(env.SESSION_DAYS) || 180)),
    trustProxy: env.TRUST_PROXY === 'true',
    geminiRpm: env.GEMINI_RPM === undefined || env.GEMINI_RPM === '' ? 5 : Math.max(0, Number(env.GEMINI_RPM) || 0),
    geminiThinking: env.GEMINI_THINKING ?? 'low',
    geminiIconModel: env.GEMINI_ICON_MODEL ?? 'gemini-3.5-flash-lite',
    geminiBaseUrl: env.GEMINI_BASE_URL ?? '',
    calendarUrls: (env.CALENDAR_ICAL_URLS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    calendarBirthdayUrls: (env.CALENDAR_BIRTHDAY_ICAL_URLS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    calendarRefreshMinutes: Math.max(5, Number(env.CALENDAR_REFRESH_MINUTES ?? 15) || 15),
    calendarIcons: bool(env.CALENDAR_ICONS, true),
    wasteProvider: (env.WASTE_PROVIDER ?? '').trim().toLowerCase() || 'ical',
    wasteUrl: (env.WASTE_URL ?? '').trim(),
    immichEnabled: bool(env.IMMICH_ENABLED),
    immichUrl: env.IMMICH_URL ?? '',
    immichApiKey: env.IMMICH_API_KEY ?? '',
  };
}

export interface Config {
  port: number;
  databasePath: string;
  importToken: string;
  tandoorEnabled: boolean;
  haEnabled: boolean;
}

const bool = (v: string | undefined, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(v.toLowerCase()));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    databasePath: env.DATABASE_PATH ?? './data/wochentisch.db',
    importToken: env.IMPORT_TOKEN ?? '',
    tandoorEnabled: bool(env.TANDOOR_ENABLED),
    haEnabled: bool(env.HA_ENABLED),
  };
}

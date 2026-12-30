import type { Db } from '../store/db.js';
import { DEFAULT_SLIDESHOW, normalizeSlideshow, type SlideshowSettings } from './slideshow.js';

/** Einstellungen in SQLite (ohne Datenbank: nur im Speicher, für Tests). */
export class SettingsStore {
  private mem = new Map<string, string>();
  constructor(private readonly db: Db | null = null) {}

  private read(key: string): string | undefined {
    if (!this.db) return this.mem.get(key);
    return (this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)?.value;
  }

  private write(key: string, value: string): void {
    if (!this.db) this.mem.set(key, value);
    else this.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  }

  slideshow(): SlideshowSettings {
    const raw = this.read('slideshow');
    if (!raw) return DEFAULT_SLIDESHOW;
    try {
      return normalizeSlideshow(JSON.parse(raw));
    } catch {
      return DEFAULT_SLIDESHOW;
    }
  }

  setSlideshow(patch: unknown): SlideshowSettings {
    const next = normalizeSlideshow(patch, this.slideshow());
    this.write('slideshow', JSON.stringify(next));
    return next;
  }
}

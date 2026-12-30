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

  private memPrefs: { id: number; text: string }[] = [];

  /** Feste Vorlieben und Abneigungen der Familie, fließen in jede Planung ein. */
  preferences(): { id: number; text: string }[] {
    if (!this.db) return [...this.memPrefs];
    return this.db.prepare('SELECT id, text FROM preferences ORDER BY id').all() as { id: number; text: string }[];
  }

  addPreference(text: string): { id: number; text: string } | null {
    const t = text.trim().slice(0, 300);
    if (!t) return null;
    const existing = this.preferences().find((p) => p.text.toLowerCase() === t.toLowerCase());
    if (existing) return existing;
    if (this.preferences().length >= 100) return null;
    if (!this.db) {
      const p = { id: this.memPrefs.length + 1, text: t };
      this.memPrefs.push(p);
      return p;
    }
    const r = this.db.prepare('INSERT INTO preferences (text, created_at) VALUES (?,?)').run(t, new Date().toISOString());
    return { id: Number(r.lastInsertRowid), text: t };
  }

  removePreference(id: number): void {
    if (!this.db) this.memPrefs = this.memPrefs.filter((p) => p.id !== id);
    else this.db.prepare('DELETE FROM preferences WHERE id=?').run(id);
  }

  getJson<T>(key: string): T | null {
    const raw = this.read(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  setJson(key: string, value: unknown): void {
    this.write(key, JSON.stringify(value));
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

import type { Db } from '../store/db.js';
import type { PlanService } from '../domain/planService.js';
import type { ShoppingPort } from './port.js';

export type ItemStatus = 'new' | 'on_list' | 'sent';

export interface PreviewItem {
  name: string;
  quantity: string | null;
  department: string | null;
  status: ItemStatus;
  /** Beschreibung, die schon in Bring! steht (bei on_list) */
  existing: string | null;
}

export interface Preview {
  weekStart: string;
  enabled: boolean;
  write: boolean;
  /** Fehler beim Lesen der Bring!-Liste; Senden ist dann gesperrt */
  listError: string | null;
  items: PreviewItem[];
}

export interface SendResult {
  dryRun: boolean;
  sent: string[];
  skipped: { name: string; reason: 'on_list' | 'sent' | 'unknown' }[];
  failed: { name: string; error: string }[];
}

export const keyOf = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export class ShoppingService {
  private readonly busy = new Set<string>();

  constructor(
    private readonly db: Db,
    private readonly plans: PlanService,
    private readonly port: ShoppingPort | null,
    private readonly write: boolean,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get enabled(): boolean {
    return this.port !== null;
  }

  async preview(weekStart: string): Promise<Preview | null> {
    const stored = this.plans.get(weekStart);
    if (!stored) return null;
    const buy = (stored.plan.shoppingList ?? []).filter((i) => !i.pantry);
    const sent = new Set(
      (this.db.prepare('SELECT name_key FROM bring_sent WHERE week_start = ?').all(weekStart) as { name_key: string }[]).map((r) => r.name_key),
    );
    let onList = new Map<string, string | null>();
    let listError: string | null = null;
    if (this.port) {
      try {
        onList = new Map((await this.port.listOpenItems()).map((i) => [keyOf(i.name), i.description]));
      } catch (e) {
        listError = e instanceof Error ? e.message : String(e);
      }
    }
    const items: PreviewItem[] = buy.map((i) => {
      const k = keyOf(i.name);
      const status: ItemStatus = sent.has(k) ? 'sent' : onList.has(k) ? 'on_list' : 'new';
      return { name: i.name, quantity: i.quantity ?? null, department: i.department ?? null, status, existing: onList.get(k) ?? null };
    });
    return { weekStart, enabled: this.enabled, write: this.write, listError, items };
  }

  /** Sendet die gewählten Artikel. Schon gesendete oder schon vorhandene werden nie angefasst. */
  async send(weekStart: string, names: string[]): Promise<SendResult | { error: 'busy' | 'no_plan' | 'disabled' | 'list_unreadable'; message: string }> {
    if (!this.port) return { error: 'disabled', message: 'Die Bring!-Anbindung ist abgeschaltet.' };
    if (this.busy.has(weekStart)) return { error: 'busy', message: 'Es läuft schon eine Übertragung für diese Woche.' };
    this.busy.add(weekStart);
    try {
      const pv = await this.preview(weekStart);
      if (!pv) return { error: 'no_plan', message: 'Für diese Woche gibt es keinen Plan.' };
      if (pv.listError) return { error: 'list_unreadable', message: `Die Bring!-Liste ist nicht lesbar: ${pv.listError}` };
      const wanted = new Set(names.map(keyOf));
      const res: SendResult = { dryRun: !this.write, sent: [], skipped: [], failed: [] };
      const insert = this.db.prepare('INSERT OR IGNORE INTO bring_sent (week_start, name_key, name, quantity, sent_at) VALUES (?,?,?,?,?)');
      for (const it of pv.items) {
        if (!wanted.has(keyOf(it.name))) continue;
        if (it.status !== 'new') {
          res.skipped.push({ name: it.name, reason: it.status });
          continue;
        }
        if (!this.write) {
          res.sent.push(it.name);
          continue;
        }
        try {
          await this.port.addItem(it.name, it.quantity);
          insert.run(weekStart, keyOf(it.name), it.name, it.quantity, this.now().toISOString());
          res.sent.push(it.name);
        } catch (e) {
          res.failed.push({ name: it.name, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
        }
      }
      const unknown = [...wanted].filter((k) => !pv.items.some((i) => keyOf(i.name) === k));
      for (const k of unknown) res.skipped.push({ name: k, reason: 'unknown' });
      return res;
    } finally {
      this.busy.delete(weekStart);
    }
  }

  /** Testartikel für den ersten echten Lauf: zeigt, wie Bring! Name und Menge darstellt. */
  async sendTestItem(): Promise<{ dryRun: boolean }> {
    if (!this.port) throw new Error('Die Bring!-Anbindung ist abgeschaltet.');
    if (this.write) await this.port.addItem('Wochenplaner Test', '2 Stück (Testartikel, bitte löschen)');
    return { dryRun: !this.write };
  }
}

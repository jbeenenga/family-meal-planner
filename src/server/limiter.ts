/**
 * Einfaches Fenster: höchstens `max` Ereignisse je Schlüssel pro Minute.
 * Der Aufruf zählt ein Ereignis; `blocked` fragt nur ab (für Zähler, die nur Fehlversuche erfassen).
 */
export function limiter(max: number) {
  const hits = new Map<string, number[]>();
  const recent = (key: string, t: number) => (hits.get(key) ?? []).filter((x) => t - x < 60_000);
  const allow = (key: string): boolean => {
    const t = Date.now();
    if (hits.size > 500) for (const [k, v] of hits) if (v.every((x) => t - x >= 60_000)) hits.delete(k);
    const arr = recent(key, t);
    const ok = arr.length < max;
    if (ok) arr.push(t);
    hits.set(key, arr);
    return ok;
  };
  return Object.assign(allow, { blocked: (key: string) => recent(key, Date.now()).length >= max });
}

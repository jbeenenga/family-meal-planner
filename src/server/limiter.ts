/** Einfaches Fenster: höchstens `max` Ereignisse je Schlüssel pro Minute. */
export function limiter(max: number) {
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


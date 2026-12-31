import { useLayoutEffect } from 'preact/hooks';

const MIN_DISTANCE = 80;
const MAX_DURATION = 800;

/** Kann ein Element zwischen `from` und `area` in Wischrichtung noch seitlich scrollen? */
function canScroll(from: Element | null, area: Element, dx: number): boolean {
  for (let el = from; el && el !== area; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue;
    if (dx < 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 1) return true;
  }
  return false;
}

/**
 * Dezente Knöpfe am linken und rechten Rand und Wischen auf der Seite. Senkrechtes Scrollen,
 * langsames Ziehen, mehrere Finger und seitliches Scrollen (Tabelle) lösen nichts aus.
 */
export function WeekNav({ prev, next }: { prev: string; next: string }) {
  useLayoutEffect(() => {
    const area = document.getElementById('main');
    if (!area) return;
    let from: { x: number; y: number; t: number; target: Element } | null = null;
    const start = (e: TouchEvent) => {
      const p = e.touches[0];
      from = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: Date.now(), target: e.target as Element } : null;
    };
    const end = (e: TouchEvent) => {
      const p = e.changedTouches[0];
      const f = from;
      from = null;
      if (!f || !p || Date.now() - f.t > MAX_DURATION) return;
      const dx = p.clientX - f.x;
      const dy = p.clientY - f.y;
      if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy) || canScroll(f.target, area, dx)) return;
      location.hash = dx < 0 ? next : prev;
    };
    const cancel = () => (from = null);
    area.addEventListener('touchstart', start, { passive: true });
    area.addEventListener('touchend', end, { passive: true });
    area.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      area.removeEventListener('touchstart', start);
      area.removeEventListener('touchend', end);
      area.removeEventListener('touchcancel', cancel);
    };
  }, [prev, next]);

  return (
    <>
      <a class="weeknav weeknav--prev" href={prev} aria-label="Vorherige Woche">‹</a>
      <a class="weeknav weeknav--next" href={next} aria-label="Nächste Woche">›</a>
    </>
  );
}

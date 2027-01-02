import { useEffect, useState } from 'preact/hooks';

/**
 * Anzeige (Standard) oder Planung, je Gerät gespeichert.
 * Im Anzeigemodus fehlen die Bedienelemente zum Ändern. Das verhindert versehentliche Änderungen, ist aber kein Zugriffsschutz.
 */
const KEY = 'wochenplaner:mode';
const EVENT = 'wochenplaner:mode-changed';

const isPlanning = (): boolean => localStorage.getItem(KEY) === 'planung';

export function setPlanning(on: boolean): void {
  localStorage.setItem(KEY, on ? 'planung' : 'anzeige');
  window.dispatchEvent(new Event(EVENT));
}

export function usePlanning(): boolean {
  const [planning, set] = useState(isPlanning);
  useEffect(() => {
    const f = () => set(isPlanning());
    window.addEventListener(EVENT, f);
    window.addEventListener('storage', f); // zweiter Tab
    return () => {
      window.removeEventListener(EVENT, f);
      window.removeEventListener('storage', f);
    };
  }, []);
  return planning;
}

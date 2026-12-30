import type { CalEvent } from './ics.js';

export interface Person {
  name: string;
  color: string;
}

export interface AssignedEvent {
  date: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
  title: string;
  /** Namen der zugeordneten Personen; leer = Familie/Sonstige */
  persons: string[];
  /** Passendes Emoji, falls schon ermittelt */
  icon?: string;
}

export const PALETTE = ['#c2410c', '#2563eb', '#15803d', '#9333ea', '#be185d', '#0e7490', '#a16207', '#4d7c0f'];

const SPLIT = /\s*(?:,|&|\+|\/|\bund\b)\s*/i;

/** "Jonas: Zahnarzt" -> Person Jonas, Titel "Zahnarzt". Mehrere Namen: "Jonas, Anna: Elternabend". */
export function assign(e: CalEvent, people: Person[]): AssignedEvent {
  const base = { date: e.date, start: e.start, end: e.end, allDay: e.allDay };
  const m = /^\s*([^:：]{1,80}?)\s*[:：]\s*(\S.*)$/.exec(e.title);
  if (m) {
    const names = m[1]!.split(SPLIT).filter(Boolean);
    const found = names.map((n) => people.find((p) => p.name.toLowerCase() === n.toLowerCase()));
    if (names.length > 0 && found.every(Boolean)) {
      return { ...base, title: m[2]!.trim(), persons: [...new Set(found.map((p) => p!.name))] };
    }
  }
  return { ...base, title: e.title.trim(), persons: [] };
}

import { useEffect, useState } from 'preact/hooks';

export interface Timer {
  id: number;
  label: string;
  endsAt: number;
  total: number;
  done: boolean;
}

let timers: Timer[] = [];
let nextId = 1;
let audio: AudioContext | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function beep() {
  try {
    audio ??= new AudioContext();
    for (let i = 0; i < 3; i++) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = 880;
      g.gain.value = 0.25;
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + i * 0.5);
      o.stop(audio.currentTime + i * 0.5 + 0.25);
    }
  } catch {
    /* kein Ton möglich */
  }
  navigator.vibrate?.([300, 150, 300]);
}

export function startTimer(label: string, seconds: number): void {
  // Beim Tippen (Nutzergeste) den Audiokontext freischalten
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    /* ignorieren */
  }
  timers = [...timers, { id: nextId++, label, endsAt: Date.now() + seconds * 1000, total: seconds, done: false }];
  emit();
}

export function addMinute(id: number): void {
  timers = timers.map((t) => (t.id === id ? { ...t, endsAt: t.endsAt + 60_000, done: false } : t));
  emit();
}

export function dismissTimer(id: number): void {
  timers = timers.filter((t) => t.id !== id);
  emit();
}

setInterval(() => {
  let changed = false;
  timers = timers.map((t) => {
    if (!t.done && Date.now() >= t.endsAt) {
      changed = true;
      beep();
      return { ...t, done: true };
    }
    return t;
  });
  if (changed || timers.some((t) => !t.done)) emit();
}, 500);

export function useTimers(): Timer[] {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return timers;
}

export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m % 60)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export const MAX_BYTES = 20 * 1024 * 1024;

export class TooLarge extends Error {}

/** Wie res.text(), bricht aber ab, sobald mehr als `max` Bytes ankommen (auch ohne Content-Length). */
export async function readText(res: Response, max: number): Promise<string> {
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  // Der Abbruch per throw beendet den Stream und damit den Download
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > max) throw new TooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** Fehlertext ohne Adresse: sie ist geheim bzw. verrät den Wohnort. */
export function fetchErrorText(e: unknown): string {
  if (e instanceof Error && /^HTTP \d+$/.test(e.message)) return e.message;
  if (e instanceof Error && e.name === 'TimeoutError') return 'Zeitüberschreitung';
  return e instanceof TooLarge ? 'zu groß' : 'nicht lesbar oder nicht erreichbar';
}

// Minimaler Gemini-Ersatz für Browsertests: liefert je gewünschtem Tag ein neues Testgericht.
import { createServer } from 'node:http';

let n = 0;
const recipe = () => {
  n++;
  return {
    key: `testgericht-${n}`,
    name: `Testgericht ${n}`,
    diet: 'vegetarian',
    servings: 3,
    totalMinutes: 20,
    ingredients: [{ name: 'Möhren', amount: 300, unit: 'g', step: 1 }, { name: 'Milch', amount: 200, unit: 'ml', step: 2 }],
    steps: ['Möhren schneiden.', 'Alles zusammen garen.'],
  };
};

createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.headers['x-goog-api-key'] !== 'fake-gemini-key') return void res.writeHead(403).end('{}');
    if (!/^\/v1beta\/models\/[^/]+:generateContent$/.test(req.url)) return void res.writeHead(404).end('{}');
    const prompt = JSON.parse(body).contents[0].parts[0].text;
    if (prompt.includes('Terminnamen:')) {
      const titles = [...prompt.split('Terminnamen:')[1].matchAll(/^- (.+)$/gm)].map((m) => m[1]);
      const icons = Object.fromEntries(titles.map((t) => [t, t === 'Zahnarzt' ? '🦷' : '📌']));
      res.setHeader('content-type', 'application/json');
      return void res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ icons }) }] }, finishReason: 'STOP' }] }));
    }
    const swap = /Ersetze das Mittagessen am (\d{4}-\d{2}-\d{2})/.exec(prompt);
    const dates = swap ? [swap[1]] : [...prompt.matchAll(/^- (\d{4}-\d{2}-\d{2}): /gm)].map((m) => m[1]);
    const meals = dates.map((date) => ({ date, why: 'Passt gut zur Woche', reuseKey: null, recipe: recipe() }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ meals }) }] }, finishReason: 'STOP' }] }));
  });
}).listen(3103, '127.0.0.1');

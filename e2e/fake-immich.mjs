// Minimaler Immich-Ersatz für Browsertests: Favoritenliste und Vorschaubilder (SVG).
import { createServer } from 'node:http';

const ids = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'];
createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.headers['x-api-key'] !== 'fake-immich-key') return void res.writeHead(401).end('{}');
    if (req.url === '/api/search/metadata') {
      res.setHeader('content-type', 'application/json');
      return void res.end(JSON.stringify({ assets: { items: ids.map((id) => ({ id })), nextPage: null } }));
    }
    if (/^\/api\/assets\/[0-9a-f-]+\/thumbnail/.test(req.url)) {
      res.setHeader('content-type', 'image/svg+xml');
      // Hochkantbild (400x1200) mit Rahmen, damit sichtbar ist, ob es ganz angezeigt wird
      return void res.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="1200"><rect width="400" height="1200" fill="#2a6"/><rect x="6" y="6" width="388" height="1188" fill="none" stroke="#fff" stroke-width="12"/></svg>');
    }
    res.writeHead(404).end('{}');
  });
}).listen(3102, '127.0.0.1');

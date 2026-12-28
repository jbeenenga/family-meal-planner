// Minimaler Home-Assistant-Ersatz für Browsertests: todo.get_items und todo.add_item im Speicher.
import { createServer } from 'node:http';

const items = [{ uid: '1', summary: 'Milch', description: '2 l' }];
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer fake-ha-token') return void res.writeHead(401).end('{}');
    if (req.url.startsWith('/api/services/todo/get_items')) {
      return void res.end(JSON.stringify({ changed_states: [], service_response: { 'todo.einkaufen': { items } } }));
    }
    if (req.url === '/api/services/todo/add_item') {
      const b = JSON.parse(body);
      items.push({ uid: String(items.length + 1), summary: b.item, description: b.description ?? null });
      return void res.end('[]');
    }
    res.writeHead(404).end('{}');
  });
}).listen(3101, '127.0.0.1');

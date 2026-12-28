import type { ListItem, ShoppingPort } from './port.js';

export class MockShopping implements ShoppingPort {
  items: ListItem[] = [];
  down = false;
  failFor = new Set<string>();
  added: string[] = [];

  async listOpenItems() {
    if (this.down) throw new Error('Home Assistant nicht erreichbar');
    return [...this.items];
  }

  async addItem(name: string, description: string | null) {
    if (this.down) throw new Error('Home Assistant nicht erreichbar');
    if (this.failFor.has(name)) throw new Error('Home Assistant /api/services/todo/add_item: HTTP 500');
    this.added.push(name);
    this.items.push({ name, description });
  }
}

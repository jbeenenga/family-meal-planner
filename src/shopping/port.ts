export interface ListItem {
  uid?: string;
  name: string;
  description: string | null;
}

/** Die Einkaufsliste hinter Home Assistant (Bring!). Echte Anbindung und Mock erfüllen dieselbe Schnittstelle. */
export interface ShoppingPort {
  /** Offene Artikel auf der Liste. */
  listOpenItems(): Promise<ListItem[]>;
  /** Fügt einen Artikel hinzu: Name als Eintrag, Menge als Beschreibung. */
  addItem(name: string, description: string | null): Promise<void>;
}

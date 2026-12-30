import type { RecipeFull, ShoppingItem } from './types.js';

const PANTRY = /^(salz|pfeffer|zucker|olivenöl|rapsöl|sonnenblumenöl|öl|essig|balsamico|mehl|speisestärke|backpulver|muskat|majoran|oregano|thymian|paprikapulver|kreuzkümmel|kurkuma|zimt|curry|chili|gemüsebrühe|brühe|tomatenmark|senf|sojasauce|tamari|honig|haferflocken|vanille)/i;
const DEPT: [string, RegExp][] = [
  ['Fleisch und Fisch', /(lachs|fisch|forelle|thunfisch|garnele|hähnchen|huhn|pute|rind|schwein|hack|wurst|schinken|speck|fleisch|gulasch|schnitzel)/i],
  ['Kühlregal', /(milch|sahne|joghurt|quark|käse|mozzarella|parmesan|feta|butter|ei(er)?$|eier|frischkäse|schmand|creme|skyr|tofu|crème)/i],
  ['Tiefkühl', /(tiefkühl|tk-|eis$)/i],
  ['Trockenwaren', /(nudel|spaghetti|reis|linsen|bohnen|kichererbsen|couscous|bulgur|mehl|dosen|passierte|tomaten (stück|passiert)|mais|haferflocken|brot|tortilla|wrap|fladen|pizza|cracker|müsli|nüsse|mandel|semmelbrösel|apfelmus|oliven)/i],
  ['Obst und Gemüse', /(kartoffel|möhre|karotte|zwiebel|knoblauch|ingwer|spinat|brokkoli|paprika|lauch|apfel|äpfel|zitrone|limette|tomate|gurke|salat|zucchini|aubergine|pilz|champignon|kürbis|kohl|fenchel|sellerie|petersilie|schnittlauch|basilikum|koriander|dill|banane|birne|beere|orange|avocado|rote bete|süßkartoffel|rohkost|radieschen|erbsen)/i],
];

const fmt = (n: number) => (Math.round(n * 100) / 100).toString().replace('.', ',');

/** Einkaufsliste aus den Zutaten: gleiche Zutat+Einheit wird addiert, Vorrat und Abteilung per Stichwort. */
export function deriveShoppingList(recipes: RecipeFull[]): ShoppingItem[] {
  const acc = new Map<string, { name: string; unit: string | null; amount: number | null; count: number }>();
  for (const r of recipes) {
    for (const ing of r.ingredients) {
      const name = ing.name.trim();
      const key = `${name.toLowerCase()}|${ing.unit ?? ''}`;
      const cur = acc.get(key) ?? { name, unit: ing.unit ?? null, amount: null, count: 0 };
      const a = ing.amountMax ?? ing.amount;
      if (a != null) cur.amount = (cur.amount ?? 0) + a;
      cur.count++;
      acc.set(key, cur);
    }
  }
  return [...acc.values()]
    .map((i): ShoppingItem => {
      const dept = DEPT.find(([, re]) => re.test(i.name))?.[0] ?? null;
      return {
        name: i.name,
        quantity: i.amount != null ? `${fmt(i.amount)}${i.unit ? ' ' + i.unit : ''}` : null,
        department: dept,
        pantry: PANTRY.test(i.name),
      };
    })
    .sort((a, b) => (a.department ?? 'zzz').localeCompare(b.department ?? 'zzz', 'de') || a.name.localeCompare(b.name, 'de'))
    .slice(0, 300);
}

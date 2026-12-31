# Anbindung des Skills `familien-wochenplan`

So muss der Skill angepasst werden, damit er Wochenpläne direkt an den Wochenplaner übergibt. Maßgeblich ist das Schema `schema/plan.schema.json` (auch live unter `GET /api/schema`). Ein vollständiges Beispiel liegt in `beispielplan.json`.

> **Stand:** Der Weg über REST (`POST /api/plans`) und die Import-Seite funktioniert heute. Die MCP-Werkzeuge unten sind **Phase 4 – Namen und Parameter vorgesehen**, noch nicht umgesetzt; Details können sich bis zur Fertigstellung ändern.

## Ablauf (mit MCP, Phase 4)

1. **Planung vorbereiten:** `get_recent_meals` (Gerichte der letzten Wochen mit Bewertungen, Phase 5) und `get_known_recipes` (bereits bekannte Rezepte mit `key` bzw. `tandoorRecipeId`) aufrufen, damit Wiederholungen vermieden und Beliebtes wieder eingeplant wird.
2. **Schema holen:** `get_plan_schema` liefert das aktuelle Schema mit kurzem Beispiel. Der Skill richtet sich nach dieser Ausgabe, nicht nach dem Gedächtnis.
3. **Plan erstellen** und der Familie wie bisher zur Abstimmung zeigen.
4. **Speichern:** `save_week_plan` mit dem Plan-JSON. Antwort: Link zum Dashboard und Status (`created`, `replaced`, `unchanged`).
5. **Validierungsfehler:** Lehnt der Server den Plan ab, nennt die Antwort je Problem einen **Feldpfad** (z. B. `/meals/2/recipe/ingredients/4/amount`) und eine verständliche Meldung. Der Skill korrigiert genau diese Stellen und ruft `save_week_plan` erneut auf. Nicht raten, nicht den ganzen Plan umbauen.
6. Optional `get_week_plan` zum Gegenlesen einer gespeicherten Woche.

Ein erneutes Speichern derselben Woche ersetzt den Plan (idempotent); die alte Fassung bleibt als Version erhalten, Bewertungen und Tandoor-Verknüpfungen unveränderter Gerichte bleiben bestehen.

| Werkzeug (Phase 4, vorgesehen) | Zweck |
|---|---|
| `get_plan_schema` | aktuelles Schema mit kurzem Beispiel |
| `save_week_plan` | Woche prüfen und speichern, gibt Link und Status zurück |
| `get_week_plan` | gespeicherte Woche lesen |
| `get_recent_meals` | Gerichte der letzten Wochen mit Bewertungen |
| `get_known_recipes` | bereits bekannte Rezepte (`key`, Name, `tandoorRecipeId`) |
| `search_recipes` | Rezepte in Tandoor suchen |

Es gibt bewusst **kein** Werkzeug zum Löschen und keines, das direkt an Bring! sendet.

## Connector in claude.ai einrichten

Laut [Anthropics Dokumentation zur Connector-Anmeldung](https://claude.com/docs/connectors/building/authentication) und der [Hilfeseite zu eigenen Connectoren](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp) (abgerufen am 31.12.2026) nimmt ein eigener Connector einen festen Token im Header an. Ein OAuth-Server ist dafür nicht nötig.

> Mit dem Wochenplaner selbst ist das **noch nicht ausprobiert**.

1. MCP-Host wie im README unter „Reverse Proxy“ einrichten. Er muss aus dem öffentlichen Internet per HTTPS auf Port 443 erreichbar sein, denn die Anfragen kommen von Anthropics Servern, nicht vom Handy.
2. In claude.ai unter [Anpassen → Connectors](https://claude.ai/customize/connectors) einen eigenen Connector mit der Adresse `https://mcp.example.com/mcp` hinzufügen.
3. Als Anmeldeart **API key** wählen, unter „Send as“ **Authorization: Bearer**, und den Wert von `MCP_TOKEN` einfügen (ohne „Bearer“ davor).
4. In einem neuen Chat, auch in der Handy-App, etwa „Zeig mir das Plan-Schema“ fragen.

In Team- und Enterprise-Konten nutzen alle Mitglieder denselben Token.

## Plan-JSON

Oberste Ebene (keine weiteren Felder erlaubt):

| Feld | Pflicht | Beschreibung |
|---|---|---|
| `schemaVersion` | ja | immer `1` |
| `weekStart` | ja | Montag der Woche, `YYYY-MM-DD` |
| `title` | nein | Titel, bis 120 Zeichen |
| `notes` | nein | Liste von `{ "date": "YYYY-MM-DD" \| null, "text": "…" }`; `date: null` gilt für die ganze Woche, z. B. Hinweis „Fisch am Vortag auftauen“ mit dem passenden Datum |
| `meals` | ja | 1 bis 21 Gerichte |
| `shoppingList` | nein | Einträge `{ "name", "quantity", "department", "pantry" }`; `pantry: true` = vermutlich im Haus |

Jedes Gericht in `meals`:

| Feld | Pflicht | Beschreibung |
|---|---|---|
| `date` | ja | `YYYY-MM-DD` |
| `mealType` | ja | derzeit nur `"lunch"` |
| `eaters` | nein | `{ "adults": n, "children": n }` (beide Pflicht, wenn `eaters` gesetzt ist) |
| `recipe` | ja | vollständiges Rezept **oder** Verweis, siehe unten |

### Vollständiges Rezept (`recipe` mit `key`)

Pflicht: `key`, `name`, `diet`, `servings`, `ingredients`, `steps`.

- `key`: stabile Kennung als Slug (`^[a-z0-9]+(-[a-z0-9]+)*$`, z. B. `linsen-dal`). Dieselbe Kennung bei jeder Planung für dasselbe Gericht verwenden; darüber ordnet die App Rezepte Tandoor, Bewertungen und Wiederholungen zu.
- `tandoorRecipeId` (optional, Ganzzahl oder `null`): bekannte Tandoor-ID, falls der Skill sie kennt.
- `name`, `diet` (`vegetarian` | `fish` | `meat`), `servings` (Zahl > 0), `totalMinutes` (optional, 1 bis 1440).
- `steps`: Liste von Texten, mindestens ein Schritt. Die Schrittnummern sind 1-basiert und werden für `ingredients[].step` gebraucht.
- `variant` (optional): Variante für Kinder bzw. Erwachsene, wird in der App abgesetzt dargestellt.
- `ingredients`: Liste, mindestens eine Zutat:
  - `name` (Pflicht)
  - `amount` (Zahl oder `null`), `amountMax` (Obergrenze bei Bereichen, z. B. 1 bis 2 EL), `unit` (Text oder `null`)
  - `group` (optional, Zutatengruppe, z. B. „Soße“)
  - `step` (optional, Ganzzahl ab 1): **Schritt, in dem die Zutat gebraucht wird.** Der Skill soll `step` setzen, damit Zutaten in Tandoor und in der Kochansicht beim passenden Schritt erscheinen.

### Verweis auf ein vorhandenes Rezept

- **Per Tandoor-ID:** `"recipe": { "tandoorRecipeId": 123 }` – kein `key`, sonst nichts. Die App lädt das Rezept aus Tandoor nach. Nur verwenden, wenn die ID sicher bekannt ist (aus `get_known_recipes` oder `search_recipes`).
- **Geplante Referenz auf bekannte Rezepte über den eigenen `key`:** Der Skill soll ein bereits bekanntes Gericht nicht neu erfinden, sondern mit dem `key` aus `get_known_recipes` planen. Heute verlangt das Schema bei Angabe eines `key` das vollständige Rezept; eine reine Referenz nur per `key` ist **geplant** (Phase 4) und noch nicht Teil des Schemas. Bis dahin: bekannte Rezepte vollständig mit gleichem `key` (und ggf. `tandoorRecipeId`) senden.

Es dürfen keine unbekannten Felder mitgeschickt werden (`additionalProperties: false`); sie führen zu einem Validierungsfehler.

### Minimalbeispiel

```json
{
  "schemaVersion": 1,
  "weekStart": "2026-01-05",
  "meals": [
    {
      "date": "2026-01-05",
      "mealType": "lunch",
      "eaters": { "adults": 2, "children": 2 },
      "recipe": {
        "key": "tomatensuppe",
        "name": "Tomatensuppe",
        "diet": "vegetarian",
        "servings": 4,
        "totalMinutes": 30,
        "ingredients": [
          { "name": "Tomaten, stückig", "amount": 800, "unit": "g", "step": 2 },
          { "name": "Zwiebel", "amount": 1, "step": 1 }
        ],
        "steps": ["Zwiebel würfeln und andünsten.", "Tomaten zugeben und 15 Minuten köcheln."]
      }
    },
    { "date": "2026-01-06", "mealType": "lunch", "recipe": { "tandoorRecipeId": 123 } }
  ]
}
```

## Einkaufsliste

Der Skill darf `shoppingList` im Plan mitliefern (Abteilung in `department`, Menge als Text in `quantity`, `pantry` für „vermutlich im Haus“). Er sendet **nichts direkt an Bring!**. Der Versand läuft ausschließlich im Dashboard: Vorschau, einzelne Artikel abwählen, dann „An Bring! senden“.

## Wenn der Server nicht erreichbar ist

1. Der Skill gibt den fertigen Plan als **JSON-Codeblock** aus (gültig nach Schema, `schemaVersion` 1), damit nichts verloren geht.
2. Er weist darauf hin: Das JSON kann auf der **Import-Seite** der App eingefügt oder als Datei hochgeladen werden (`https://planner.example.com/#/import`, Vorschau vor dem Speichern).
3. Der Plan wird nicht erneut „aus dem Gedächtnis“ gebaut; derselbe JSON-Text bleibt die Grundlage, auch für einen späteren zweiten Versuch.

Ist nur Tandoor oder Home Assistant gestört, gelingt der Import trotzdem; die Übertragung wird später wiederholt und der Status im Dashboard angezeigt. Der Skill muss darauf nicht reagieren.

## REST-Alternative

Ohne MCP geht derselbe Import per HTTP (Heimnetz/VPN, nicht öffentlich):

```sh
curl -X POST https://planner.example.com/api/plans \
  -H "Authorization: Bearer $IMPORT_TOKEN" \
  -H "Content-Type: application/json" \
  --data @plan.json
```

- `?dryRun=1` prüft, ohne zu speichern.
- Antworten: `201` neu angelegt, `200` ersetzt oder unverändert, `401` Token fehlt/falsch, `422` Validierungsfehler (Feld `issues` mit Feldpfad, `message` als lesbarer Text), `503` Import nicht konfiguriert.
- Das aktuelle Schema holt `GET /api/schema`.
- Das Token gehört nicht in den Skill-Text oder ins Repo; wer es braucht, hinterlegt es in der jeweiligen Umgebung.

## Checkliste für die Skill-Anpassung

- [ ] `schemaVersion: 1` und `weekStart` (Montag) setzen
- [ ] pro Gericht stabilen `key` (Slug) vergeben und wiederverwenden
- [ ] `ingredients[].step` setzen
- [ ] vor der Planung `get_recent_meals` / `get_known_recipes` nutzen (Phase 4/5)
- [ ] Validierungsfehler anhand der Feldpfade gezielt korrigieren
- [ ] bei nicht erreichbarem Server JSON ausgeben und auf `/#/import` verweisen
- [ ] Einkaufsliste nur im Plan mitliefern, nie direkt an Bring! senden

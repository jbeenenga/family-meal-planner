# Gemini für die Planung einrichten

Die Planung im Dashboard (Phase 7) nutzt die Gemini-API von Google. Der Key liegt nur auf deinem Server in der `.env`, nie im Browser.

## 1. API-Key erzeugen
1. Öffne <https://aistudio.google.com/apikey> und melde dich mit deinem Google-Konto an.
2. Bestätige bei Bedarf die Nutzungsbedingungen.
3. Klicke auf **„API-Schlüssel erstellen“** (Create API key). Wenn du gefragt wirst, wähle ein vorhandenes Google-Cloud-Projekt oder lass ein neues anlegen.
4. Kopiere den Key (beginnt meist mit `AIza…`). Behandle ihn wie ein Passwort: nicht in Chats, Screenshots oder Git.

Für das kostenlose Kontingent musst du **keine Zahlungsdaten** hinterlegen.

## 2. Kostenloses Kontingent und Datenschutz prüfen
- Die aktuellen Limits (Anfragen pro Minute/Tag, Tokens) zeigt AI Studio unter dem Key bzw. in der Rate-Limit-Ansicht. Sie ändern sich gelegentlich. Eine Wochenplanung braucht nur wenige Anfragen.
- Lies die Bedingungen unter <https://ai.google.dev/gemini-api/docs/pricing> und <https://ai.google.dev/gemini-api/terms>. Wichtig ist, ob Inhalte der **kostenlosen** Nutzung zur Verbesserung von Google-Produkten verwendet werden dürfen und ob das kostenlose Kontingent in deinem Land gilt. Gesendet werden Essenswünsche, Anzahl Personen, Rezepte und Vorlieben, keine Namen und keine Zugangsdaten.
- Wenn dir das nicht passt: Im Google-Cloud-Projekt eine Abrechnung aktivieren (bezahlte Stufe). Bei einer Planung pro Woche sind das voraussichtlich Cent-Beträge. Lege dort ein Budget-Limit fest.

## 3. In die `.env` eintragen
Öffne die Datei `.env` im Projektordner und ergänze (oder fülle) diese Zeilen:

```
GEMINI_API_KEY=dein-key
GEMINI_MODEL=gemini-flash-latest
```

- `GEMINI_MODEL` ist optional. Standard ist `gemini-flash-latest` (schnell, günstig, für diese Aufgabe gut genug). Modellnamen ändern sich: Lieferte Google „Modell nicht gefunden“, nimm den aktuellen Flash-Namen aus <https://ai.google.dev/gemini-api/docs/models>.
- Keine Anführungszeichen, keine Leerzeichen um das `=`.

## 4. Neu starten
```
docker compose up -d
```
Danach erscheint im Dashboard der Menüpunkt „Planen“. Ohne Key bleibt er ausgeblendet bzw. zeigt einen Hinweis.

## 5. Wenn es nicht klappt
| Meldung in der App | Ursache |
| --- | --- |
| „Gemini lehnt die Anfrage ab (HTTP 400/403)“ | Key falsch oder gesperrt, Modellname falsch oder Region nicht freigegeben |
| „Kontingent oder Rate-Limit erreicht“ | Tageslimit des kostenlosen Kontingents aufgebraucht: später erneut versuchen oder bezahlte Stufe aktivieren |
| „nicht erreichbar oder zu langsam“ | Server kommt nicht ins Internet (DNS/Firewall) oder Google ist gestört |
| „kein gültiges JSON“ / „abgeschnitten“ | Einmal wiederholen; bei Dauerproblemen anderes Modell eintragen |

## 6. Key austauschen oder abschalten
- Austauschen: neuen Key in AI Studio erzeugen, in der `.env` ersetzen, `docker compose up -d`, alten Key in AI Studio löschen.
- Abschalten: `GEMINI_API_KEY=` leer lassen und neu starten.

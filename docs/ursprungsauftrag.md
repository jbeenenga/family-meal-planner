> **Historisches Dokument.** Das ist der ursprüngliche Bauauftrag (damals unter dem Namen „Wochentisch“). Der heutige Stand weicht ab, zum Beispiel nutzt der MCP-Server ein statisches Bearer-Token statt OAuth. Maßgeblich ist das [README](../README.md).

# Auftrag: Wochentisch, das Essensplan-Dashboard fürs iPad

Baue eine kleine, selbst gehostete Web-App, die den Mittagsplan unserer Familie auf einem iPad zeigt. Der Plan wird in Claude (Web und Handy) mit einem Skill erstellt und von dort direkt in die App übertragen. Rezepte werden dauerhaft in unserer bestehenden Tandoor-Instanz abgelegt. Die Einkaufsliste geht über Home Assistant an Bring!.

Im Repo liegt `beispielplan.json` mit einer vollständigen Woche. Nutze sie als Ausgangspunkt für das Schema, als Testdaten und als Startinhalt.

## Arbeitsweise

1. Lies zuerst `beispielplan.json` und stelle mir gebündelt die offenen Fragen aus dem letzten Abschnitt.
2. Lege danach einen kurzen Umsetzungsplan vor und warte auf mein Okay.
3. Setze die Phasen einzeln um. Nach jeder Phase muss die App lauffähig sein. Committe je Phase auf einem Branch.
4. Prüfe APIs an der laufenden Instanz oder der offiziellen Dokumentation, nicht aus dem Gedächtnis. Das gilt besonders für Tandoor, MCP und die Anmeldung von Claude-Connectors.
5. Schreibe gegen Tandoor, Home Assistant und Bring! erst, wenn ich den jeweiligen ersten echten Lauf freigegeben habe. Vorher mit Mocks und Trockenlauf arbeiten.
6. Geheimnisse gehören in `.env`, nie ins Repo, in Logs oder in Fehlermeldungen. Lege eine `.env.example` an.

## Architektur

- Ein Container, TypeScript, Node LTS, SQLite in einem Volume. Kein Redis, kein separater Datenbankserver.
- Zielsystem ist ein sparsamer Heimserver (AMD GX-420GI, x86-64, 32 GB RAM, Proxmox mit etwa 10 Gästen). Ziel im Leerlauf: unter 200 MB RAM und kaum CPU-Last.
- Fachlogik von HTTP, MCP, Tandoor und Home Assistant trennen, damit die Anbindungen einzeln testbar und abschaltbar sind.
- Zuständigkeiten: Tandoor ist die Quelle für Rezepte. Die App ist die Quelle für den Wochenplan und behält je Gericht eine Rezeptkopie. Sie bleibt dadurch benutzbar, wenn Tandoor nicht erreichbar ist.

## Phase 1: Dashboard und Import

**Schema:** JSON-Schema mit `schemaVersion`, abgeleitet aus `beispielplan.json`. Ungültige Pläne mit verständlicher Meldung und Feldpfad ablehnen. Validierung an genau einer Stelle, genutzt von allen Importwegen.

**API:**

- `POST /api/plans` importiert eine Woche, mit Bearer-Token geschützt
- `GET /api/plans/current` und `GET /api/plans/:weekStart`
- `GET /health`

Der Import ist idempotent: Dieselbe Woche ersetzt die vorhandene, die alte Fassung bleibt als Version erhalten. Bewertungen und Tandoor-Verknüpfungen unveränderter Gerichte bleiben bestehen.

**Rückfallweg:** eine Seite, auf der ich das JSON einfügen oder als Datei hochladen kann, mit Vorschau vor dem Speichern.

**Oberfläche für das iPad:**

- Hoch- und Querformat, gut lesbar aus etwa zwei Metern, Bedienflächen mindestens 48 px, helle und dunkle Ansicht
- Startansicht: das heutige Gericht groß, daneben oder darunter die Woche. Je Tag Gericht, Esser, Zeit und Art (vegetarisch, Fisch, Fleisch). Hinweise wie Auftauen am Vortag erscheinen am passenden Tag
- Rezeptansicht direkt in der App: Zutaten und Schritte nebeneinander im Querformat, Zutaten und Schritte abhakbar, Varianten für Kinder und Erwachsene deutlich abgesetzt
- Kochmodus: große Schrift, Timer für Zeitangaben in den Schritten, Bildschirm bleibt an (Wake Lock, nur über HTTPS verfügbar)
- Einkaufsliste nach Abteilungen, getrennt nach „kaufen“ und „vermutlich im Haus“
- Als Web-App zum Home-Bildschirm hinzufügbar. Der zuletzt geladene Plan bleibt offline lesbar
- Zeitzone Europe/Berlin, Woche beginnt am Montag. Um Mitternacht wechselt die Ansicht ohne Neuladen
- Leere Zustände gestalten: kein Plan für die Woche, Tag ohne Gericht
- Oberfläche auf Deutsch, warm und eigenständig gestaltet, kein generischer Admin-Look

## Phase 2: Tandoor

- Anmeldung mit einem API-Token aus den Tandoor-Einstellungen. Endpunkte und Felder aus dem OpenAPI-Schema der laufenden Version ableiten.
- Je Gericht: Rezept in Tandoor suchen, sonst anlegen, mit Portionen, Zeiten, Zutaten, Einheiten, Schritten und dem Schlagwort `Wochenplan`. Vorhandene Zutaten und Einheiten wiederverwenden, keine Dubletten erzeugen.
- Zuordnung über eine stabile Kennung und die gespeicherte Tandoor-ID, nicht nur über den Namen. Von Hand geänderte Rezepte nie überschreiben.
- Gerichte in den Tandoor-Essensplan eintragen, abschaltbar per Konfiguration. Erneuter Import darf keine doppelten Einträge erzeugen.
- Im Dashboard je Rezept ein Knopf „In Tandoor öffnen“. Das URL-Muster an der laufenden Version prüfen.
- Auch der umgekehrte Weg: Ein Gericht im Plan darf statt eines vollständigen Rezepts nur eine `tandoorRecipeId` enthalten. Dann lädt die App das Rezept aus Tandoor.
- Ist Tandoor nicht erreichbar, gelingt der Import trotzdem. Die Übertragung wird später wiederholt, der Status ist sichtbar.

## Phase 3: Einkaufsliste an Bring!

- Über die Bring!-Integration von Home Assistant und die Aktion `todo.add_item`, nicht über eine inoffizielle Bring!-Schnittstelle. Konfigurierbar sind URL, Token und Entitäts-ID der Liste.
- Artikelname als Eintrag, Menge als Beschreibung. Prüfe zuerst mit einem Testartikel, ob Bring! die Menge korrekt anzeigt.
- Übertragung erst nach Tippen auf „An Bring! senden“, mit Vorschau und Abwahl einzelner Artikel. Nie automatisch beim Import.
- Doppeltes Senden verhindern. Artikel, die schon auf der Liste stehen, anzeigen und nicht stillschweigend überschreiben.

## Phase 4: Direkter Upload aus Claude

Ein Remote-MCP-Server unter `/mcp` im selben Container (Streamable HTTP, offizielles SDK), den ich in Claude als eigenen Connector eintrage. Werkzeuge:

| Werkzeug | Aufgabe |
|---|---|
| `get_plan_schema` | aktuelles Schema mit kurzem Beispiel |
| `save_week_plan` | Woche prüfen und speichern, gibt Link und Status zurück |
| `get_week_plan` | gespeicherte Woche lesen |
| `get_recent_meals` | Gerichte der letzten Wochen mit Bewertungen |
| `search_recipes` | Rezepte in Tandoor suchen |

- Claude verbindet sich aus der Cloud. Der Endpunkt muss deshalb öffentlich über HTTPS auf Port 443 erreichbar sein.
- Nur `/mcp` und die für die Anmeldung nötigen Pfade nach außen freigeben. Dashboard und `/api` bleiben im Heimnetz oder VPN.
- Anmeldung per OAuth nach den aktuellen Vorgaben unter https://claude.com/docs/connectors/building/authentication. Kein offener Endpunkt und kein Geheimnis in der URL. Prüfe zuerst, ob ein vorhandener Identitätsanbieter genutzt werden kann, bevor du eine eigene Lösung baust.
- Rate-Limit, Größenlimit und Protokoll der Schreibzugriffe ohne Geheimnisse.
- Kein Werkzeug zum Löschen und keines, das direkt an Bring! sendet.

## Phase 5: Auswertung

- Nach dem Essen je Gericht eine Bewertung per Tipp: gern wieder, geht so, nicht noch einmal. Dazu optional eine kurze Notiz wie „zu scharf für die Kinder“. Keine Zuordnung zu einzelnen Kindern.
- Gericht als „nicht gekocht“ markieren oder auf einen anderen Tag verschieben.
- Einfache Übersicht: beliebte Gerichte, zuletzt gekocht, Verteilung vegetarisch, Fisch, Fleisch.
- Diese Daten liefert `get_recent_meals`, damit der Skill Wiederholungen vermeidet und Beliebtes wieder einplant.

## Betrieb

- Mehrstufiges Dockerfile, Prozess ohne Root-Rechte, Healthcheck, `docker-compose.yml` mit Volume und `restart: unless-stopped`
- `.gitlab-ci.yml` mit Lint, Tests, Image-Build und Push in die GitLab-Registry. Kein automatisches Ausrollen auf den Server
- README auf Deutsch: Einrichtung, Reverse Proxy, Tokens, Update, Sicherung und Wiederherstellung der SQLite-Datei
- Tests für Schema, idempotenten Import, Tandoor-Abgleich mit Mock und Datumslogik samt Jahreswechsel. Dazu ein Browsertest in iPad-Größe, beide Ausrichtungen

## Fertig ist es, wenn

1. `docker compose up -d` die App mit dem Beispielplan startet,
2. ein zweiter Import derselben Woche nirgends Dubletten erzeugt,
3. jedes Rezept in der App lesbar ist und auf das richtige Tandoor-Rezept verweist,
4. ein Plan aus der Claude-App auf dem Handy ohne Kopieren auf dem iPad erscheint,
5. die App bei ausgeschaltetem Tandoor und Home Assistant weiter den Plan zeigt.

Beschreibe zum Schluss in `docs/skill-anbindung.md`, wie mein Skill `familien-wochenplan` angepasst werden muss: welches Werkzeug er wann aufruft, welche Felder er liefert und was er tut, wenn der Server nicht erreichbar ist.

## Offene Fragen an mich

- Welche Tandoor-Version läuft und unter welcher internen Adresse?
- Welcher Reverse Proxy ist im Einsatz, und ist Port 443 von außen erreichbar (öffentliche IPv4, nur IPv6 oder Tunnel)?
- Welche Domain soll das Dashboard bekommen, und gibt es intern gültiges HTTPS?
- Ist Bring! in Home Assistant schon eingerichtet? Wie heißt die Entität der Liste?
- GitLab.com oder eigene Instanz, und gibt es einen Runner, der Images bauen kann?
- Welches iPad und welche iPadOS-Version?
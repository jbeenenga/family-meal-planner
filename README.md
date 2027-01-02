# Wochenplaner

Selbst gehostetes Essensplan-Dashboard fürs iPad. Die Familie plant das Mittagessen der Woche direkt im Dashboard (mit Vorschlägen von Gemini) oder lässt einen Plan von außen einspielen (Claude-Skill über MCP/REST). Angezeigt wird er groß und gut lesbar, mit Rezeptansicht, Kochmodus, Einkaufsliste, Bewertungen und einer Foto-Diashow. Rezepte und Bewertungen landen dauerhaft in Tandoor, die Einkaufsliste geht auf Knopfdruck über Home Assistant an Bring!.

## Übersicht der Komponenten

```mermaid
flowchart LR
    subgraph Familie
        IPAD["iPad / Browser<br/>(PWA, Dashboard)"]
    end

    subgraph Server["Eigener Server"]
        NGINX["nginx<br/>Reverse Proxy, HTTPS"]
        subgraph APP["Container: Wochenplaner"]
            UI["Oberfläche<br/>(Preact)"]
            API["API (Fastify)<br/>+ Fachlogik, Validierung"]
            PLAN["Planer<br/>(Vorschlag, Tauschen)"]
            MCP["MCP-Server /mcp<br/>(optional)"]
            DB[("SQLite<br/>Pläne, Bewertungen,<br/>Einstellungen")]
        end
        TANDOOR["Tandoor<br/>Rezepte"]
        HA["Home Assistant"]
        IMMICH["Immich<br/>Fotos"]
    end
    GCAL["Google Kalender<br/>(iCal-Adresse)"]

    BRING["Bring!<br/>Einkaufsliste"]
    GEMINI["Google Gemini<br/>(Cloud)"]
    CLAUDE["Claude + Skill<br/>(Cloud, optional)"]

    IPAD -->|HTTPS| NGINX --> UI
    UI --> API
    API <--> DB
    API --> PLAN
    PLAN -->|Planungsanfrage| GEMINI
    API -->|Rezepte, Essensplan,<br/>Kochprotokoll| TANDOOR
    API -->|Einkaufsartikel| HA --> BRING
    API -->|Album oder Favoriten, Vorschaubilder| IMMICH
    API -->|Termine abrufen, alle 15 Min.| GCAL
    CLAUDE -->|Plan einspielen, lesen| MCP --> API
```

| Komponente | Wofür sie genutzt wird |
|---|---|
| **iPad / Browser** | Dashboard als PWA: Tagesgericht, Woche, Rezept, Kochmodus mit Timern, Einkaufsliste, Bewertung, Planen, Auswertung, Einstellungen. Zeigt den letzten Plan auch offline. |
| **nginx** | Reverse Proxy mit HTTPS vor dem Container (Dashboard unter `planner.example.com`, optional MCP unter `mcp.example.com`). |
| **Wochenplaner (Container)** | Herzstück: eine App aus Oberfläche, API, Fachlogik und SQLite. Prüft jeden Plan an genau einer Stelle gegen das Schema, importiert idempotent und hält je Gericht eine Rezeptkopie, damit alles auch ohne Tandoor funktioniert. |
| **SQLite** | Speichert Planversionen, Bewertungen, Notizen, Übertragungsstatus, Einstellungen (Diashow) und Vorlieben. Eine Datei im Docker-Volume. |
| **Planer + Google Gemini** | Fragt, wer wann isst und wie viel Zeit zum Kochen ist (je Tag wenig = bis 20 Minuten, mittel = bis 40 Minuten oder viel = ohne Grenze; gilt auch beim Tauschen), und schlägt Gerichte vor (bekannte gut bewertete und neue). Einzelne Gerichte lassen sich mit Begründung tauschen; Begründungen können als feste Vorlieben gemerkt werden. Gemini bekommt nur Essensdaten, keine Zugangsdaten. |
| **Tandoor** | Quelle für Rezepte: Die App legt Rezepte an (Schlagwort `Wochenplan`), trägt den Essensplan ein und schreibt Bewertungen als Kochprotokoll. |
| **Home Assistant → Bring!** | Die Einkaufsliste geht nach Vorschau und Auswahl über die Home-Assistant-Aktion `todo.add_item` an Bring!. Nie automatisch, nie doppelt. |
| **Google Kalender** | Termine der Familie: „Jonas: Zahnarzt“ erscheint in der Überblick-Seite in der Zeile von Jonas unter dem Tag, direkt unter dem Essen. Abruf über die geheime iCal-Adresse, alle 15 Minuten. |
| **Immich** | Liefert Fotos (Album oder Favoriten) für die Diashow, die nach einigen Minuten ohne Bedienung startet (zeitgesteuert einstellbar). Der API-Key bleibt im Server. |
| **MCP-Server `/mcp` + Claude (optional)** | Alternativer Planungsweg: Claude (mit dem Skill `familien-wochenplan`) liest bekannte Rezepte samt Bewertung und spielt Pläne ein. Aus, solange `MCP_TOKEN` leer ist. |

Jede Anbindung (Tandoor, Home Assistant, Immich, Gemini, MCP) ist einzeln über die `.env` abschaltbar; die App läuft auch dann weiter.

## Architektur

- Ein Container: Node 22, TypeScript, Fastify, SQLite (better-sqlite3), Oberfläche mit Preact (Vite). Kein Redis, kein eigener Datenbankserver.
- Die App ist die Quelle für den Wochenplan und behält je Gericht eine Rezeptkopie. Sie bleibt benutzbar, wenn Tandoor oder Home Assistant nicht erreichbar sind.
- Tandoor ist die Quelle für Rezepte (Anlegen, Essensplan-Einträge, Schlagwort `Wochenplan`, Kochprotokoll).
- Fachlogik (`src/domain`) ist getrennt von HTTP, Tandoor (`src/tandoor`), Home Assistant (`src/shopping`), Immich (`src/immich`), dem Sprachmodell (`src/llm`, `src/planner`) und MCP (`src/mcp`).
- Ein Schema (`schema/plan.schema.json`, `schemaVersion` 1) und eine Validierung für alle Wege, auf denen ein Plan hereinkommt.
- Zeitzone Europe/Berlin, Woche beginnt am Montag.

| Phase | Inhalt | Stand |
|---|---|---|
| 1 | Dashboard, Import (`POST /api/plans`, Import-Seite) | fertig |
| 2 | Tandoor-Anbindung | fertig, Schreiben per Schalter |
| 3 | Einkaufsliste an Bring! über Home Assistant | fertig, Senden per Schalter |
| 4 | MCP-Server unter `/mcp` (statischer Bearer-Token) | fertig, aus ohne `MCP_TOKEN` |
| 5 | Bewertungen, „nicht gekocht“, Verschieben, Auswertung; Bewertungen als Tandoor-Kochprotokoll | fertig |
| 6 | Foto-Diashow aus Immich | fertig |
| 7 | Planung im Dashboard per Gemini ([Einrichtung](docs/gemini-einrichten.md)) | fertig, braucht `GEMINI_API_KEY` |
| 8 | Wochenüberblick mit Essen und Terminen je Person aus Google Kalender | fertig, braucht `CALENDAR_ICAL_URLS` |

## Einrichtung mit Docker Compose

```sh
cp .env.example .env      # Werte eintragen, siehe unten
docker compose up -d --build
curl http://localhost:3000/health   # {"status":"ok"}
```

- Die App lauscht auf Port 3000 (Container und Host). Das Compose-File setzt `PORT` und `DATABASE_PATH` selbst.
- Daten liegen im Volume `wochenplaner-data` unter `/data` (Datei `/data/wochenplaner.db`).
- Der Prozess läuft ohne Root-Rechte (User `node`), der Healthcheck fragt `/health` ab, Speicherlimit 256 MB.
- Beim ersten Start mit leerer Datenbank kann der Beispielplan geladen werden (`SEED_EXAMPLE=true`, siehe `.env.example`/Quellcode; nur für Tests und Demos gedacht).

### Schlüssel in `.env`

| Schlüssel | Bedeutung |
|---|---|
| `TZ` | Zeitzone, `Europe/Berlin` |
| `PORT`, `DATABASE_PATH` | Nur für lokale Entwicklung; im Container fest gesetzt |
| `IMPORT_TOKEN` | Bearer-Token für `POST /api/plans` und die Verwaltungsendpunkte (Tandoor-Abgleich, Neuaufbau, Bring!-Testartikel). Leer = Import gesperrt |
| `TANDOOR_ENABLED` | Tandoor-Anbindung ein/aus |
| `TANDOOR_URL` | Interne Adresse der Tandoor-Instanz |
| `TANDOOR_TOKEN` | API-Token von Tandoor |
| `TANDOOR_MEALPLAN_ENABLED` | Gerichte auch in den Tandoor-Essensplan eintragen. Verschobene oder ersetzte Gerichte werden dort wieder ausgetragen, von Hand angelegte Einträge bleiben |
| `TANDOOR_MEAL_TYPE` | Name des Mahlzeitentyps in Tandoor (Standard `Mittagessen`) |
| `TANDOOR_WRITE` | Trockenlauf-Schalter: `false` = Tandoor wird nur gelesen |
| `HA_ENABLED` | Home-Assistant-/Bring!-Anbindung ein/aus |
| `HA_URL` | Adresse von Home Assistant |
| `HA_TOKEN` | Langlebiges Zugriffstoken von Home Assistant |
| `HA_TODO_ENTITY` | Entitäts-ID der Bring!-Liste (Standard `todo.einkaufen`) |
| `HA_WRITE` | Probelauf-Schalter: `false` = nichts wird an Bring! gesendet |
| `MCP_TOKEN` | Statischer Bearer-Token für `/mcp` (mind. 32 Zeichen). Leer = MCP aus |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_ICON_MODEL`, `GEMINI_RPM`, `GEMINI_THINKING` | Planung im Dashboard (Standard `gemini-3.5-flash`), Termin-Icons mit dem kleineren `gemini-3.5-flash-lite`. `GEMINI_RPM` (Standard 5) begrenzt die Anfragen pro Minute und Modell, die App wartet dann selbst. Leer = Planung aus, siehe [docs/gemini-einrichten.md](docs/gemini-einrichten.md) |
| `CALENDAR_ICAL_URLS`, `CALENDAR_BIRTHDAY_ICAL_URLS`, `CALENDAR_REFRESH_MINUTES` | Geheime iCal-Adresse(n) des Google-Kalenders (mehrere durch Komma), Abrufintervall in Minuten (Standard 15). Leer = Kalender aus. Die Adresse ist ein Geheimnis |
| `DASHBOARD_PASSWORD`, `SESSION_DAYS` | Passwortschutz für das Dashboard (mindestens 8 Zeichen, sonst startet die App nicht). Leer = keine Anmeldung. Die Anmeldung gilt `SESSION_DAYS` Tage (Standard 180) und verlängert sich bei jeder Nutzung, das iPad fragt also nur einmal. Ein neues Passwort beendet alle Sitzungen |
| `CALENDAR_ICONS` | `true` (Standard): Gemini wählt je Terminname einmalig ein Emoji (gesendet wird nur der Titel ohne den Teil vor dem Doppelpunkt, das Ergebnis wird gespeichert; kein passendes Emoji ergibt 📌 und wird nicht erneut gefragt). `false` = aus. Braucht `GEMINI_API_KEY` |
| `IMMICH_ENABLED`, `IMMICH_URL`, `IMMICH_API_KEY` | Diashow aus Immich (Album oder Favoriten); Key nur mit Leserechten |

Die `.env` gehört nie ins Repository.

## Reverse Proxy (nginx)

TLS-Zertifikate (`ssl_certificate` …) sind hier ausgelassen; die Pfade sind Beispiele. `listen 443 ssl http2;` läuft auch mit den älteren nginx-Paketen der Distributionen; ab nginx 1.25.1 meldet es nur eine Warnung (dort alternativ `listen 443 ssl;` und `http2 on;`).

`X-Forwarded-For` wird bewusst mit `$remote_addr` **überschrieben**: Mit `$proxy_add_x_forwarded_for` könnte ein Client eine beliebige Adresse vorgeben und so die Begrenzung falscher Passwörter und Tokens umgehen.

### Dashboard: `planner.example.com` (ganze App)

Gedacht für Heimnetz/VPN. Das Dashboard braucht HTTPS, sonst funktioniert der Wake Lock im Kochmodus nicht.

```nginx
server {
    listen 443 ssl http2;
    server_name planner.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # optional: nur Heimnetz/VPN
    # allow 192.168.0.0/16; deny all;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### MCP: `mcp.example.com` (optional, nur wenn du MCP nutzt)

Nur nötig, wenn Claude aus der Cloud den MCP-Server erreichen soll; dann muss der Endpunkt per HTTPS auf Port 443 öffentlich sein. Es darf nur `/mcp` durch, Dashboard und `/api` bleiben gesperrt. Die Anmeldung ist ein statischer Bearer-Token (`MCP_TOKEN`); einen OAuth-Server gibt es bewusst nicht. claude.ai und die Handy-App können ihn laut Anthropic mitsenden, siehe [docs/skill-anbindung.md](docs/skill-anbindung.md#connector-in-claudeai-einrichten); Claude Code und API-Clients setzen den Header selbst. Ohne MCP-Nutzung diesen Host gar nicht einrichten.

```nginx
server {
    listen 443 ssl http2;
    server_name mcp.example.com;
    # ssl_certificate / ssl_certificate_key ...

    client_max_body_size 1m;

    location = /mcp {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Streamable HTTP / SSE
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 300s;
    }

    # alles andere gesperrt
    location / { return 404; }
}
```

## Tokens

- **IMPORT_TOKEN**: selbst erzeugen, lang und zufällig (`openssl rand -hex 32`). Wird als `Authorization: Bearer …` gesendet. Gilt für `POST /api/plans`, `POST /api/tandoor/sync`, `POST /api/tandoor/rebuild/:weekStart` und `POST /api/shopping/test-item`. Nach 10 falschen Tokens pro Minute und Adresse antworten diese Endpunkte eine Minute lang mit 429 (hinter nginx `TRUST_PROXY=true` setzen, sonst zählen alle Clients zusammen). Die Import-Seite merkt sich das Token nur, bis der Tab geschlossen wird.
- **Tandoor-Token**: In Tandoor unter Einstellungen → API einen Token anlegen mit den Scopes `read`, `write` und `mealplan`. Nur `read` genügt für den Trockenlauf; zum Schreiben werden `write` und `mealplan` gebraucht.
- **Home-Assistant-Token**: Im HA-Profil ein langlebiges Zugriffstoken erzeugen. Die Bring!-Integration muss in HA eingerichtet sein; die Liste wird als `todo`-Entität über `HA_TODO_ENTITY` angesprochen (Aktion `todo.add_item`).

Tokens stehen nur in `.env`, nie in Logs, URLs oder Fehlermeldungen.

## Trockenlauf-Schalter

- `TANDOOR_WRITE=false` (Standard): Tandoor wird nur gelesen, nichts wird angelegt oder eingetragen. Erst nach Freigabe des ersten echten Laufs auf `true`.
- `HA_WRITE=false` (Standard): Die Vorschau der Einkaufsliste funktioniert, es wird aber nichts an Bring! gesendet.
- **Bring! bleibt zunächst aus**: `HA_ENABLED=false` und `HA_WRITE=false` lassen, bis ein Testartikel (`POST /api/shopping/test-item`) geprüft ist und der erste echte Lauf freigegeben wurde. Gesendet wird ohnehin nur nach Tippen auf „An Bring! senden“, nie automatisch beim Import.

## Tandoor neu aufbauen

`POST /api/tandoor/rebuild/:weekStart` (Bearer `IMPORT_TOKEN`, `weekStart` = Montag, `YYYY-MM-DD`) baut die Tandoor-Rezepte der Woche aus dem Plan neu auf. Die Antwort nennt, was gelöscht (`deleted`) und was übersprungen (`skipped`) wurde. Nur bei aktiver Tandoor-Anbindung; Fehler liefern HTTP 409.

```sh
curl -X POST -H "Authorization: Bearer $IMPORT_TOKEN" http://localhost:3000/api/tandoor/rebuild/2026-01-05
```

Weitere Verwaltung: `GET /api/tandoor/status` (Status), `POST /api/tandoor/sync` (Abgleich der letzten Wochen wiederholen).

## Update

```sh
git pull
docker compose up -d --build
docker compose logs -f wochenplaner   # Start prüfen
```

Das Volume bleibt erhalten, Daten gehen beim Neubau nicht verloren. Vor größeren Updates ein Backup ziehen (siehe unten). Es gibt kein automatisches Ausrollen.

### Fertiges Image statt lokalem Bauen

Bei jedem Push auf `main` (und bei Tags `v*`) baut die CI nach grünen Tests ein Image und legt es für `linux/amd64` und `linux/arm64` (z. B. Raspberry Pi mit 64-Bit-System; 32-Bit wird nicht gebaut) in der GitHub Container Registry ab: `ghcr.io/jbeenenga/family-meal-planner` mit den Tags `latest`, `sha-<kurz>` und `v…`. Auf dem Server genügt dann die Compose-Datei, die `.env` und ein Update ohne Quellcode:

```sh
docker compose -f docker-compose.ghcr.yml pull
docker compose -f docker-compose.ghcr.yml up -d
```

Sie nutzt dasselbe Volume wie `docker-compose.yml` (gleicher Projektordner), die Daten bleiben also erhalten. Für eine feste Version `WOCHENPLANER_IMAGE=ghcr.io/jbeenenga/family-meal-planner:sha-abc1234` setzen; bei Problemen so auf eine ältere Version zurück.

Das Paket ist nach dem ersten Bauen zunächst **privat**. Entweder unter GitHub → Profil → Packages → `family-meal-planner` → Package settings auf „Public“ stellen (das Image enthält keine Geheimnisse, `.env` ist per `.dockerignore` ausgeschlossen), oder auf dem Server einmalig anmelden: `docker login ghcr.io -u jbeenenga` mit einem Personal Access Token (nur `read:packages`).

### Tests vor dem Merge und Abhängigkeiten

`.github/workflows/ci.yml` führt bei jedem Pull Request Typprüfung, Lint, Unit- und E2E-Tests (iPad-Auflösungen, Chromium und WebKit) und einen Probe-Build des Images aus. Dependabot (`.github/dependabot.yml`) schlägt wöchentlich npm-Updates (Minor/Patch gesammelt, Major einzeln) und monatlich Updates für GitHub Actions und das Docker-Basisimage vor. Jeder Vorschlag ist ein normaler Pull Request und durchläuft dieselben Tests.

## Sicherung und Wiederherstellung (SQLite)

Daten: die Datei `/data/wochenplaner.db` in einem Docker-Volume. Compose stellt dem Volume-Namen den Projektnamen voran (z. B. `family-meal-planner_wochenplaner-data`). Deshalb greifen die Befehle mit `--volumes-from wochenplaner` über den Container zu; `-v wochenplaner-data:/data` würde ein neues, leeres Volume anlegen.

**Backup im laufenden Betrieb** (konsistent, mit `sqlite3` aus einem Hilfscontainer):

```sh
docker run --rm --volumes-from wochenplaner -v "$PWD":/backup alpine \
  sh -c "apk add --no-cache sqlite && sqlite3 /data/wochenplaner.db \".backup '/backup/wochenplaner-$(date +%F).db'\""
```

**Backup bei gestopptem Container** (ohne sqlite3):

```sh
docker compose stop wochenplaner
docker cp wochenplaner:/data/wochenplaner.db ./wochenplaner-$(date +%F).db
docker compose start wochenplaner
```

Nach einem sauberen Stopp steht alles in der `.db`-Datei. Liegen daneben noch `-wal`/`-shm`-Dateien (Absturz), diese mitkopieren.

**Wiederherstellen** (Dateiname anpassen, die Datei liegt im aktuellen Ordner):

```sh
docker compose stop wochenplaner
docker run --rm --volumes-from wochenplaner -v "$PWD":/backup alpine sh -c \
  "rm -f /data/wochenplaner.db-wal /data/wochenplaner.db-shm && cp /backup/wochenplaner-2026-01-05.db /data/wochenplaner.db && chown 1000:1000 /data/wochenplaner.db"
docker compose start wochenplaner
```

Das `chown` ist nötig: UID 1000 ist der Benutzer `node` im Image, sonst kann die App die Datenbank nur lesen. Mit dem fertigen Image bei allen `docker compose`-Befehlen `-f docker-compose.ghcr.yml` ergänzen. Danach `/health` und das Dashboard prüfen und probeweise eine Bewertung speichern.

## Entwicklung

Voraussetzung: Node 22. Das Repo enthält eine `.npmrc` mit `legacy-peer-deps=true` (Peer-Abhängigkeiten der aktuellen Paketversionen kollidieren sonst bei `npm install`/`npm ci`); sie wird auch im Docker-Build genutzt.

```sh
npm ci
cp .env.example .env     # IMPORT_TOKEN setzen
npm run dev              # Server mit Neuladen (tsx watch)
npm run dev:web          # Vite-Entwicklungsserver für die Oberfläche
```

| Skript | Zweck |
|---|---|
| `npm run typecheck` | TypeScript für Server und Web |
| `npm run lint` | ESLint |
| `npm test` | Unit-Tests (Vitest: Schema, idempotenter Import, Tandoor-Mock, Datumslogik) |
| `npm run build` | Web (Vite) und Server (tsc) bauen |
| `npm start` | gebauten Server starten |
| `npm run test:e2e` | Browsertests mit Playwright in iPad-Größe (quer und hoch) |

Playwright einmalig: `npx playwright install chromium webkit` (unter Linux zusätzlich `--with-deps`). Die E2E-Tests starten Server und einen Fake-Home-Assistant selbst auf eigenen Ports.

## API-Überblick

| Endpunkt | Zweck | Schutz |
|---|---|---|
| `GET /health` | Lebenszeichen | – |
| `GET /api/schema` | aktuelles Plan-Schema | – |
| `GET /api/plans`, `/api/plans/current`, `/api/plans/:weekStart` | Pläne lesen | – |
| `POST /api/plans` (`?dryRun=1`) | Woche importieren, idempotent | Bearer |
| `GET /api/shopping/:weekStart`, `POST …/send` | Einkaufsvorschau, an Bring! senden | – (Heimnetz) |
| `GET /api/tandoor/status`, `POST /api/tandoor/sync`, `POST /api/tandoor/rebuild/:weekStart` | Tandoor | Status offen, Rest Bearer |
| `/mcp` | MCP-Server für Claude (Werkzeuge: `get_plan_schema`, `save_week_plan`, `get_week_plan`, `get_recent_meals`, `get_known_recipes`, `search_recipes`) | Bearer (`MCP_TOKEN`) |
| `PUT /api/plans/:weekStart/meals/:date/state`, `POST …/move`, `GET /api/overview`, `GET /api/known-recipes` | Bewertung, Notiz, Verschieben, Auswertung | – (Heimnetz) |
| `GET /api/planner`, `POST /api/planner/propose`, `…/swap`, `…/accept`, `/api/preferences` | Planung per Gemini, Vorlieben | – (Heimnetz, 20 Planungen/Stunde) |
| `GET/PUT /api/slideshow`, `GET /api/slideshow/albums`, `GET /api/slideshow/images`, `/asset/:id` | Diashow-Einstellungen und Bilder aus Immich | – (Heimnetz) |

Ein Import ist idempotent: Dieselbe Woche ersetzt die vorhandene, die alte Fassung bleibt als Version erhalten. Plan-Format und Skill-Anbindung: [docs/skill-anbindung.md](docs/skill-anbindung.md).

> **Sicherheitshinweis:** Setze `DASHBOARD_PASSWORD` (siehe unten), dann verlangt das ganze Dashboard eine Anmeldung. `/api` und das Dashboard gehören trotzdem nicht ins öffentliche Internet. Nur der MCP-Host (`mcp.example.com`) kommt, falls überhaupt, nach außen. Ohne `DASHBOARD_PASSWORD` haben die schreibenden Dashboard-Endpunkte (Bewertung, Planung inkl. Gemini-Kosten, Bring!-Versand, Kalenderabruf) keinen Schutz und sind nur für Heimnetz oder VPN gedacht. Port 3000 ist standardmäßig an alle Schnittstellen des Hosts gebunden: Keine Portweiterleitung im Router einrichten. Läuft nginx auf demselben Host, setze `BIND_ADDRESS=127.0.0.1` und `TRUST_PROXY=true` in der `.env`.

## Diashow aus Immich (Phase 6)

Nach einer einstellbaren Wartezeit ohne Bedienung (Standard 2 Minuten) zeigt das Dashboard Fotos aus Immich: die **Favoriten** oder ein **Album**, wählbar unter „Einstellungen“ → „Bilder aus“. Mit einem geteilten Album können mehrere Personen die Bilder auswählen; dazu in Immich das Album mit dem Benutzer teilen, dem der API-Key gehört. Ein Tipp beendet die Show. Wochentage und Uhrzeitfenster (Europe/Berlin) sowie Wartezeit und Sekunden je Bild stellst du unter „Einstellungen“ ein. Im Kochmodus und bei laufenden Timern startet sie nicht.

In der `.env`: `IMMICH_ENABLED=true`, `IMMICH_URL=https://immich.example.com` und `IMMICH_API_KEY=…`. Der Key braucht nur Leserechte (`asset.read`, `asset.view`, für Alben zusätzlich `album.read`). Änderungen an einem Album kommen nach spätestens zehn Minuten an, an den Favoriten nach einer Stunde. Der Key bleibt im Server; die Bilder (Vorschaugröße) laufen über `/api/slideshow/asset/:id`.

## Wochenüberblick mit Terminen (Phase 8)

Die Seite „Überblick“ zeigt für jeden Tag das Essen und die Termine jeder Person, damit die Kinder schnell sehen, was ansteht.

**Einrichten**
1. In Google Kalender (am Computer): Einstellungen → den Kalender wählen → „Kalender integrieren“ → **„Geheime Adresse im iCal-Format“** kopieren. Wer die Adresse kennt, kann den Kalender lesen, also nur in die `.env` eintragen: `CALENDAR_ICAL_URLS=…`. Mehrere Kalender durch Komma trennen.
2. Neu starten (`docker compose up -d`).
3. Unter „Einstellungen“ → „Kalender: Personen“ die Namen anlegen (mit Wunschfarbe).

**Termine benennen:** `Name: Titel`, z. B. `Jonas: Zahnarzt`. Es erscheint in der Zeile von Jonas am jeweiligen Tag als „Zahnarzt“, die Uhrzeit kommt aus dem Termin und steht klein darüber (ganztägige Termine als „ganztägig“). Mehrere Personen: `Mia, Anna: Schwimmen` oder `Mia und Anna: Schwimmen`. Termine ohne bekannten Namen stehen in der Zeile „Familie“. Wiederkehrende, mehrtägige und verschobene Termine werden unterstützt, abgesagte nicht angezeigt.

**Geburtstage:** Lege dafür einen eigenen Kalender an, trage die Geburtstage als jährlich wiederkehrende ganztägige Termine ein und setze dessen geheime iCal-Adresse als `CALENDAR_BIRTHDAY_ICAL_URLS` in die `.env` (mehrere durch Komma). Sie stehen im Überblick oben beim Wochentag. Jahre in Klammern sind optional:

| Titel | Anzeige |
|---|---|
| `Klaus` | 🎂 Klaus |
| `Klaus (1999)` oder `Klaus (*1999)` | 🎂 Klaus (28 Jahre), im Jahr 2027 |
| `Klara (*1910 +2022)` | † Klara (117 Jahre), im Jahr 2027 |
| `Klara (*1910 +14.03.2022)` | wie oben, zusätzlich jedes Jahr am 14.03.: 🕯 Klara |
| `Klara (+14.03.2022)`, Termin auf dem 14.03. (Geburtstag unbekannt) | nur 🕯 Klara am 14.03. |

Statt `+` geht auch `†`. Namen aus diesem Kalender werden nicht an Gemini gesendet. Ein Geburtstag am 29. Februar erscheint bei jährlicher Wiederholung nur in Schaltjahren.

Der Abruf läuft alle 15 Minuten; fällt der Kalender aus, bleibt der letzte Stand sichtbar und ein Hinweis erscheint. Bei Bedarf unter „Einstellungen“ → „Kalender jetzt abrufen“.

## Abfuhrtermine der Müllabfuhr

Der Überblick zeigt in der Zeile „Familie“, welche Tonne an welchem Tag abgeholt wird, mit Symbol und Tonnenfarbe. Ein Google-Kalender ist dafür nicht nötig.

In der `.env` (danach `docker compose up -d`):

```
WASTE_PROVIDER=awg-bassum
WASTE_URL=https://www.awg-bassum.de/abfuhrkalender.html?year=2027&city=…&street=…&slug=…&ical=1
```

| `WASTE_PROVIDER` | `WASTE_URL` |
|---|---|
| `awg-bassum` | iCal-Link des Abfuhrkalenders von der AWG-Seite für die eigene Straße. Das Jahr im Link wird automatisch ersetzt. |
| `ical` (Standard) | Beliebige iCal-Adresse eines Entsorgers. `{year}` im Link wird durch das Jahr ersetzt. |

Abgerufen wird einmal im Monat, ab November zusätzlich das Folgejahr. Ist es noch nicht veröffentlicht, wird alle 12 Stunden erneut gefragt. Bei einem Fehler bleibt der letzte Stand sichtbar. Sofort neu laden: „Einstellungen“ → „Kalender jetzt abrufen“. Die Adresse verrät den Wohnort und gehört nur in die `.env`; die Termine werden nicht an Gemini gesendet.

**Weiteres Entsorgungsunternehmen anschließen:** Wenn `ical` nicht reicht, in `src/waste/providers.ts` einen Provider ergänzen, der für ein Jahr die Abholtermine (`date`, `title`) liefert.

### Bedienung und Überblick

Es gibt keine Titelleiste: Die Navigation liegt in einem Burger-Menü hinter dem schwebenden ☰-Knopf oben links. Auf „Woche“, „Überblick“ und „Einkauf“ wechselt man die Woche mit ‹ und › am linken und rechten Rand oder durch Wischen. Im Überblick steht der Wochenbereich klein unter der Tabelle. Hell, Dunkel oder Automatisch stellt man unter „Einstellungen“ ein. Standard ist der **Anzeigemodus**: Bedienelemente zum Planen, Bewerten, Ändern, Importieren, Senden an Bring! und die übrigen Einstellungen sind ausgeblendet. Unter „Einstellungen“ → „Planung aktiv“ schaltet man die **Planung** für dieses Gerät ein; eine kleine Ecke oben rechts zeigt das an. Das schützt vor versehentlichen Änderungen, ist aber kein Zugriffsschutz (die API bleibt gleich, dafür gibt es `DASHBOARD_PASSWORD`). Ohne Verbindung zum Server erscheint unten links „Offline · letzter Stand“. Im Überblick ist die Essensspalte schmal gehalten. Ein Termin mit mehreren Namen („Jonas, Sarah: Elternabend“) erscheint bei jeder genannten Person.

## Lizenz und Mitwirken

MIT-Lizenz, siehe [LICENSE](LICENSE). Mitmachen ist erwünscht: [CONTRIBUTING.md](CONTRIBUTING.md). Der ursprüngliche Bauauftrag liegt als historisches Dokument unter [docs/ursprungsauftrag.md](docs/ursprungsauftrag.md).

## Anmeldung

Mit `DASHBOARD_PASSWORD` in der `.env` ist das Dashboard geschützt: Alle `/api/…`-Endpunkte verlangen eine Anmeldung, ohne sie zeigt die App nur die Passwortseite. Ein gemeinsames Passwort für die Familie, kein Benutzerkonto. Die Anmeldung ist ein signiertes Cookie (`HttpOnly`, `SameSite=Lax`, bei HTTPS zusätzlich `Secure`), gleitend für `SESSION_DAYS` Tage. Abmelden über das Menü. Falsche Passwörter werden auf 10 pro Minute und Adresse begrenzt.

- **Nicht betroffen:** `/health`, die Oberfläche selbst (HTML/JS, enthält keine Daten), `/mcp` (eigenes `MCP_TOKEN`) sowie Plan-Import, Tandoor-Abgleich und Bring!-Test mit `IMPORT_TOKEN`. Ein `IMPORT_TOKEN` öffnet keine anderen Endpunkte.
- **Hinter nginx:** `TRUST_PROXY=true` setzen, damit `Secure` und die Adresse des Clients stimmen. Nur über HTTPS ausliefern, sonst läuft das Passwort unverschlüsselt.
- **Passwort ändern:** `.env` anpassen, `docker compose up -d --force-recreate`. Alle Geräte müssen sich neu anmelden.
- **Grenzen:** Es gibt keine Benutzer und keine Rollen, wer das Passwort kennt, darf alles. Für Zugriff aus dem Internet zusätzlich VPN oder nginx-Zugriffsbeschränkung nutzen.

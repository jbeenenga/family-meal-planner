# Wochenplaner

Selbst gehostetes Essensplan-Dashboard fürs iPad: Der Mittagsplan der Familie wird in Claude (Web/Handy) mit dem Skill `familien-wochenplan` erstellt, in die App übertragen und dort groß und gut lesbar angezeigt – inklusive Rezeptansicht, Kochmodus und Einkaufsliste. Rezepte landen dauerhaft in Tandoor, die Einkaufsliste geht auf Knopfdruck über Home Assistant an Bring!.

## Architektur

- Ein Container: Node 22, TypeScript, Fastify, SQLite (better-sqlite3), Oberfläche mit Preact (Vite). Kein Redis, kein eigener Datenbankserver.
- Die App ist die Quelle für den Wochenplan und behält je Gericht eine Rezeptkopie. Sie bleibt benutzbar, wenn Tandoor oder Home Assistant nicht erreichbar sind.
- Tandoor ist die Quelle für Rezepte (Anlegen, Essensplan-Einträge, Schlagwort `Wochenplan`).
- Fachlogik (`src/domain`) ist getrennt von HTTP, Tandoor (`src/tandoor`) und Home Assistant (`src/shopping`).
- Ein Schema (`schema/plan.schema.json`, `schemaVersion` 1) und eine Validierung für alle Importwege.
- Zeitzone Europe/Berlin, Woche beginnt am Montag.

| Phase | Inhalt | Stand |
|---|---|---|
| 1 | Dashboard, Import (`POST /api/plans`, Import-Seite) | fertig |
| 2 | Tandoor-Anbindung | fertig, Schreiben per Schalter |
| 3 | Einkaufsliste an Bring! über Home Assistant | fertig, Senden per Schalter |
| 4 | Remote-MCP-Server unter `/mcp` | **geplant / in Arbeit** |
| 5 | Bewertungen und Auswertung | geplant |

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
| `TANDOOR_MEALPLAN_ENABLED` | Gerichte auch in den Tandoor-Essensplan eintragen |
| `TANDOOR_MEAL_TYPE` | Name des Mahlzeitentyps in Tandoor (Standard `Mittagessen`) |
| `TANDOOR_WRITE` | Trockenlauf-Schalter: `false` = Tandoor wird nur gelesen |
| `HA_ENABLED` | Home-Assistant-/Bring!-Anbindung ein/aus |
| `HA_URL` | Adresse von Home Assistant |
| `HA_TOKEN` | Langlebiges Zugriffstoken von Home Assistant |
| `HA_TODO_ENTITY` | Entitäts-ID der Bring!-Liste (Standard `todo.einkaufen`) |
| `HA_WRITE` | Probelauf-Schalter: `false` = nichts wird an Bring! gesendet |

Die `.env` gehört nie ins Repository.

## Reverse Proxy (nginx)

TLS-Zertifikate (`ssl_certificate` …) sind hier ausgelassen; die Pfade sind Beispiele.

### Dashboard: `planner.example.com` (ganze App)

Gedacht für Heimnetz/VPN. Das Dashboard braucht HTTPS, sonst funktioniert der Wake Lock im Kochmodus nicht.

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name planner.example.com;
    # ssl_certificate / ssl_certificate_key ...

    # optional: nur Heimnetz/VPN
    # allow 192.168.0.0/16; deny all;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### MCP: `mcp.example.com` (öffentlich, nur Auth-Pfade) – *geplant / in Arbeit (Phase 4)*

Claude verbindet sich aus der Cloud, der Endpunkt muss daher öffentlich per HTTPS auf Port 443 erreichbar sein. Nur `/mcp` und die Pfade der Anmeldung dürfen durch; Dashboard und `/api` bleiben gesperrt. Die Auth-Pfade (`/.well-known/`, `/authorize`, `/token`, `/register`) kommen erst mit der OAuth-Umsetzung dazu und können bis dahin auskommentiert bleiben.

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name mcp.example.com;
    # ssl_certificate / ssl_certificate_key ...

    client_max_body_size 1m;

    location = /mcp {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Streamable HTTP / SSE
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 300s;
    }

    # OAuth-Anmeldung (sobald umgesetzt)
    location /.well-known/ { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
    location = /authorize  { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
    location = /token      { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }
    location = /register   { proxy_pass http://127.0.0.1:3000; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; }

    # alles andere gesperrt
    location / { return 404; }
}
```

## Tokens

- **IMPORT_TOKEN**: selbst erzeugen, lang und zufällig (`openssl rand -hex 32`). Wird als `Authorization: Bearer …` gesendet. Gilt für `POST /api/plans`, `POST /api/tandoor/sync`, `POST /api/tandoor/rebuild/:weekStart` und `POST /api/shopping/test-item`.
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

Das Volume bleibt erhalten, Daten gehen beim Neubau nicht verloren. Vor größeren Updates ein Backup ziehen (siehe unten). Es gibt kein automatisches Ausrollen; die CI baut nur Images (GitHub Container Registry, `ghcr.io/<owner>/<repo>`). Wer das Image statt `build: .` nutzen will, trägt es in `docker-compose.yml` ein.

## Sicherung und Wiederherstellung (SQLite)

Daten: Volume `wochenplaner-data`, Datei `/data/wochenplaner.db`.

**Backup im laufenden Betrieb** (konsistent, falls `sqlite3` im Container oder auf dem Host verfügbar ist):

```sh
# Variante A: Volume-Datei mit sqlite3 auf dem Host sichern
docker run --rm -v wochenplaner-data:/data -v "$PWD":/backup alpine \
  sh -c "apk add --no-cache sqlite && sqlite3 /data/wochenplaner.db \".backup '/backup/wochenplaner-$(date +%F).db'\""
```

**Backup bei gestopptem Container** (ohne sqlite3):

```sh
docker compose stop wochenplaner
docker cp wochenplaner:/data/wochenplaner.db ./wochenplaner-$(date +%F).db
docker compose start wochenplaner
```

Bei gestopptem Container eventuell vorhandene `-wal`/`-shm`-Dateien mitkopieren.

**Wiederherstellen:**

```sh
docker compose stop wochenplaner
docker cp ./wochenplaner-2026-01-05.db wochenplaner:/data/wochenplaner.db
docker run --rm -v wochenplaner-data:/data alpine sh -c "rm -f /data/wochenplaner.db-wal /data/wochenplaner.db-shm && chown 1000:1000 /data/wochenplaner.db"
docker compose start wochenplaner
```

(UID 1000 ist der Benutzer `node` im Image.) Danach `/health` und das Dashboard prüfen.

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
| `/mcp` | MCP-Server für Claude | **geplant / in Arbeit (Phase 4)** |

Ein Import ist idempotent: Dieselbe Woche ersetzt die vorhandene, die alte Fassung bleibt als Version erhalten. Plan-Format und Skill-Anbindung: [docs/skill-anbindung.md](docs/skill-anbindung.md).

> Hinweis: `/api` und das Dashboard gehören nicht ins öffentliche Internet. Nur der MCP-Host (`mcp.example.com`) wird später nach außen freigegeben.

## Diashow aus Immich (Phase 6)

Nach einer einstellbaren Wartezeit ohne Bedienung (Standard 2 Minuten) zeigt das Dashboard die **Favoriten** aus Immich. Ein Tipp beendet die Show. Wochentage und Uhrzeitfenster (Europe/Berlin) sowie Wartezeit und Sekunden je Bild stellst du unter „Einstellungen“ ein. Im Kochmodus und bei laufenden Timern startet sie nicht.

In der `.env`: `IMMICH_ENABLED=true`, `IMMICH_URL=https://immich.example.com` und `IMMICH_API_KEY=…`. Der Key braucht nur Leserechte (`asset.read`, `asset.view`). Er bleibt im Server; die Bilder (Vorschaugröße) laufen über `/api/slideshow/asset/:id`.

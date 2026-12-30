# Mitwirken

Beiträge sind willkommen: Fehlerberichte, Verbesserungsvorschläge und Pull Requests.

## Vorgehen

1. Issue anlegen oder kommentieren, bevor du größere Änderungen beginnst.
2. Fork, dann ein Branch pro Thema (`feature/...`, `fix/...`).
3. Entwicklung und Tests: siehe Abschnitt „Entwicklung“ im [README](README.md). Vor dem Pull Request müssen `npm run lint`, `npm run typecheck`, `npx vitest run` und `npx playwright test` grün sein.
4. Neue Funktionen bekommen Tests. SQLite-Migrationen werden nur ans Ende der Liste angehängt, nie bestehende geändert.
5. Pull Request nach `main` mit kurzer Beschreibung, was und warum.

## Regeln

- Keine Geheimnisse (Tokens, Keys, iCal-Adressen), keine privaten Domains oder Personendaten in Code, Tests, Doku oder Commits. Konfiguration gehört in die `.env` (siehe `.env.example`).
- Schreibzugriffe auf Tandoor, Home Assistant und Bring! bleiben hinter den Trockenlauf-Schaltern (`TANDOOR_WRITE`, `HA_WRITE`).
- Deutsch für Oberfläche und Doku, Code und Bezeichner wie im Bestand.

Mit einem Beitrag stimmst du zu, dass er unter der [MIT-Lizenz](LICENSE) des Projekts veröffentlicht wird.

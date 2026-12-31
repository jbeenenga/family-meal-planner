## Was und warum

<!-- Kurze Beschreibung. Zugehöriges Issue: Closes #… -->

## Checkliste

- [ ] `npm run lint` ist grün
- [ ] `npm run typecheck` ist grün
- [ ] `npx vitest run` ist grün
- [ ] `npx playwright test` ist grün
- [ ] Neue Funktionen haben Tests
- [ ] SQLite-Migrationen sind nur ans Ende angehängt, bestehende unverändert
- [ ] Keine Geheimnisse, privaten Domains oder Personendaten in Code, Tests, Doku oder Commits
- [ ] Schreibzugriffe auf Tandoor, Home Assistant und Bring! bleiben hinter `TANDOOR_WRITE` / `HA_WRITE`

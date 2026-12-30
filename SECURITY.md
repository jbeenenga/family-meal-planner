# Sicherheit

## Sicherheitslücken melden

Bitte keine öffentlichen Issues für Sicherheitslücken. Nutze auf GitHub den Reiter **Security → Report a vulnerability** (privates Melden). Beschreibe, was du gefunden hast, wie man es nachstellt und welche Version betroffen ist. Eine Antwort kommt in der Regel innerhalb weniger Tage, dies ist ein Hobbyprojekt ohne feste Reaktionszeit.

## Betriebshinweise

Die App ist für den Betrieb im Heimnetz oder hinter einem VPN gedacht, nicht für das offene Internet.

- `DASHBOARD_PASSWORD` setzen, sonst haben die schreibenden Endpunkte keinen Schutz.
- Geheimnisse (Tokens, API-Keys, iCal-Adresse) gehören nur in die `.env`, nie in Issues, Pull Requests oder Logs.
- Nur über HTTPS ausliefern und `TRUST_PROXY=true` hinter dem Reverse Proxy setzen.

Details stehen im [README](README.md) unter „Anmeldung“ und im Sicherheitshinweis bei der API-Übersicht.

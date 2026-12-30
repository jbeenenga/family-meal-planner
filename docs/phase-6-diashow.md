# Phase 6 – Diashow aus Immich (geplant)

**Ziel:** Nach 2 Minuten ohne Bedienung zeigt das iPad eine Diashow mit Fotos aus dem Immich-Server. Ein Tipp beendet sie und zeigt wieder den Wochenplan. Zeitgesteuert einstellbar.

## Verhalten
- Inaktivität (kein Touch, kein Kochmodus, kein laufender Timer) länger als einstellbar (Standard 2 Min.) startet die Show.
- Zeitplan: Wochentage und Uhrzeitfenster (Europe/Berlin), z. B. Mo–Fr 06:00–22:00; außerhalb davon bleibt der Wochenplan stehen (oder, einstellbar, Bildschirm abdunkeln).
- Einstellbar: Wartezeit, Sekunden je Bild, Quelle (Album oder Zufall aus der ganzen Bibliothek), Ein/Aus. Gespeichert serverseitig in SQLite, Bedienung über eine Einstellungsseite im Dashboard.
- Kochmodus und Timer unterdrücken die Show; Wake Lock bleibt wie bisher.

## Technik
- Immich-Anbindung als eigener, abschaltbarer Adapter (`IMMICH_ENABLED`, `IMMICH_URL`, `IMMICH_API_KEY`, nur Leserechte `album.read`, `asset.read`, `asset.view`).
- Der API-Key bleibt im Server: Bilder laufen über `GET /api/slideshow/asset/:id` (Proxy der Vorschaugröße, nicht des Originals), `GET /api/slideshow/next` liefert die Bild-Liste.
- Vorladen des nächsten Bildes, sanfter Übergang; Auswahl ohne Wiederholung.
- Offline/Immich nicht erreichbar: Show startet nicht, Plan bleibt sichtbar.
- Tests: Adapter gegen Fake-Server, Zeitplan-Logik (inkl. Mitternacht, Zeitumstellung), Browser-Test mit verkürzter Wartezeit.

## Offene Fragen an den Nutzer
- Immich-URL und ein API-Key mit reinen Leserechten (nur in `.env`).
- Ganze Bibliothek, bestimmtes Album oder Favoriten?

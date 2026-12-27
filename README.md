# APC Beta

Testversion der APC. Änderungen werden hier zuerst getestet und erst danach in die richtige App (Repository apc) übernommen.

- Adresse: https://ps2000sr.github.io/apc-beta/
- Eigene Datenkopie: `beta.js` leitet alle Speichernamen von `apc.` auf `apcbeta.` um. Die Daten der richtigen App werden nur gelesen, nie verändert.
- Unterschiede zur richtigen App: `beta.js`, die mit NUR-BETA markierte Zeile in `index.html`, `manifest.webmanifest`, `sw.js` (Cache-Name) und die Symbole mit BETA-Band.

## Cloud-Abgleich (Supabase, Variante A)

- `sync.js`: gleicht die Speicherblöcke `apc.*` über das Familien-Login mit der Tabelle `public.kv` ab. Nicht in die Cloud: eigene Bilder, Coach-Aufnahmen, Name, Darstellung, Musik.
- Oben in `sync.js` stehen nur die öffentlichen Angaben (Projekt-Adresse und publishable/anon key). Der geheime Schlüssel gehört nie ins Repository.
- Zusammenführen, wenn beide Geräte gleichzeitig gespeichert haben: `apc.progress.v1` (Trainings, Tests, Rekorde) ab APC 1.95 `apc.komm.v1` (Kommentare) und ab APC 2.0 `apc.games.v1` (Matchstatistik: Tore, Assists, Strafen pro Tag); bei beiden gilt pro Eintrag der neuere Stand.
- `supabase/01_kv.sql`: Tabelle, Row Level Security und Freigaben. Einmal im SQL Editor des Supabase-Projekts ausführen.

## Login pro Familie und Freigabe (ab APC 1.9)

- `supabase/02_familien.sql`: Tabelle `public.familien` (Vorname, Name, E-Mail, Status `wartend` / `aktiv` / `deaktiviert`). Einmal im SQL Editor ausführen, nach `01_kv.sql`. Bestehende Logins werden dabei als `aktiv` übernommen.
- Neue Registrierungen landen automatisch mit Status `wartend`. Freischalten: im Supabase-Dashboard → Table Editor → `familien` den Status auf `aktiv` setzen. Sperren: `deaktiviert`.
- Trainingsdaten (`public.kv`) sind nur für Logins mit Status `aktiv` lesbar und schreibbar. Familien können ihren Status nicht selbst ändern.
- `sync.js` zeigt beim Start ein Anmeldefenster über der ganzen App, bis das Login freigeschaltet ist. Ein freigeschaltetes Gerät bleibt angemeldet und funktioniert auch offline.

## Sprachen (ab APC 2.7)

- `i18n.js` übersetzt die sichtbaren Texte, wenn auf dem Gerät eine andere Sprache gewählt ist (Eltern-Bereich → Sprache, gespeichert unter `apc.lang.v1`, nicht in der Cloud).
- Der Code bleibt deutsch; der deutsche Text ist der Schlüssel. `lang/en.js` enthält die englische Textliste (`'Deutsch':'English'`, Platzhalter `{0}`, `{1}`). Fehlt ein Eintrag, bleibt der deutsche Text.
- Weitere Sprache: neue Datei `lang/xx.js` nach demselben Muster, in `index.html` und `sw.js` eintragen und in der Sprachauswahl ergänzen.

## Technik-Check (ab APC 4.0)

- `technik.js`: eigenständiger Bereich unter Trainings (Squat mit Livebild filmen oder Video auswählen, messen, ein Tipp). Zielwerte oben in der Datei (`ZIEL`), vorläufig, noch nicht fachlich bestätigt.
- `pose/`: Körpererkennung, läuft nur auf dem Gerät. `person.bin` und `punkte.bin` sind die Modelle «pose_detection» und «pose_landmark_full» aus Google MediaPipe v0.8.10 (Apache-Lizenz 2.0), umgewandelt mit `pose/umwandeln.py`; Rechenkern `pose.wasm` aus `pose/pose.c`.
- Messwerte: `apc.technik.v1`, mit Cloud-Abgleich (nur `apc.technik.kamera` bleibt auf dem Gerät), Verlauf unter Fortschritt → Analytics → Technik; Datenschutzerklärung Version 2. Videos werden nie gespeichert oder übertragen.
- Zurück: Branch `sicherung-apc-beta-4.1` (4.1 ohne Schalter, nur seitlich), `sicherung-apc-beta-4.0` (ohne Kamera) `sicherung-apc-beta-4.1-ohne-plank` (vor dem Plank), `sicherung-apc-beta-4.1-ohne-verlauf` (vor Analytics und Abgleich), `sicherung-apc-beta-4.1-nur-squat` (vor dem Liegestütz) oder `sicherung-apc-beta-3.9` (ohne Technik-Check). Beim Zurücknehmen Cache-Nummer in `sw.js` und die Versionsnummer weiter erhöhen.

## Rechte

© 2026 APC – Athlete Performance Centre. Alle Rechte vorbehalten. Öffentlich sichtbar heisst nicht frei nutzbar – siehe `LICENSE`.

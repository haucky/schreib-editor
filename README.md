# Schreiben – Editor

Markdown-Editor als PWA für wissenschaftliches Schreiben mit Zotero und Claude Code. Er arbeitet direkt
auf einem lokalen Schreib-Ordner (`CLAUDE.md`, `projekte/<name>/text|notizen`, `literatur.bib`,
`zitate.json`) über die File System Access API – Texte verlassen den Computer nicht.

**Ausprobieren ohne Ordner:** `index.html?demo`

## Was er kann

- **Live-Vorschau** wie in Obsidian (CodeMirror 6): Markdown gerendert, Quelltext nur am Cursor.
- **Vorschläge (CriticMarkup)** `{++ ++}` `{-- --}` `{~~alt~>neu~~}` `{>> <<}` stören den Lesefluss nicht
  (`vorschlaege.js`, Entwürfe in `prototypen/vorschlaege.html`): Der Text sieht aus wie im PDF, Vorschläge sind
  nur gepunktet unterstrichen. Breites Fenster: Karten am Rand auf Höhe der Stelle; schmal: Karte auf Klick.
  „Mit Vorschlägen“ zeigt den Text, als wäre alles angenommen. **Prüfen** geht sie einzeln durch (Rest gedämpft,
  Tab/⇧Tab blättern, Enter annehmen, Alt+⌫ ablehnen, Esc beenden). Der vorgeschlagene Text ist überall ein
  Eingabefeld – vor dem Annehmen anpassen, ohne den Prüfmodus zu verlassen; der übrige Text bleibt editierbar.
  Alt+Klick setzt den Cursor in den Vorschlag (Quelltext). Bewusst kein „alle annehmen“.
- **Fragen verlinken** (`links.js`): Rechtsklick auf eine Frage/Überschrift (im Text oder in der Gliederung) kopiert
  `[Fragetext](#anker)`; Rechtsklick im Text → „Link zu einer Frage einfügen …“ mit Suche über alle Kapitel
  (mit Auswahl wird die Auswahl zum Linktext). Fehlt ein fester Anker, bekommt die Überschrift `{#frage-…}` –
  zeigt schon ein Link auf den automatischen Anker, wird genau dieser fest. ⇧ + Rechtsklick: Browser-Menü.
- **Kommentare ohne Textstelle**: `{>>…<<}` allein in einer Zeile erscheint als Band zwischen den Absätzen
  (× löscht die Zeile, Klick zeigt den Quelltext). `Faden N:` und `Abschnitt:` gelten für den Abschnitt darunter
  (Klammer links); `Faden ?:` ist eine Lücke. Der rote Faden erscheint oben als Strecke 1 → 2 → ? → 3.
- **Belege aus Zotero-Markierungen**: `((KEY))` → „(vgl. Pearce u. a. 2015, S. 1)“, `((K1; K2))` mehrere
  Stellen, `((@KEY))` Autor im Satz, `„((KEY))“` wörtlich – angezeigt wie im PDF; beim Drüberfahren der
  markierte Originaltext und `zotero://open-pdf/…` direkt zur Stelle. Panel „Zitate“ listet alle Markierungen,
  zeigt, welche im Text stehen, und fügt Belege ein („Beleg“ direkt hinter einem Beleg ergänzt ihn).
  „vgl.“ aus `projekt.yaml` → `beleg_praefix`.
- **Hochschul-Profil**: `richtlinie: "kh-freiburg"` in `projekt.yaml` lädt
  `vorlagen/richtlinien/<r>/profil.yaml` als Standard (Werte in `projekt.yaml` gehen vor). Mit
  `zitierweise: "apa"` erscheinen Belege wie im PDF als „(Pearce et al., 2015, S. 1)“, mehrere Quellen
  alphabetisch.
- **Querverweise** `[Text](#sec:x)` springen zur Überschrift, auch in anderen Kapiteln.
- **Pandoc-Zitate** `[@key, S]` hervorgehoben, Schlüssel ohne Eintrag in `literatur.bib` rot.
- **Wellen** (1 Ideen · 2 Fragen · 3 Antworten & Belege · 4 Überarbeiten) pro Projekt
  (`Aktuelle Welle: N` in der Projekt-`CLAUDE.md`) und pro Datei (`<!-- welle: N -->`).
- **Gliederung** aus den Überschriften, Fragen (`## Frage: …?`) markiert, Abschnitte per Drag & Drop umordnen.
- **Projektinfo**: Abgabe (Resttage), Wörter gegenüber Umfang, offene Vorschläge pro Datei.
- **Zusammenarbeit mit Claude Code**: speichert automatisch, lädt Änderungen von außen nach,
  meldet einen Konflikt statt zu überschreiben.
- Solarized hell/dunkel, offline-fähig, installierbar.

Braucht Chrome oder Edge am Computer (File System Access API).

## Aufbau

Vanilla-JS-Module, kein Build-Schritt. CodeMirror liegt gebündelt in `vendor/codemirror.js`
(neu bauen: `vendor/codemirror/build.sh`). Design, Dateizugriff, Typografie und Service Worker
stammen aus [picker](https://github.com/haucky/picker).

| Datei | Inhalt |
|---|---|
| `app.js` | Oberfläche, Projekte, Speichern, Abgleich mit der Platte, Panels |
| `editor.js` | CodeMirror mit Live-Vorschau, CriticMarkup, Zitat-Codes |
| `critic.js` | CriticMarkup finden, annehmen, ablehnen |
| `projekt.js` | Wellen, `projekt.yaml`, Gliederung, Wörter, Codes, `.bib` |
| `fs.js` | Ordnerzugriff, Rechte, Demo-Ordner im Speicher |
| `demo.js` | Beispielprojekt für `?demo` |

## Tests

```bash
node tests/logik.test.mjs                       # critic.js, projekt.js
python3 -m http.server 8765                      # dann im Browser:
open "http://localhost:8765/?demo&selftest"      # Ergebnis im Seitentitel/der Konsole
```

Nach Änderungen an der App-Shell `CACHE` in `service-worker.js` hochzählen.

// Browser-Selbsttest im Demo-Modus: http://localhost:8765/?demo&selftest
// Ergebnis in der Konsole (SELFTEST …) und als Seitentitel. Headless:
//   chrome --headless=new --enable-logging=stderr --virtual-time-budget=8000 --dump-dom "http://127.0.0.1:8765/?demo&selftest"
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Warten, bis fn() etwas Wahres liefert (Karten erscheinen erst im nächsten Animations-Frame). */
async function until(fn, ms = 2000) {
  const ende = Date.now() + ms;
  for (;;) {
    const r = fn();
    if (r || Date.now() > ende) return r;
    await wait(16);
  }
}

export async function run({ S, save, poll, openFile, renderPanel, fsx }) {
  const results = [];
  const check = (name, ok, info = '') => { results.push({ name, ok: !!ok, info: ok ? '' : String(info).slice(0, 300) }); document.title = 'SELFTEST LÄUFT nach: ' + name; };
  const dir = S.p.dir;
  const path = `${dir}/text/02-hauptteil.md`;
  try {
    await openFile(path);
    const ed = S.editor;
    check('Datei geöffnet', ed.value.includes('{~~Langzeitstudie~>Längsschnittstudie~~}'), ed.value.slice(0, 80));

    // Live-Vorschau: Zitat-Code als Zitat, Vorschlag mit Knöpfen, Kommentar mit „Erledigt“
    const dom = document.querySelector('.md-editor');
    check('Wörtliches Zitat gerendert', dom.querySelector('.cm-beleg-direkt .cm-zitat-text')?.textContent.includes('faster bonding'));
    check('Autor im Satz (APA)', dom.querySelector('.cm-beleg-autor-text')?.textContent === 'Pearce et al. (2015, S. 1)',
      dom.querySelector('.cm-beleg-autor-text')?.textContent);
    check('Mehrere Stellen (APA, alphabetisch)', [...dom.querySelectorAll('.cm-beleg-text')].some((x) => x.textContent === '(Daykin et al., 2018, S. 1; Pearce et al., 2015, S. 1)'),
      [...dom.querySelectorAll('.cm-beleg-text')].map((x) => x.textContent).join(' | '));
    check('Karte mit beiden Zitaten', [...dom.querySelectorAll('.cm-beleg-indirekt .cm-card-quote')].length >= 2);
    // Abschnitts-Kommentare: Band im Text, Klammer an den Zeilen darunter, roter Faden als Strecke
    const baender = () => [...dom.querySelectorAll('.cm-a-band')];
    check('Abschnitts-Kommentare als Band', baender().length >= 3 && !dom.textContent.includes('{>>Faden') && dom.querySelector('.cm-a-faden') && dom.querySelector('.cm-a-hinweis'),
      `${baender().length}`);
    check('Roter Faden: Strecke mit Lücke', dom.querySelector('.cm-a-strecke')?.textContent.replace(/\s+/g, '').startsWith('1Singen')
      && dom.querySelector('.cm-a-strecke .cm-a-frage')?.title.includes('Brücke'), dom.querySelector('.cm-a-strecke')?.textContent);
    const f2 = baender().find((b) => b.textContent.includes('Roter Faden 2'));
    check('Faden gilt für den Abschnitt darunter', dom.querySelectorAll(`.cm-a-b-${f2?.dataset.afrom}`).length >= 5);
    check('Abschnitts-Kommentare nicht im Prüfmodus', !document.getElementById('btn-pruefen').textContent.includes('6'),
      document.getElementById('btn-pruefen').textContent);
    const vorWeg = ed.value;
    const nVor = (ed.value.match(/^\{>>/gm) || []).length;
    baender()[0].querySelector('.cm-a-x').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await wait(30);
    check('Band wegklicken löscht die Zeile', !ed.value.includes('{>>Hinweis:') && (ed.value.match(/^\{>>/gm) || []).length === nVor - 1 && !ed.value.includes('\n\n\n'), ed.value.slice(0, 120));
    ed.set(vorWeg);
    await wait(30);

    // Fragen verlinken: Rechtsklick auf eine Frage kopiert den Link, Rechtsklick im Text fügt einen ein
    const rechts = (node) => {
      const r = node.getBoundingClientRect();
      node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 }));
    };
    const vorLinks = ed.value;
    ed.jumpTo(ed.value.indexOf('Mehr dazu in'));
    const frageZeile = await until(() => [...dom.querySelectorAll('.cm-frage')].find((x) => x.textContent.includes('Wie lief die Singpause')));
    rechts(frageZeile);
    const m1 = await until(() => document.querySelector('.ctx-menue'));
    check('Kontextmenü auf Frage', m1?.textContent.includes('Link zu dieser Frage kopieren'), m1?.textContent);
    m1.querySelector('.ctx-eintrag').click();
    await until(() => S.zwischenablage);
    check('Link kopiert, Frage bekommt festen Anker', S.zwischenablage === '[Wie lief die Singpause ab?](#frage-singpause)'
      && ed.value.includes('## Frage: Wie lief die Singpause ab? {#frage-singpause}'), `${S.zwischenablage} | ${ed.value.slice(-200)}`);
    const absatz = await until(() => [...dom.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('Mehr dazu in')));
    rechts(absatz);
    const m2 = await until(() => document.querySelector('.ctx-menue'));
    check('Kontextmenü im Text', m2?.textContent.includes('Link zu einer Frage einfügen'), m2?.textContent);
    m2.querySelector('.ctx-eintrag').click();
    const ein = await until(() => document.querySelector('.ctx-suche input'));
    ein.value = 'wohlbef';
    ein.dispatchEvent(new Event('input'));
    check('Suche findet Frage', document.querySelector('.ctx-treffer.aktiv')?.textContent.includes('Was weiß man über Singen'),
      document.querySelector('.ctx-liste')?.textContent);
    ein.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => ed.value.includes('](#frage-singen-wohlbefinden)'));
    check('Link eingefügt', ed.value.includes('[Was weiß man über Singen und Wohlbefinden?](#frage-singen-wohlbefinden)')
      && ed.value.includes('Wohlbefinden? {#frage-singen-wohlbefinden}'), ed.value.slice(0, 400));
    // Überschrift in einem anderen Kapitel, auf deren automatischen Anker schon [Fazit](#fazit) zeigt
    rechts(absatz);
    (await until(() => document.querySelector('.ctx-menue'))).querySelector('.ctx-eintrag').click();
    const ein2 = await until(() => document.querySelector('.ctx-suche input'));
    ein2.value = 'fazit';
    ein2.dispatchEvent(new Event('input'));
    ein2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const fazitPfad = S.p.text.find((x) => x.endsWith('03-fazit.md'));
    await until(() => (S.p.inhalte.get(fazitPfad) || '').includes('{#fazit}'));
    check('Anker im anderen Kapitel, bestehender Link bleibt gültig', (await fsx.read(fazitPfad)).text.startsWith('# Fazit {#fazit}'),
      (await fsx.read(fazitPfad)).text.slice(0, 60));
    ed.set(vorLinks);
    await wait(30);

    // Vorschläge leise: kein Markup, keine Knöpfe im Text – nur eine unterstrichene Stelle
    const anker = () => [...dom.querySelectorAll('.cm-v-anker')].find((x) => x.textContent === 'Langzeitstudie');
    check('Vorschlag leise im Text', anker() && !dom.textContent.includes('{~~') && !dom.querySelector('.cm-crit-new'),
      dom.textContent.slice(0, 200));
    // Ansicht „Mit Vorschlägen“
    document.querySelector('[data-ansicht="vorschlag"]').click();
    await wait(20);
    check('Ansicht mit Vorschlägen', [...dom.querySelectorAll('.cm-v-vorschau')].some((x) => x.textContent === 'Längsschnittstudie'));
    document.querySelector('[data-ansicht="original"]').click();
    await wait(20);

    // Klick öffnet Karte; Vorschlag vor dem Annehmen anpassen
    anker().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    const karte = await until(() => document.querySelector('.v-popover, .v-randkarte.v-aktiv'));
    const ta = karte?.querySelector('textarea');
    check('Karte mit Eingabefeld', ta && ta.value === 'Längsschnittstudie', karte?.textContent || `karten=${document.querySelectorAll('.v-karte').length} layer=${document.querySelector('.v-layer')?.className} offen=${dom.querySelectorAll('.cm-v-offen').length}`);
    if (!ta) throw new Error('keine Karte');
    ta.focus();
    ta.value = 'Längsschnittstudie (sieben Monate)';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(30);
    check('Vorschlag angepasst', ed.value.includes('{~~Langzeitstudie~>Längsschnittstudie (sieben Monate)~~}'), ed.value.slice(150, 320));
    check('Eingabefeld bleibt beim Tippen', document.activeElement === ta);
    karte.querySelector('.v-ja').click();
    await wait(30);
    check('Angepasste Fassung angenommen', ed.value.includes('eine Längsschnittstudie (sieben Monate) mit') && !ed.value.includes('{~~'), ed.value.slice(150, 320));

    // Prüfmodus: ein Vorschlag nach dem anderen, anpassen und weiterschreiben ohne den Modus zu verlassen
    ed.dispatch({ changes: { from: ed.value.length, insert: '\nDas ist {~~gut~>sehr gut~~} so.\n' } });
    ed.jumpTo(0);
    document.getElementById('btn-pruefen').click();
    await until(() => document.querySelector('.v-bar'));
    check('Prüfmodus an', ed.modus === 'pruefen' && document.querySelector('.v-bar') && dom.querySelector('.cm-v-dim'));
    const bar = () => document.querySelector('.v-bar');
    bar().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    const bta = await until(() => bar().querySelector('textarea'));
    check('Prüfmodus: nächster Vorschlag', bta && bta.value === 'sehr gut', bar().textContent);
    bta.value = 'ziemlich gut';
    bta.dispatchEvent(new Event('input', { bubbles: true }));
    ed.dispatch({ changes: { from: ed.value.indexOf('# '), insert: 'X' } });   // woanders im Text tippen
    await wait(100);
    check('Prüfmodus bleibt beim Editieren', ed.modus === 'pruefen' && bar().querySelector('textarea')?.value === 'ziemlich gut');
    bar().querySelector('.v-ja').click();
    await until(() => bar() && !bar().querySelector('textarea'));
    check('Prüfmodus: angepasst angenommen', ed.value.includes('Das ist ziemlich gut so.'), ed.value.slice(-60));
    check('Prüfmodus: springt weiter', ed.modus === 'pruefen' && bar()?.textContent.includes('Eisbrecher'), bar()?.textContent);
    bar().querySelector('.v-ja').click();   // Kommentar erledigt → nichts mehr offen
    await until(() => !bar());
    check('Prüfmodus endet, wenn alles erledigt', ed.modus === 'lesen' && !bar() && ed.value.includes('Eisbrecher') && !ed.value.includes('{=='));
    ed.dispatch({ changes: { from: ed.value.indexOf('X# '), to: ed.value.indexOf('X# ') + 1 } });
    ed.dispatch({ changes: { from: ed.value.indexOf('\nDas ist ziemlich'), to: ed.value.length, insert: '\n' } });

    // Speichern schreibt in den Ordner
    await save();
    const disk = await fsx.read(path);
    check('Gespeichert', disk.text === ed.value && !S.file.dirty);

    // Änderung von außen (Claude) wird übernommen, wenn hier nichts ungespeichert ist
    await wait(5);
    await fsx.write(path, disk.text + '\nVon Claude ergänzt.\n');
    await poll(true);
    check('Externe Änderung übernommen', ed.value.endsWith('Von Claude ergänzt.\n'), ed.value.slice(-60));

    // Konflikt: hier ungespeichert + außen geändert
    ed.dispatch({ changes: { from: ed.value.length, insert: 'Mein Satz.' } });
    await wait(5);
    await fsx.write(path, ed.value.replace('Mein Satz.', '') + 'Claude nochmal.\n');
    clearTimeout(S.saveTimer);
    await poll(true);
    check('Konflikt erkannt', !document.getElementById('conflict-bar').hidden && S.conflict);
    document.getElementById('btn-take-disk').click();
    check('Konflikt: Platte geladen', ed.value.endsWith('Claude nochmal.\n') && !S.conflict && !S.file.dirty, ed.value.slice(-60));

    // Welle setzen
    const sel = document.getElementById('welle-select');
    sel.value = '4';
    sel.dispatchEvent(new Event('change'));
    check('Welle gesetzt', ed.value.startsWith('<!-- welle: 4 -->\n#'), ed.value.slice(0, 40));

    // Zitate-Panel: Code als benutzt markiert, Einfügen
    S.tab = 'zitate';
    document.getElementById('panel-body').innerHTML = '';
    renderPanel();
    const body = document.getElementById('panel-body');
    check('Richtlinie in der Seitenleiste', document.getElementById('projekt-info').textContent.includes('Richtlinie KH Freiburg'));
    check('Zitate-Panel', body.textContent.includes('Pearce u. a. 2015') && body.querySelector('.benutzt'));
    ed.jumpTo(ed.value.length);
    ed.insert('\nNeuer Satz ');
    body.querySelector('button[data-code="RIPPPAXD"][data-art="beleg"]').click();
    check('Beleg eingefügt', ed.value.endsWith('Neuer Satz ((RIPPPAXD))'), ed.value.slice(-40));
    body.querySelector('button[data-code="DEMOGELB"][data-art="beleg"]').click();
    check('Stelle zum Beleg hinzugefügt', ed.value.endsWith('Neuer Satz ((RIPPPAXD; DEMOGELB))'), ed.value.slice(-40));
    ed.insert('. ');
    body.querySelector('button[data-code="DEMOGELB"][data-art="autor"]').click();
    check('Autor im Satz eingefügt', ed.value.endsWith('((@DEMOGELB))'), ed.value.slice(-40));

    // Vorschläge-Panel
    S.tab = 'vorschlaege';
    renderPanel();
    check('Vorschläge-Panel', document.querySelector('#panel-body .leer') || document.querySelectorAll('#panel-body .karte').length >= 1);

    // Gliederung: Abschnitt verschieben per Drag & Drop
    S.tab = 'gliederung';
    renderPanel();
    const items = document.querySelectorAll('#panel-body .gl-item');
    const dt = new DataTransfer();
    items[3].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    const r = items[1].getBoundingClientRect();
    items[1].dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, clientY: r.top + 1 }));
    items[1].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const v = ed.value;
    check('Abschnitt verschoben', v.indexOf('Wie lief die Singpause') < v.indexOf('Was weiß man'), v.slice(0, 200));

    // Querverweis [Fazit](#fazit) springt in die andere Datei, ohne Seitenwechsel
    ed.jumpTo(ed.value.indexOf('[Fazit]'));
    ed.view.dispatch({ selection: { anchor: 0 } });   // Cursor weg vom Link, damit er gerendert ist
    const link = await until(() => [...document.querySelectorAll('.md-editor .cm-weblink')].find((a) => a.getAttribute('href') === '#fazit'));
    const vorher = location.href;
    link.click();
    await until(() => S.file.path.endsWith('03-fazit.md'));
    check('Querverweis öffnet Kapitel', S.file.path.endsWith('03-fazit.md') && location.href === vorher, S.file.path);
    await openFile(path);

    // Neue Datei per Wechsel: andere Datei öffnen speichert vorher
    await openFile(`${dir}/text/01-einleitung.md`);
    check('Beim Wechsel gespeichert', (await fsx.read(path)).text === v);
  } catch (e) {
    check('Ausnahme', false, e.stack || e);
  }
  const ok = results.every((r) => r.ok);
  console.log('SELFTEST ' + (ok ? 'OK' : 'FEHLER') + ' ' + JSON.stringify(results.filter((r) => !r.ok)));
  console.log('SELFTEST-DETAILS ' + results.map((r) => `${r.ok ? '✓' : '✗'} ${r.name}`).join(' | '));
  document.title = `SELFTEST ${ok ? 'OK' : 'FEHLER'}`;
}

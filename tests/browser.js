// Browser-Selbsttest im Demo-Modus: http://localhost:8765/?demo&selftest
// Ergebnis in der Konsole (SELFTEST …) und als Seitentitel. Headless:
//   chrome --headless=new --enable-logging=stderr --virtual-time-budget=8000 --dump-dom "http://127.0.0.1:8765/?demo&selftest"
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ S, save, poll, openFile, renderPanel, fsx }) {
  const results = [];
  const check = (name, ok, info = '') => results.push({ name, ok: !!ok, info: ok ? '' : String(info).slice(0, 300) });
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
    check('Vorschlag mit ✓/✗', dom.querySelectorAll('.cm-crit-actions button').length >= 2);
    check('Kommentar sichtbar', dom.querySelector('.cm-kommentar-text')?.textContent.includes('Fachbegriff'));

    // „Erledigt“ am angehängten Kommentar entfernt nur den Kommentar
    const done = [...dom.querySelectorAll('.cm-kommentar-done')][0];
    done.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    check('Erledigt: nur Kommentar weg', ed.value.includes('{~~Langzeitstudie~>Längsschnittstudie~~} mit') && !ed.value.includes('Fachbegriff'), ed.value.slice(150, 300));

    // ✓ nimmt die Ersetzung an
    dom.querySelector('.cm-crit-yes').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    check('Annehmen', ed.value.includes('eine Längsschnittstudie mit') && !ed.value.includes('{~~'), ed.value.slice(150, 300));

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
    check('Vorschläge-Panel', document.querySelectorAll('#panel-body .karte').length >= 1);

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
    ed.jumpTo(0);
    await new Promise((r) => setTimeout(r, 50));
    const link = [...document.querySelectorAll('.md-editor .cm-weblink')].find((a) => a.getAttribute('href') === '#fazit');
    const vorher = location.href;
    link.click();
    await new Promise((r) => setTimeout(r, 100));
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

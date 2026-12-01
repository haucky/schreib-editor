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
    check('Zitat-Code gerendert', dom.querySelector('.cm-zitat .cm-zitat-text')?.textContent.includes('faster bonding'));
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
    check('Zitate-Panel', body.textContent.includes('Pearce et al. 2015') && body.querySelector('.benutzt'));
    ed.jumpTo(ed.value.length);
    body.querySelector('button[data-ins*="DEMOGELB"]').click();
    check('Code eingefügt', ed.value.includes('{{DEMOGELB}}'));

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

// Fragen verlinken über ein eigenes Kontextmenü (Rechtsklick).
//   Auf einer Überschrift/Frage: „Link zu dieser Frage kopieren“ → [Fragetext](#anker) in die Zwischenablage.
//   Im übrigen Text: „Link zu einer Frage einfügen …“ → Suche über alle Fragen des Projekts.
//   ⇧ + Rechtsklick öffnet weiterhin das Menü des Browsers (z. B. für die Rechtschreibung).
// Hat die Frage noch keinen festen Anker, bekommt sie beim ersten Verlinken {#frage-…} ans Zeilenende,
// damit der Link hält, auch wenn du die Frage später umformulierst.
import { outline, ankerVon, festerAnker, neuerAnker, linkAuf, passt, frageText } from './projekt.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/**
 * api: { view(), dateien() → [{ path, text }], aktuell() → path, schreibeDatei(path, text) → Promise,
 *        toast(msg), titel(path) }
 */
export function links(api) {
  let menue = null;
  let suche = null;
  const zu = () => { menue?.remove(); menue = null; };
  const zuSuche = () => { suche?.remove(); suche = null; };
  document.addEventListener('mousedown', (e) => {
    if (menue && !menue.contains(e.target)) zu();
    if (suche && !suche.contains(e.target)) zuSuche();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menue) { zu(); e.preventDefault(); } });
  window.addEventListener('blur', zu);

  /** Alle Überschriften des Projekts (Fragen zuerst), mit Datei. */
  function ueberschriften() {
    const out = [];
    for (const { path, text } of api.dateien()) {
      const zeilen = text.split('\n');
      for (const h of outline(text)) out.push({ ...h, path, zeile: zeilen[h.line - 1] });
    }
    return out;
  }

  /** Fester Anker der Überschrift; fehlt er, wird er gesetzt (aktuelle Datei im Editor, sonst auf der Platte). */
  async function anker(h) {
    const fest = festerAnker(h.zeile);
    if (fest) return fest;
    // Zeigt schon ein Link auf den automatischen Anker (z. B. [Fazit](#fazit)), diesen fest machen – sonst bräche er
    const auto = ankerVon(h.zeile);
    const genutzt = api.dateien().some((d) => d.text.includes(`](#${auto})`));
    const vorhanden = ueberschriften().map((x) => ankerVon(x.zeile));
    const id = genutzt ? auto : neuerAnker(h.title, vorhanden, h.frage);
    const zusatz = ` {#${id}}`;
    const zeileTrim = h.zeile.replace(/\s+$/, '');
    if (h.path === api.aktuell()) {
      const view = api.view();
      const line = view.state.doc.line(h.line);
      view.dispatch({ changes: { from: line.from + zeileTrim.length, to: line.to, insert: zusatz }, userEvent: 'input.anker' });
    } else {
      const text = api.dateien().find((d) => d.path === h.path).text;
      const zeilen = text.split('\n');
      if (zeilen[h.line - 1] !== h.zeile) throw new Error('Datei hat sich geändert');
      zeilen[h.line - 1] = zeileTrim + zusatz;
      await api.schreibeDatei(h.path, zeilen.join('\n'));
    }
    return id;
  }

  async function kopiere(text) {
    api.zwischenablage?.(text);
    // Die Zwischenablage antwortet ohne Fensterfokus manchmal gar nicht – dann nach 1 s der alte Weg
    try {
      const ok = await Promise.race([navigator.clipboard.writeText(text).then(() => true), new Promise((r) => setTimeout(() => r(false), 1000))]);
      if (ok) return true;
    } catch { /* unten */ }
    const ta = el('textarea'); ta.value = text; document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove();
    return ok;
  }

  function zeigeMenue(x, y, eintraege) {
    zu();
    menue = el('div', 'ctx-menue');
    menue.setAttribute('role', 'menu');
    for (const e of eintraege) {
      if (e === '-') { menue.append(el('div', 'ctx-trenner')); continue; }
      if (e.hinweis) { menue.append(el('div', 'ctx-hinweis', e.hinweis)); continue; }
      const b = el('button', 'ctx-eintrag');
      b.setAttribute('role', 'menuitem');
      b.append(el('span', '', e.text));
      if (e.taste) b.append(el('kbd', '', e.taste));
      b.disabled = !!e.aus;
      b.addEventListener('mousedown', (ev) => ev.preventDefault());   // Auswahl im Editor behalten
      b.addEventListener('click', () => { zu(); e.tun(); });
      menue.append(b);
    }
    document.body.append(menue);
    const r = menue.getBoundingClientRect();
    menue.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
    menue.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
    menue.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
    menue.addEventListener('keydown', (e) => {
      const bs = [...menue.querySelectorAll('button:not([disabled])')];
      const i = bs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
    });
  }

  /** Suche über alle Fragen (und übrigen Überschriften) des Projekts; Enter fügt den Link ein. */
  function zeigeSuche(x, y, von, bis) {
    zuSuche();
    const view = api.view();
    const auswahl = view.state.doc.sliceString(von, bis);
    suche = el('div', 'ctx-suche');
    const ein = el('input');
    ein.type = 'search';
    ein.placeholder = auswahl ? `„${auswahl.slice(0, 30)}${auswahl.length > 30 ? '…' : ''}“ verlinken mit …` : 'Frage suchen …';
    const liste = el('div', 'ctx-liste');
    suche.append(ein, liste);
    document.body.append(suche);
    let treffer = [];
    let i = 0;
    const aktuell = api.aktuell();
    const zeichne = () => {
      const alle = ueberschriften().filter((h) => passt(ein.value, h.title, api.titel(h.path)));
      treffer = [...alle.filter((h) => h.frage), ...alle.filter((h) => !h.frage)].slice(0, 40);
      i = Math.min(i, Math.max(0, treffer.length - 1));
      liste.replaceChildren();
      if (!treffer.length) { liste.append(el('div', 'ctx-leer', 'Keine passende Frage.')); return; }
      let warFrage = true;
      treffer.forEach((h, n) => {
        if (warFrage && !h.frage) { liste.append(el('div', 'ctx-gruppe', 'Weitere Überschriften')); warFrage = false; }
        const z = el('button', 'ctx-treffer' + (n === i ? ' aktiv' : ''));
        z.append(el('span', 'ctx-titel', h.frage ? frageText(h.title) : h.title),
          el('span', 'ctx-datei', h.path === aktuell ? 'dieses Kapitel' : api.titel(h.path)));
        z.addEventListener('mousedown', (ev) => { ev.preventDefault(); waehle(h); });
        liste.append(z);
      });
      liste.querySelector('.aktiv')?.scrollIntoView({ block: 'nearest' });
    };
    const waehle = async (h) => {
      zuSuche();
      let id;
      try { id = await anker(h); } catch (e) { api.toast(`Konnte keinen Anker setzen: ${e.message}`); return; }
      const v = api.view();
      // Positionen können sich verschoben haben, wenn der Anker in dieser Datei gesetzt wurde
      const verschoben = h.path === api.aktuell() && h.from < von ? `{#${id}}`.length + 1 : 0;
      const a = von + verschoben, b = bis + verschoben;
      const link = linkAuf(h.title, id, auswahl);
      v.dispatch({ changes: { from: a, to: b, insert: link }, selection: { anchor: a + link.length }, userEvent: 'input.link' });
      v.focus();
      api.toast(`Verlinkt mit „${frageText(h.title)}“.`);
    };
    ein.addEventListener('input', () => { i = 0; zeichne(); });
    ein.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); i = Math.min(i + 1, treffer.length - 1); zeichne(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); i = Math.max(i - 1, 0); zeichne(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (treffer[i]) waehle(treffer[i]); }
      else if (e.key === 'Escape') { e.preventDefault(); zuSuche(); api.view().focus(); }
    });
    zeichne();
    const r = suche.getBoundingClientRect();
    suche.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    suche.style.top = Math.max(8, Math.min(y, innerHeight - 340)) + 'px';
    ein.focus();
  }

  async function linkKopieren(h) {
    let id;
    try { id = await anker(h); } catch (e) { api.toast(`Konnte keinen Anker setzen: ${e.message}`); return; }
    const md = linkAuf(h.title, id);
    const ok = await kopiere(md);
    api.toast(ok ? `Link kopiert: ${md}` : 'Kopieren hat nicht geklappt.', 4500);
  }

  /** Rechtsklick im Editor. */
  function kontext(e) {
    if (e.shiftKey) return;   // Browser-Menü (Rechtschreibung, …)
    const view = api.view();
    // Zeile aus dem angeklickten Element (zuverlässiger als die Koordinaten neben Block-Widgets)
    const zeileEl = e.target.closest?.('.cm-line');
    if (!zeileEl && !e.target.closest?.('.cm-content')) return;   // z. B. Band oder Karte: eigenes Verhalten
    let pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (zeileEl) {
      const start = view.posAtDOM(zeileEl);
      const ende = view.state.doc.lineAt(start).to;
      if (pos == null || pos < start || pos > ende) pos = start;
    }
    if (pos == null) return;
    e.preventDefault();
    const sel = view.state.selection.main;
    const inAuswahl = !sel.empty && pos >= sel.from && pos <= sel.to;
    const von = inAuswahl ? sel.from : pos;
    const bis = inAuswahl ? sel.to : pos;
    const line = view.state.doc.lineAt(pos);
    const h = /^#{1,6}\s/.test(line.text) && ueberschriften().find((x) => x.path === api.aktuell() && x.line === line.number);
    const eintraege = [];
    if (h) {
      eintraege.push({ text: h.frage ? 'Link zu dieser Frage kopieren' : 'Link zu dieser Überschrift kopieren', tun: () => linkKopieren(h) });
    } else {
      eintraege.push({ text: inAuswahl ? 'Auswahl mit einer Frage verlinken …' : 'Link zu einer Frage einfügen …', tun: () => zeigeSuche(e.clientX, e.clientY, von, bis) });
    }
    eintraege.push('-',
      { text: 'Ausschneiden', taste: '⌘X', aus: sel.empty, tun: async () => { await kopiere(view.state.sliceDoc(sel.from, sel.to)); view.dispatch({ changes: { from: sel.from, to: sel.to }, userEvent: 'delete.cut' }); } },
      { text: 'Kopieren', taste: '⌘C', aus: sel.empty, tun: () => kopiere(view.state.sliceDoc(sel.from, sel.to)) },
      { text: 'Einfügen', taste: '⌘V', tun: async () => {
        try {
          const t = await navigator.clipboard.readText();
          view.dispatch({ changes: { from: von, to: bis, insert: t }, selection: { anchor: von + t.length }, userEvent: 'input.paste' });
          view.focus();
        } catch { api.toast('Einfügen bitte mit ⌘V – der Browser erlaubt es hier nicht.'); }
      } },
      { hinweis: '⇧ + Rechtsklick: Menü des Browsers (Rechtschreibung)' });
    zeigeMenue(e.clientX, e.clientY, eintraege);
  }

  return { kontext, linkKopieren, zeigeSuche, ueberschriften };
}

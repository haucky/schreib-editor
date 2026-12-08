// Vorschläge (CriticMarkup) anzeigen, ohne den Lesefluss zu stören – siehe prototypen/vorschlaege.html.
//
//   Lesen:   Der Text sieht aus wie im PDF (Original) oder wie mit allen Vorschlägen (Vorschau).
//            Vorschläge sind nur gepunktet unterstrichen, Einfügungen/Kommentare ein kleiner Punkt.
//            Breites Fenster: Karten am Rand auf Höhe der Stelle. Schmales Fenster: Karte auf Klick.
//   Prüfen:  Ein Vorschlag nach dem anderen, ausgeklappt im Text, Rest gedämpft, Leiste unten.
//
// In jeder Karte (und in der Prüf-Leiste) ist der vorgeschlagene Text ein Eingabefeld: Was du dort
// tippst, ändert sofort den Vorschlag in der Datei – „Annehmen“ übernimmt dann deine Fassung.
// Der Text drumherum bleibt jederzeit editierbar; der Prüfmodus bleibt dabei an seiner Stelle.
import { StateField, StateEffect, EditorView, Decoration, WidgetType, ViewPlugin } from './vendor/codemirror.js';
import { findCritic, resolveChange, ARTEN, beitragText, frageEinfuegen, kommentarSauber } from './critic.js';

export const setModus = StateEffect.define();    // 'lesen' | 'pruefen'
export const setAnsicht = StateEffect.define();  // 'original' | 'vorschlag'
export const setAktiv = StateEffect.define();    // Position | null – geöffnete Karte bzw. aktueller Vorschlag im Prüfmodus
const setFokus = StateEffect.define();

const RAND_MIN = 300;   // so viel Platz rechts neben dem Text → Karten am Rand

/** Vorschläge und Kommentare an Stellen (einmal pro Änderung geparst) – ohne Abschnitts-Kommentare. */
const parse = (doc) => {
  const alle = findCritic(doc.toString());
  return { stellen: alle.filter((it) => !it.block), bloecke: alle.filter((it) => it.block) };
};
const geparst = StateField.define({
  create: (s) => parse(s.doc),
  update: (v, tr) => (tr.docChanged ? parse(tr.state.doc) : v),
});
const kritik = { feld: geparst };   // Kurzform: feld(state, kritik) → Stellen
const feld = (state, f) => (f === kritik ? state.field(geparst).stellen : state.field(f));

export const vState = StateField.define({
  create: () => ({ modus: 'lesen', ansicht: 'original', aktiv: null, fokus: false }),
  update(v, tr) {
    let n = v;
    // assoc 1: wird der aktuelle Vorschlag erledigt, rutscht die Marke hinter ihn → nächster Vorschlag
    if (tr.docChanged && v.aktiv != null) n = { ...n, aktiv: tr.changes.mapPos(v.aktiv, 1) };
    for (const e of tr.effects) {
      if (e.is(setModus)) n = { ...n, modus: e.value };
      else if (e.is(setAnsicht)) n = { ...n, ansicht: e.value };
      else if (e.is(setAktiv)) n = { ...n, aktiv: e.value };
      else if (e.is(setFokus)) n = { ...n, fokus: e.value };
    }
    return n;
  },
});

export const vorschlaegeIn = (state) => feld(state, kritik);

/** Vorschlag an/nach der aktiven Position (im Prüfmodus: nach dem Erledigen automatisch der nächste). */
export function aktivesItem(state) {
  const { aktiv } = state.field(vState);
  if (aktiv == null) return null;
  return feld(state, kritik).find((it) => it.to > aktiv) || null;
}

const part = (it, kind) => it.parts.find((p) => p.kind === kind);

/* ---------- Abschnitts-Kommentare (allein in einer Zeile, nicht an Text gebunden) ---------- */

const BLOCK = {
  faden: ['🧵', 'Roter Faden'], luecke: ['?', 'Lücke im roten Faden'], abschnitt: ['💬', 'Zum Abschnitt'],
  hinweis: ['💡', 'Hinweis'], leser: ['💬', 'Leser'], anfrage: ['❓', 'Frage an Claude'], claude: ['✳︎', 'Claude'],
};

/* ---------- Fäden: Antworten auf Kommentare, Fragen an Claude ---------- */

const WER = { claude: 'Claude', frage: 'Du · Frage an Claude', ich: 'Du' };
const HINWEIS_CHECK = 'Wartet auf Claude – im Chat „/check“ schreiben';

/** Eintrag (Stelle oder Abschnitts-Kommentar), der bei `from` beginnt – frisch aus dem aktuellen Stand. */
function itemBei(state, from) {
  const g = state.field(geparst);
  return g.stellen.find((x) => x.from === from) || g.bloecke.find((x) => x.from === from) || null;
}

/** Beiträge eines Fadens (ab `ab`) und ggf. „wartet auf Claude“. */
function fadenDOM(it, ab = 0) {
  const wrap = el('div', 'v-faden');
  (it.faden || []).slice(ab).forEach((b) => {
    const d = el('div', `v-beitrag v-wer-${b.wer}`);
    d.append(el('span', 'v-wer', WER[b.wer]), el('span', 'v-btext', beitragText(b.text)));
    wrap.append(d);
  });
  if (it.wartet) wrap.append(el('div', 'v-wartet', HINWEIS_CHECK));
  return wrap;
}

/** Knopf „Antworten“ (Faden) bzw. „Frage an Claude“ (Vorschlag ohne Kommentar) mit Eingabefeld.
 *  Die Antwort kommt als {>>…<<} direkt hinter den Faden, eine Frage als {>>?? …<<}. */
function antwortDOM(view, from, hatFaden) {
  const box = el('div', 'v-antwort');
  const knopf = el('button', 'v-antw-knopf', hatFaden ? '↩ Antworten' : '❓ Frage an Claude');
  knopf.title = hatFaden ? 'Auf diesen Kommentar antworten – Claude reagiert bei „/check“' : 'Claude zu diesem Vorschlag fragen';
  const oeffnen = () => {
    box.replaceChildren();
    const ta = el('textarea', 'v-neu v-antw-feld');
    ta.rows = 1; ta.spellcheck = true; ta.lang = 'de';
    ta.placeholder = hatFaden ? 'Deine Antwort … (Enter speichert, Esc bricht ab)' : 'Deine Frage … (Enter speichert)';
    const senden = () => {
      const t = kommentarSauber(ta.value);
      const it = itemBei(view.state, from);
      if (!t || !it) return;
      const insert = hatFaden ? `{>>${t}<<}` : `{>>?? ${t}<<}`;
      view.dispatch({ changes: { from: it.to, insert }, userEvent: 'input.antwort' });
      view.dom.dispatchEvent(new CustomEvent('vorschlaege-hinweis', { bubbles: true, detail: 'Gespeichert – Claude antwortet, wenn du im Chat „/check“ schreibst.' }));
      view.focus();
    };
    ta.addEventListener('input', () => autoHoehe(ta));
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); senden(); }
      else if (e.key === 'Escape') { e.preventDefault(); box.replaceChildren(knopf); view.focus(); }
    });
    ta.addEventListener('mousedown', (e) => e.stopPropagation());
    box.append(ta);
    requestAnimationFrame(() => { autoHoehe(ta); ta.focus(); });
  };
  knopf.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); oeffnen(); });
  box.append(knopf);
  return box;
}

/** Frage an Claude stellen: kleines Feld an der Auswahl. Mit Auswahl → {==Stelle==}{>>?? Frage<<},
 *  ohne → eigene Zeile hinter dem Absatz. Beantwortet wird sie im Chat mit „/check“. */
export function frageStellen(view) {
  const { from, to } = view.state.selection.main;
  const auswahl = view.state.doc.sliceString(from, to);
  const layer = view.dom.querySelector('.v-layer');
  if (!layer) return false;
  layer.querySelector('.v-frage-box')?.remove();
  const box = view.dom.getBoundingClientRect();
  const c = view.coordsAtPos(to) || view.coordsAtPos(from);
  const d = el('div', 'v-karte v-popover v-frage-box');
  const kopf = el('div', 'v-kopf');
  kopf.append(el('span', 'v-art', 'Frage an Claude'));
  d.append(kopf);
  if (auswahl.trim()) d.append(el('div', 'v-zitat', `„${auswahl.length > 140 ? auswahl.slice(0, 140) + ' …' : auswahl}“`));
  const ta = el('textarea', 'v-neu v-antw-feld');
  ta.rows = 2; ta.spellcheck = true; ta.lang = 'de';
  ta.placeholder = 'Deine Frage – Claude antwortet hier, wenn du im Chat „/check“ schreibst';
  const kn = el('div', 'v-knoepfe');
  const ok = el('button', 'v-ja', 'Fragen'); ok.title = 'Enter';
  const ab = el('button', '', 'Abbrechen'); ab.title = 'Esc';
  kn.append(ok, ab);
  d.append(ta, kn);
  const zu = () => { d.remove(); document.removeEventListener('mousedown', aussen, true); view.focus(); };
  const aussen = (e) => { if (!d.contains(e.target)) zu(); };
  const senden = () => {
    const frage = ta.value.trim();
    if (!frage) return;
    const text = view.state.doc.toString();
    // Text hat sich inzwischen geändert (z. B. von Claude)? Dann ohne Markierung hinter den Absatz am Cursor.
    const gleich = text.slice(from, to) === auswahl;
    const pos = gleich ? from : view.state.selection.main.head;
    const ch = frageEinfuegen(text, pos, gleich ? to : pos, frage);
    view.dispatch({ changes: ch, userEvent: 'input.frage' });
    view.dom.dispatchEvent(new CustomEvent('vorschlaege-hinweis', { bubbles: true, detail: 'Frage gespeichert – im Chat „/check“ schreiben, dann antwortet Claude hier.' }));
    zu();
  };
  ok.addEventListener('click', senden);
  ab.addEventListener('click', zu);
  ta.addEventListener('input', () => autoHoehe(ta));
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); senden(); }
    else if (e.key === 'Escape') { e.preventDefault(); zu(); }
  });
  const w = Math.min(340, box.width - 16);
  d.style.width = w + 'px';
  d.style.left = Math.max(0, Math.min((c ? c.left : box.left) - box.left - 20, box.width - w)) + 'px';
  d.style.top = ((c ? c.bottom : box.top) - box.top + 8) + 'px';
  layer.append(d);
  setTimeout(() => document.addEventListener('mousedown', aussen, true));
  requestAnimationFrame(() => { autoHoehe(ta); ta.focus(); });
  return true;
}

/** Zeilen [von, bis], für die ein Abschnitts-Kommentar gilt: bis zur nächsten Überschrift gleicher oder höherer
 *  Ebene bzw. bis zum nächsten Kommentar derselben Art (Faden endet auch an einer Lücke). */
function bereich(doc, it, bloecke) {
  const start = doc.lineAt(it.from).number;
  let ebene = 7;
  for (let n = start - 1; n >= 1; n--) {
    const h = /^(#{1,6})\s/.exec(doc.line(n).text);
    if (h) { ebene = h[1].length; break; }
  }
  const gruppe = (b) => (b.art === 'luecke' ? 'faden' : b.art);
  const ende = new Set(bloecke.filter((b) => b !== it && gruppe(b.block) === gruppe(it.block)).map((b) => doc.lineAt(b.from).number));
  let bis = start;
  for (let n = start + 1; n <= doc.lines; n++) {
    const h = /^(#{1,6})\s/.exec(doc.line(n).text);
    if ((h && h[1].length <= ebene) || ende.has(n)) break;
    bis = n;
  }
  while (bis > start && !doc.line(bis).text.trim()) bis--;
  let von = start + 1;
  while (von <= bis && !doc.line(von).text.trim()) von++;
  return von <= bis ? [von, bis] : null;
}

function hellBereich(view, from, an) {
  for (const e of view.contentDOM.querySelectorAll(`.cm-a-b-${from}, .cm-a-band[data-afrom="${from}"]`)) e.classList.toggle('cm-a-hell', an);
}

/** Zeile eines Abschnitts-Kommentars löschen (und eine dadurch doppelte Leerzeile). */
function entferneZeile(view, from) {
  const doc = view.state.doc;
  const l = doc.lineAt(from);
  let a = l.from, b = l.to;
  if (l.number < doc.lines) {
    b = l.to + 1;
    const vor = l.number > 1 && !doc.line(l.number - 1).text.trim();
    const nach = doc.line(l.number + 1);
    if (vor && !nach.text.trim()) b = nach.number < doc.lines ? nach.to + 1 : nach.to;
  } else if (l.number > 1) a = l.from - 1;
  view.dispatch({ changes: { from: a, to: b }, userEvent: 'delete.kommentar' });
  view.dom.dispatchEvent(new CustomEvent('vorschlaege-hinweis', { bubbles: true, detail: 'Kommentar entfernt – ⌘Z holt ihn zurück.' }));
}

class BandWidget extends WidgetType {
  constructor(it) { super(); this.from = it.from; this.b = it.block; this.it = it; this.roh = (it.faden || []).map((x) => x.text).join('\u0000') + it.wartet; }
  eq(o) { return o.from === this.from && o.roh === this.roh; }
  toDOM(view) {
    const { art, nr, text } = this.b;
    const d = document.createElement('div');
    d.className = `cm-a-band cm-a-${art}`;
    d.dataset.afrom = String(this.from);
    const [icon, name] = BLOCK[art];
    const i = document.createElement('span'); i.className = 'cm-a-icon'; i.textContent = icon;
    const body = document.createElement('div'); body.className = 'cm-a-body';
    const kopf = document.createElement('span'); kopf.className = 'cm-a-art';
    kopf.textContent = art === 'faden' ? `${name} ${nr}` : name;
    const t = document.createElement('span');
    // Faden: Kernaussage (vor dem Gedankenstrich) fett
    const teile = art === 'faden' ? text.split(/(\s+[–—-]\s+)/) : [text];
    if (teile.length > 1) { const b = document.createElement('b'); b.textContent = teile[0]; t.append(b, teile.slice(1).join('')); }
    else t.textContent = text;
    body.append(kopf, t);
    if ((this.it.faden || []).length > 1 || this.it.wartet) body.append(fadenDOM(this.it, 1));
    body.append(antwortDOM(view, this.from, true));
    body.title = 'Klicken zum Bearbeiten';
    body.addEventListener('mousedown', (e) => {
      if (e.target.closest('.v-antwort')) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.from + 3 } });
      view.focus();
    });
    const x = document.createElement('button'); x.className = 'cm-a-x'; x.textContent = '×'; x.title = 'Wegklicken';
    x.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); entferneZeile(view, this.from); });
    d.append(i, body, x);
    d.addEventListener('mouseenter', () => hellBereich(view, this.from, true));
    d.addEventListener('mouseleave', () => hellBereich(view, this.from, false));
    return d;
  }
  ignoreEvent() { return true; }
}

/** Oben im Dokument: der rote Faden als Strecke 1 → 2 → ? → 3. */
class StreckeWidget extends WidgetType {
  constructor(items) { super(); this.items = items.map((it) => ({ from: it.from, ...it.block })); this.key = JSON.stringify(this.items); }
  eq(o) { return o.key === this.key; }
  toDOM(view) {
    const d = document.createElement('div');
    d.className = 'cm-a-strecke';
    const pfeil = () => d.append(Object.assign(document.createElement('span'), { className: 'cm-a-pf', textContent: '→' }));
    this.items.forEach((it, n) => {
      if (n) pfeil();
      if (it.art === 'luecke') {
        const q = document.createElement('span'); q.className = 'cm-a-frage'; q.textContent = '?';
        q.title = `Hier fehlte mir die Brücke: ${it.text}`;
        q.addEventListener('mousedown', (e) => { e.preventDefault(); springe(view, it.from); });
        d.append(q);
      } else {
        const b = document.createElement('button');
        const z = document.createElement('b'); z.textContent = String(it.nr);
        b.append(z, it.kurz);
        b.title = it.text;
        b.addEventListener('mousedown', (e) => { e.preventDefault(); springe(view, it.from); });
        b.addEventListener('mouseenter', () => hellBereich(view, it.from, true));
        b.addEventListener('mouseleave', () => hellBereich(view, it.from, false));
        d.append(b);
      }
    });
    return d;
  }
  ignoreEvent() { return true; }
}

function springe(view, from) {
  view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) });
  requestAnimationFrame(() => {
    hellBereich(view, from, true);
    setTimeout(() => hellBereich(view, from, false), 1200);
  });
}

/* ---------- Anzeige im Text ---------- */

class PunktWidget extends WidgetType {
  constructor(art, from, aktiv, titel) { super(); this.art = art; this.from = from; this.aktiv = aktiv; this.titel = titel; }
  eq(o) { return o.art === this.art && o.from === this.from && o.aktiv === this.aktiv && o.titel === this.titel; }
  toDOM() {
    const s = document.createElement('span');
    s.className = `cm-v-punkt cm-v-punkt-${this.art}${this.aktiv ? ' cm-v-offen' : ''}`;
    s.dataset.vfrom = String(this.from);
    if (this.art === 'kom') s.textContent = '💬';
    if (this.art === 'frage') { s.textContent = '❓'; s.classList.add('cm-v-punkt-kom'); }
    if (this.titel) s.title = this.titel;
    return s;
  }
  ignoreEvent() { return false; }
}

function baue(state) {
  const v = state.field(vState);
  const items = feld(state, kritik);
  const sel = state.selection.ranges;
  // Cursor im Vorschlag (und Editor fokussiert): Quelltext zeigen, damit man ihn direkt bearbeiten kann
  const touches = (a, b) => v.fokus && sel.some((r) => r.from <= b && r.to >= a);
  const akt = v.aktiv != null ? aktivesItem(state) : null;
  const out = [];
  const hidden = [];
  const hide = (a, b) => { if (b > a) { out.push(Decoration.replace({}).range(a, b)); hidden.push([a, b]); } };
  const ersetze = (a, b, widget) => { out.push(Decoration.replace({ widget }).range(a, b)); hidden.push([a, b]); };
  const mark = (a, b, cls, from) => {
    if (b > a) out.push(Decoration.mark({ class: cls, attributes: { 'data-vfrom': String(from) } }).range(a, b));
  };
  const vorschau = v.ansicht === 'vorschlag';

  // Abschnitts-Kommentare als Band; Klammer links an den Zeilen, für die sie gelten
  const bloecke = state.field(geparst).bloecke;
  const doc = state.doc;
  for (const it of bloecke) {
    const l = doc.lineAt(it.from);
    if (touches(l.from, l.to)) {
      for (const p of it.parts) mark(p.from, p.to, 'cm-crit-src cm-crit-src-comment', it.from);
      continue;
    }
    out.push(Decoration.replace({ widget: new BandWidget(it), block: true }).range(l.from, l.to));
    hidden.push([l.from, l.to]);
    const ber = it.block.bereich && bereich(doc, it, bloecke);
    if (ber) for (let n = ber[0]; n <= ber[1]; n++) {
      out.push(Decoration.line({ class: `cm-a-bereich cm-a-bereich-${it.block.art} cm-a-b-${it.from}` }).range(doc.line(n).from));
    }
  }
  const faden = bloecke.filter((it) => it.block.art === 'faden' || it.block.art === 'luecke');
  if (faden.some((it) => it.block.art === 'faden')) {
    out.push(Decoration.widget({ widget: new StreckeWidget(faden), block: true, side: -1 }).range(0));
  }

  for (const it of items) {
    if (touches(it.from, it.to)) {
      for (const p of it.parts) mark(p.from, p.to, `cm-crit-src cm-crit-src-${p.kind}`, it.from);
      continue;
    }
    const istAkt = !!akt && akt.from === it.from;
    const offen = istAkt ? ' cm-v-offen' : '';
    if (it.type === 'comment') {
      ersetze(it.from, it.to, new PunktWidget(it.faden?.[0]?.wer === 'frage' ? 'frage' : 'kom', it.from, istAkt, it.comment));
      continue;
    }
    const P = { old: part(it, 'old'), neu: part(it, 'new'), marked: part(it, 'marked') };

    if (v.modus === 'pruefen' && istAkt) {
      // aktueller Vorschlag: alt durchgestrichen + neu, Klammern und Kommentar ausgeblendet
      for (const p of it.parts) {
        if (p.kind === 'old') mark(p.from, p.to, 'cm-crit-old', it.from);
        else if (p.kind === 'new') mark(p.from, p.to, 'cm-crit-new', it.from);
        else if (p.kind === 'marked') mark(p.from, p.to, 'cm-crit-marked', it.from);
        else hide(p.from, p.to);
      }
      continue;
    }
    if (it.type === 'mark') {
      hide(it.from, P.marked.from);
      mark(P.marked.from, P.marked.to, 'cm-v-anker cm-v-kom' + (it.wartet ? ' cm-v-wartet' : '') + offen, it.from);
      hide(P.marked.to, it.to);
    } else if (it.type === 'sub') {
      const zeig = vorschau ? P.neu : P.old;
      hide(it.from, zeig.from);
      if (zeig.to > zeig.from) mark(zeig.from, zeig.to, `cm-v-anker${vorschau ? ' cm-v-vorschau' : ''}${offen}`, it.from);
      else out.push(Decoration.widget({ widget: new PunktWidget('add', it.from, istAkt), side: 1 }).range(zeig.from));
      hide(zeig.to, it.to);
    } else if (it.type === 'add') {
      if (vorschau) { hide(it.from, P.neu.from); mark(P.neu.from, P.neu.to, 'cm-v-anker cm-v-vorschau' + offen, it.from); hide(P.neu.to, it.to); }
      else ersetze(it.from, it.to, new PunktWidget('add', it.from, istAkt, it.comment));
    } else if (it.type === 'del') {
      if (!vorschau) { hide(it.from, P.old.from); mark(P.old.from, P.old.to, 'cm-v-anker cm-v-del' + offen, it.from); hide(P.old.to, it.to); }
      else ersetze(it.from, it.to, new PunktWidget('del', it.from, istAkt, it.comment));
    }
  }

  // Prüfmodus: alles außer dem Absatz des aktuellen Vorschlags dämpfen
  if (v.modus === 'pruefen' && akt) {
    const doc = state.doc;
    let a = doc.lineAt(akt.from).number;
    let b = doc.lineAt(akt.to).number;
    while (a > 1 && doc.line(a - 1).text.trim()) a--;
    while (b < doc.lines && doc.line(b + 1).text.trim()) b++;
    for (let n = 1; n <= doc.lines; n++) {
      if (n < a || n > b) out.push(Decoration.line({ class: 'cm-v-dim' }).range(doc.line(n).from));
    }
  }
  return { deco: Decoration.set(out, true), hidden };
}

const dekoration = StateField.define({
  create: (s) => baue(s),
  update(d, tr) {
    const relevant = tr.docChanged || tr.selection ||
      tr.effects.some((e) => e.is(setModus) || e.is(setAnsicht) || e.is(setAktiv) || e.is(setFokus));
    return relevant ? baue(tr.state) : d;
  },
  provide: (f) => EditorView.decorations.from(f, (d) => d.deco),
});

/** Von den Vorschlägen ausgeblendete Bereiche – dort setzt die Live-Vorschau keine eigenen Widgets. */
export const verborgen = (state) => state.field(dekoration).hidden;

/* ---------- Aktionen ---------- */

function entscheide(view, from, accept) {
  const text = view.state.doc.toString();
  const it = feld(view.state, kritik).find((x) => x.from === from);
  if (!it) return;
  const ch = resolveChange(text, it, accept);
  const v = view.state.field(vState);
  view.dispatch({
    changes: ch,
    effects: v.modus === 'pruefen' ? [] : [setAktiv.of(null)],
    userEvent: accept ? 'input.accept' : 'delete.reject',
  });
  if (v.modus === 'pruefen') {
    if (!feld(view.state, kritik).length) beendePruefen(view, true);
    else if (!aktivesItem(view.state)) view.dispatch({ effects: setAktiv.of(0) });   // am Ende: von vorn
  }
}

/** Vorgeschlagenen Text eines Vorschlags ersetzen (Eingabe in Karte oder Leiste). */
function setzeNeu(view, from, wert) {
  const it = feld(view.state, kritik).find((x) => x.from === from);
  const p = it && part(it, 'new');
  if (!p) return;
  // Zeichen, die das Markup beenden würden, nicht zulassen
  const sauber = wert.replace(/~~\}|\+\+\}|~>/g, '');
  view.dispatch({ changes: { from: p.from, to: p.to, insert: sauber }, userEvent: 'input.vorschlag' });
}

export function startePruefen(view) {
  const items = feld(view.state, kritik);
  if (!items.length) return false;
  const pos = view.state.selection.main.head;
  const start = items.find((it) => it.to > pos) || items[0];
  view.dispatch({ effects: [setModus.of('pruefen'), setAktiv.of(start.from)], scrollIntoView: false });
  scrolleZu(view, start.from);
  return true;
}

export function beendePruefen(view, fertig = false) {
  view.dispatch({ effects: [setModus.of('lesen'), setAktiv.of(null)] });
  view.dom.dispatchEvent(new CustomEvent('vorschlaege-modus', { bubbles: true, detail: { modus: 'lesen', fertig } }));
  return true;
}

export function blaettern(view, richtung) {
  const items = feld(view.state, kritik);
  const akt = aktivesItem(view.state);
  if (!items.length) return false;
  let i = akt ? items.findIndex((x) => x.from === akt.from) : -1;
  i = (i + richtung + items.length) % items.length;
  view.dispatch({ effects: setAktiv.of(items[i].from) });
  scrolleZu(view, items[i].from);
  return true;
}

function scrolleZu(view, pos) {
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
}

/* ---------- Karten, Popover, Prüf-Leiste ---------- */

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** Textfeld, das mit seinem Inhalt wächst. */
function autoHoehe(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }

function karteInhalt(view, it, opts) {
  const k = opts.el || el('div', 'v-karte');
  // gleicher Vorschlag wie zuvor und Eingabefeld hat den Fokus → nicht neu aufbauen
  const fokus = k.dataset.from === String(it.from) && k.dataset.typ === it.type &&
    k.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA';
  k.dataset.from = String(it.from);
  k.dataset.typ = it.type;
  if (fokus) {
    // gerade am Tippen: nur Kopf/Kommentar auffrischen, Eingabefeld nicht anfassen
    k.querySelector('.v-kopf .v-zeile').textContent = `Zeile ${it.line}`;
    return k;
  }
  k.replaceChildren();
  const kopf = el('div', 'v-kopf');
  const art = it.faden?.[0]?.wer === 'frage' && (it.type === 'mark' || it.type === 'comment') ? 'Frage an Claude'
    : it.type === 'mark' ? 'Kommentar' : ARTEN[it.type];
  kopf.append(el('span', 'v-art', art), el('span', 'v-zeile', `Zeile ${it.line}`));
  if (opts.schliessen) {
    const x = el('button', 'v-x', '×'); x.title = 'Schließen (Esc)';
    x.onclick = () => view.dispatch({ effects: setAktiv.of(null) });
    kopf.append(x);
  }
  k.append(kopf);

  if (it.type === 'sub' || it.type === 'del' || it.type === 'mark') {
    const alt = el('div', it.type === 'mark' ? 'v-zitat' : 'v-alt', it.type === 'mark' ? `„${it.oldText}“` : it.oldText);
    k.append(alt);
  }
  if (it.type === 'sub' || it.type === 'add') {
    const ta = el('textarea', 'v-neu');
    ta.value = it.newText;
    ta.rows = 1;
    ta.spellcheck = true;
    ta.lang = 'de';
    ta.title = 'Vorschlag anpassen – Annehmen übernimmt deine Fassung';
    ta.addEventListener('input', () => { autoHoehe(ta); setzeNeu(view, Number(k.dataset.from), ta.value); });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); entscheide(view, Number(k.dataset.from), true); }
      else if (e.key === 'Escape') { e.preventDefault(); opts.esc?.(); }
    });
    k.append(ta);
    requestAnimationFrame(() => autoHoehe(ta));
  }
  if (it.faden) k.append(fadenDOM(it));

  const kn = el('div', 'v-knoepfe');
  if (it.type === 'add' || it.type === 'del' || it.type === 'sub') {
    const ja = el('button', 'v-ja', '✓ Annehmen'); ja.title = 'Annehmen (Enter im Feld, Alt+Enter im Text)';
    ja.onclick = () => entscheide(view, Number(k.dataset.from), true);
    const nein = el('button', 'v-nein', '✗ Ablehnen'); nein.title = 'Ablehnen (Alt+⌫ im Text)';
    nein.onclick = () => entscheide(view, Number(k.dataset.from), false);
    kn.append(ja, nein);
  } else {
    const ok = el('button', 'v-ja', 'Erledigt'); ok.title = 'Kommentar entfernen, Text bleibt';
    ok.onclick = () => entscheide(view, Number(k.dataset.from), false);
    kn.append(ok);
  }
  k.append(kn);
  k.append(antwortDOM(view, it.from, !!it.faden));
  return k;
}

class Karten {
  constructor(view) {
    this.view = view;
    this.layer = el('div', 'v-layer');
    view.dom.appendChild(this.layer);
    this.karten = new Map();      // from → Element (Randspalte)
    this.pop = null;
    this.bar = null;
    this.schedule();
    this.onResize = () => this.schedule();
    window.addEventListener('resize', this.onResize);
    // Mauszeiger über Stelle ↔ Karte verbinden
    view.contentDOM.addEventListener('mouseover', (e) => this.hover(e.target.closest?.('[data-vfrom]')?.dataset.vfrom));
    view.contentDOM.addEventListener('mouseleave', () => this.hover(null));
  }

  update(u) {
    if (u.docChanged || u.geometryChanged || u.viewportChanged || u.selectionSet ||
      u.transactions.some((t) => t.effects.some((e) => e.is(setModus) || e.is(setAnsicht) || e.is(setAktiv)))) this.schedule();
  }

  // Nach der DOM-Aktualisierung von CodeMirror (die synchron im dispatch passiert) messen und setzen –
  // als Microtask, damit mehrere Updates hintereinander nur einmal rechnen.
  schedule() {
    if (this.geplant) return;
    this.geplant = true;
    queueMicrotask(() => {
      this.geplant = false;
      if (!this.view.dom.isConnected) return;
      this.schreiben(this.lesen());
    });
  }

  lesen() {
    const view = this.view;
    const box = view.dom.getBoundingClientRect();
    const scroller = view.dom.closest('.scroller') || document.documentElement;
    const sb = scroller.getBoundingClientRect();
    const platz = sb.right - box.right - 16;
    const anker = (from) => {
      const e = view.contentDOM.querySelector(`[data-vfrom="${from}"]`);
      if (e) { const r = e.getClientRects(); return { top: r[0].top, bottom: r[r.length - 1].bottom, left: r[r.length - 1].left }; }
      const c = view.coordsAtPos(from);
      return c ? { top: c.top, bottom: c.bottom, left: c.left } : null;
    };
    const items = feld(view.state, kritik);
    const pos = new Map();
    for (const it of items) { const a = anker(it.from); if (a) pos.set(it.from, a); }
    return { box, sb, platz, pos };
  }

  schreiben({ box, sb, platz, pos }) {
    const view = this.view;
    const v = view.state.field(vState);
    const items = feld(view.state, kritik);
    const akt = aktivesItem(view.state);
    const rand = v.modus === 'lesen' && platz >= RAND_MIN && items.length > 0;
    this.layer.classList.toggle('v-rand', rand);

    // --- Randspalte
    const behalten = new Set();
    if (rand) {
      const breite = Math.min(320, platz - 24);
      let unten = 0;
      for (const it of items) {
        const a = pos.get(it.from);
        if (!a) continue;
        let k = this.karten.get(it.from);
        if (!k) { k = el('div', 'v-karte v-randkarte'); this.layer.append(k); this.karten.set(it.from, k); }
        karteInhalt(view, it, { el: k, esc: () => view.dispatch({ effects: setAktiv.of(null) }) });
        k.classList.toggle('v-aktiv', !!akt && akt.from === it.from);
        k.onmouseenter = () => this.hover(String(it.from));
        k.onmouseleave = () => this.hover(null);
        k.style.width = breite + 'px';
        k.style.left = (box.width + 28) + 'px';
        const soll = a.top - box.top - 6;
        const top = Math.max(soll, unten);
        k.style.top = top + 'px';
        unten = top + k.offsetHeight + 8;
        behalten.add(it.from);
      }
    }
    for (const [from, k] of this.karten) if (!behalten.has(from)) { k.remove(); this.karten.delete(from); }

    // --- Popover (schmales Fenster)
    if (!rand && v.modus === 'lesen' && akt && pos.get(akt.from)) {
      if (!this.pop) { this.pop = el('div', 'v-karte v-popover'); this.layer.append(this.pop); }
      karteInhalt(view, akt, { el: this.pop, schliessen: true, esc: () => { view.dispatch({ effects: setAktiv.of(null) }); view.focus(); } });
      const a = pos.get(akt.from);
      const w = Math.min(340, box.width - 16);
      this.pop.style.width = w + 'px';
      this.pop.style.left = Math.max(0, Math.min(a.left - box.left - 20, box.width - w)) + 'px';
      this.pop.style.top = (a.bottom - box.top + 8) + 'px';
    } else if (this.pop) { this.pop.remove(); this.pop = null; }

    // --- Prüf-Leiste
    if (v.modus === 'pruefen' && akt) {
      if (!this.bar) { this.bar = el('div', 'v-bar'); this.layer.append(this.bar); }
      this.leiste(akt, items);
      this.bar.style.left = Math.max(box.left, sb.left + 8) + 'px';
      this.bar.style.width = Math.min(box.width, sb.width - 16) + 'px';
    } else if (this.bar) { this.bar.remove(); this.bar = null; }
  }

  leiste(akt, items) {
    const view = this.view;
    const bar = this.bar;
    const i = items.findIndex((x) => x.from === akt.from);
    const neu = bar.dataset.from !== String(akt.from);
    bar.dataset.from = String(akt.from);
    if (!bar.firstChild) {
      const nav = el('div', 'v-bar-nav');
      const zur = el('button', '', '←'); zur.title = 'Vorheriger (⇧Tab)'; zur.onclick = () => blaettern(view, -1);
      const pos = el('span', 'v-bar-pos');
      const vor = el('button', '', '→'); vor.title = 'Nächster (Tab)'; vor.onclick = () => blaettern(view, 1);
      const ende = el('button', 'v-bar-ende', 'Fertig'); ende.title = 'Prüfen beenden (Esc)'; ende.onclick = () => beendePruefen(view);
      nav.append(zur, pos, vor, ende);
      const karte = el('div', 'v-karte v-barkarte');
      bar.append(karte, nav);
      bar.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') { e.preventDefault(); blaettern(view, e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); beendePruefen(view); view.focus(); }
        else if (e.key === 'Backspace' && e.altKey) { e.preventDefault(); entscheide(view, Number(bar.dataset.from), false); }
      });
    }
    bar.querySelector('.v-bar-pos').textContent = `${i + 1} / ${items.length}`;
    const karte = bar.querySelector('.v-barkarte');
    karteInhalt(view, akt, { el: karte, esc: () => { beendePruefen(view); view.focus(); } });
    if (neu) {
      // neues Ziel: Fokus ins Eingabefeld (bzw. auf „Annehmen“/„Erledigt“), damit Tastatur sofort geht
      requestAnimationFrame(() => (karte.querySelector('textarea') || karte.querySelector('.v-ja'))?.focus({ preventScroll: true }));
    }
  }

  hover(from) {
    for (const [f, k] of this.karten) k.classList.toggle('v-hover', String(f) === from);
    for (const e of this.view.contentDOM.querySelectorAll('.cm-v-hover')) e.classList.remove('cm-v-hover');
    if (from != null) for (const e of this.view.contentDOM.querySelectorAll(`[data-vfrom="${from}"]`)) e.classList.add('cm-v-hover');
  }

  destroy() {
    window.removeEventListener('resize', this.onResize);
    this.layer.remove();
  }
}

/* ---------- Erweiterung ---------- */

export function vorschlaege() {
  return [
    geparst,
    vState,
    dekoration,
    EditorView.focusChangeEffect.of((_s, fokus) => setFokus.of(fokus)),
    ViewPlugin.fromClass(Karten),
    EditorView.domEventHandlers({
      mousedown(e, view) {
        const t = e.target.closest?.('[data-vfrom]');
        if (!t || e.button !== 0 || e.altKey) return false;   // Alt+Klick: Cursor setzen, Quelltext zeigen
        e.preventDefault();
        const from = Number(t.dataset.vfrom);
        const v = view.state.field(vState);
        const akt = aktivesItem(view.state);
        const ziel = v.modus === 'pruefen' || !akt || akt.from !== from ? from : null;
        view.dispatch({ effects: setAktiv.of(ziel) });
        return true;
      },
      keydown(e, view) {
        const v = view.state.field(vState);
        if (e.key !== 'Escape') return false;
        if (v.modus === 'pruefen') { beendePruefen(view); return true; }
        if (v.aktiv != null) { view.dispatch({ effects: setAktiv.of(null) }); return true; }
        return false;
      },
    }),
  ];
}

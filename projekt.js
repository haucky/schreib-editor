// Projektlogik ohne Oberfläche: Wellen, projekt.yaml, Gliederung, Wörter, Zitat-Codes, .bib.
import { rejectAll, commentRanges } from './critic.js';

/** Die Wellen des Schreibprozesses und welche Rolle Claude darin hat (siehe CLAUDE.md im Schreib-Ordner). */
export const WELLEN = {
  1: { name: 'Ideen', claude: 'Rückfragen stellen, Spannungen und Lücken benennen – keine eigenen Ideen, keine Gliederung.' },
  2: { name: 'Fragen', claude: 'Reihenfolge oder Formulierung der Fragen vorschlagen, mit Begründung – keine Antworten.' },
  3: { name: 'Antworten & Belege', claude: 'Stellen in Quellen finden und lila markieren – du wählst aus und formulierst.' },
  4: { name: 'Überarbeiten', claude: 'Gegenlesen; auf Wunsch Wort- und Satzvorschläge zum Annehmen/Ablehnen.' },
};

/**
 * Belege aus Zotero-Markierungen (Schlüssel aus 8 Zeichen, siehe tools/zitate.py im Schreib-Ordner):
 *   ((KEY))  indirekt → (vgl. Autor Jahr, S.)     ((KEY; KEY2))  mehrere Stellen
 *   ((@KEY)) Autor im Satz → Autor (Jahr, S.)      „((KEY))“      wörtliches Zitat
 */
export const CODE_RE = /([„"“«])?\(\((@)?([A-Z0-9]{8}(?:\s*;\s*[A-Z0-9]{8})*)\)\)([“"”»])?/g;
export const STANDARD_PRAEFIX = 'vgl.';
const WELLE_RE = /^<!--\s*welle:\s*(\d)\s*-->[ \t]*\n?/;

/** Flaches projekt.yaml (eine Zeile `schluessel: "wert"`), wie tools/projekte.py. */
export function parseYamlFlat(text) {
  const out = {};
  for (const line of (text || '').split('\n')) {
    if (!line.trim() || /^\s*#/.test(line) || /^[ \t-]/.test(line)) continue;
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) v = v.slice(1, -1).replace(/\\"/g, '"');
    else v = v.split(/\s+#/)[0].trim();
    out[m[1]] = v;
  }
  return out;
}

/** „Aktuelle Welle: 2 …“ aus der Projekt-CLAUDE.md (null, wenn nicht eingetragen). */
export function projektWelle(claudeMd) {
  const m = /^\s*(?:[-*]\s*)?\**Aktuelle Welle\**\s*:\s*\**\s*(\d)/mi.exec(claudeMd || '');
  return m && WELLEN[m[1]] ? Number(m[1]) : null;
}

/** Welle einer Datei aus `<!-- welle: N -->` in der ersten Zeile (null = Projekt-Standard). */
export function dateiWelle(text) {
  const m = WELLE_RE.exec(text || '');
  return m && WELLEN[m[1]] ? Number(m[1]) : null;
}

/** Änderung { from, to, insert }, die die Welle der Datei setzt (n = null: Zeile entfernen). */
export function welleChange(text, n) {
  const m = WELLE_RE.exec(text);
  const insert = n ? `<!-- welle: ${n} -->\n` : '';
  return { from: 0, to: m ? m[0].length : 0, insert };
}

/** Zielumfang in Wörtern aus der Projekt-CLAUDE.md („Umfang: ca. 5 Seiten“ → 1500, „4000 Wörter“). */
export function umfangWoerter(claudeMd) {
  const zeile = /Umfang[^\n]*/i.exec(claudeMd || '');
  if (!zeile) return null;
  let m = /(\d[\d.]*)\s*(?:Wörter|Worte)/i.exec(zeile[0]);
  if (m) return Number(m[1].replace(/\./g, ''));
  m = /(\d+)(?:\s*[–-]\s*(\d+))?\s*Seiten/i.exec(zeile[0]);
  if (m) return Number(m[2] || m[1]) * 300;
  return null;
}

/** Wörter, wie sie im PDF stehen: ohne HTML-Kommentare, offene Vorschläge abgelehnt, Codes als 1 Zitat. */
export function woerter(text) {
  let t = rejectAll(text || '').replace(/<!--[\s\S]*?-->/g, ' ');
  t = t.replace(CODE_RE, ' Beleg ').replace(/\[[^\]]*@[^\]]*\]/g, ' ').replace(/\{#[^}]*\}/g, ' ');
  return (t.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length;
}

/**
 * Belege im Text (außerhalb von HTML-Kommentaren):
 * [{ from, to, codes, form: 'indirekt'|'autor'|'direkt' }] – from/to umfassen beim wörtlichen Zitat die
 * Anführungszeichen, sonst nur die Klammern (ein einzelnes Anführungszeichen bleibt normaler Text).
 */
export function belegeIn(text) {
  const skip = commentRanges(text);
  const out = [];
  for (const m of text.matchAll(CODE_RE)) {
    if (skip.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const codes = m[3].split(/\s*;\s*/);
    const direkt = !!(m[1] && m[4] && !m[2] && codes.length === 1);
    const from = direkt || !m[1] ? m.index : m.index + 1;
    const to = direkt || !m[4] ? m.index + m[0].length : m.index + m[0].length - 1;
    out.push({ from, to, codes, form: direkt ? 'direkt' : m[2] ? 'autor' : 'indirekt' });
  }
  return out;
}

/** Alle Codes einzeln: [{ code, form, from, to }]. */
export function codesIn(text) {
  return belegeIn(text).flatMap((b) => b.codes.map((code) => ({ code, form: b.form, from: b.from, to: b.to })));
}

const autorVon = (z) => z.autor || (z.kurz || '').replace(/\s+\S+$/, '').replace(' et al.', ' u. a.') || '@' + z.citekey;
const jahrVon = (z) => z.jahr || (/(\d{4}|o\. J\.)$/.exec(z.kurz || '') || [])[1] || '';

/** [[z, seiten], …] je Quelle in Reihenfolge des Auftretens; Seiten einer Quelle zusammengefasst. */
export function belegGruppen(zs) {
  const map = new Map();
  for (const z of zs) {
    if (!map.has(z.citekey)) map.set(z.citekey, [z, []]);
    const seiten = map.get(z.citekey)[1];
    if (z.seite && !seiten.includes(z.seite)) seiten.push(z.seite);
  }
  return [...map.values()].map(([z, s]) => [z, s.join(', ')]);
}

/** Einstellung eines Projekts: projekt.yaml vor Hochschul-Profil (vorlagen/richtlinien/<r>/profil.yaml). */
export function wert(p, key, standard = '') {
  if (p?.cfg && key in p.cfg) return p.cfg[key];
  if (p?.profil && key in p.profil) return p.profil[key];
  return standard;
}

/** APA: 1 Name · A & B (in Klammern) bzw. A und B (im Satz) · ab 3: A et al. */
function apaNamen(z, imSatz) {
  const n = (z.namen || []).filter(Boolean);
  if (!n.length) return autorVon(z).replace(' u. a.', ' et al.').replace(' und ', imSatz ? ' und ' : ' & ');
  if (n.length === 1) return n[0];
  if (n.length === 2) return `${n[0]} ${imSatz ? 'und' : '&'} ${n[1]}`;
  return `${n[0]} et al.`;
}

/**
 * Anzeige wie im PDF.
 *   autorjahr: „(vgl. Pearce u. a. 2015, S. 1)“, „Pearce u. a. (2015, S. 1)“
 *   apa:       „(Pearce et al., 2015, S. 1)“,    „Pearce et al. (2015, S. 1)“ – mehrere Quellen alphabetisch
 */
export function belegText(form, zs, praefix = STANDARD_PRAEFIX, weise = 'autorjahr') {
  const apa = weise === 'apa';
  let g = belegGruppen(zs);
  if (apa && form === 'indirekt') {
    g = [...g].sort((a, b) => apaNamen(a[0], false).localeCompare(apaNamen(b[0], false), 'de') || jahrVon(a[0]).localeCompare(jahrVon(b[0])));
  }
  const s = (seiten) => (seiten ? `, S. ${seiten}` : '');
  const name = (z, imSatz) => (apa ? apaNamen(z, imSatz) : autorVon(z));
  if (form === 'autor') return g.map(([z, seiten]) => `${name(z, true)} (${jahrVon(z)}${s(seiten)})`).join(' und ');
  const teile = g.map(([z, seiten]) => `${name(z, false)}${apa ? ',' : ''} ${jahrVon(z)}${s(seiten)}`).join('; ');
  return `(${form === 'indirekt' && praefix ? praefix + ' ' : ''}${teile})`;
}

/** Pandoc-/LaTeX-artiger Anker einer Überschrift: {#id} oder automatisch aus dem Text (wie Pandoc). */
export function ankerVon(titelZeile) {
  const m = /\{#([^}\s]+)[^}]*\}\s*$/.exec(titelZeile);
  if (m) return m[1];
  return titelZeile.replace(/^#+\s*/, '').trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\s_.-]/gu, '').replace(/\s+/g, '-').replace(/^[^\p{L}]+/u, '');
}

/** Position der Überschrift mit Anker `id` im Text oder -1. */
export function findeAnker(text, id) {
  let pos = 0;
  for (const line of text.split('\n')) {
    if (/^#{1,6}\s/.test(line) && ankerVon(line) === id) return pos;
    pos += line.length + 1;
  }
  return -1;
}

/** Zitierschlüssel aus einer .bib (wie tools/projekte.py bib_schluessel). */
export function bibKeys(bib) {
  const out = new Set();
  for (const m of (bib || '').matchAll(/^\s*@(?!comment|preamble|string)\w+\s*\{\s*([^,\s]+)\s*,/gmi)) out.add(m[1]);
  return out;
}

/**
 * Gliederung: Überschriften (ATX, nicht in Code oder Kommentaren) mit Abschnittsgrenzen.
 * [{ level, title, line, from, to, frage }] – from = Zeilenanfang der Überschrift, to = Beginn der nächsten
 * Überschrift gleicher oder höherer Ebene (bzw. Textende).
 */
export function outline(text) {
  const skip = commentRanges(text);
  const heads = [];
  let pos = 0;
  let fence = null;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) fence = fence === f[1] ? null : (fence || f[1]);
    const m = !fence && !f && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (m && !skip.some(([a, b]) => pos >= a && pos < b)) {
      const title = m[2].replace(/\s*\{#[^}]*\}\s*$/, '');
      heads.push({ level: m[1].length, title, line: i + 1, from: pos, frage: /^Frage\s*:/i.test(title) || /\?$/.test(title) });
    }
    pos += line.length + 1;
  });
  heads.forEach((h, i) => {
    const next = heads.slice(i + 1).find((n) => n.level <= h.level);
    h.to = next ? next.from : text.length;
  });
  return heads;
}

/** Elternüberschrift (Index) von heads[i] oder -1. */
function parentOf(heads, i) {
  for (let j = i - 1; j >= 0; j--) if (heads[j].level < heads[i].level) return j;
  return -1;
}

/** Darf Abschnitt src vor/hinter Abschnitt dst verschoben werden? (gleiche Ebene, gleiche Elternüberschrift) */
export function canMove(heads, src, dst) {
  return src !== dst && heads[src] && heads[dst] && heads[src].level === heads[dst].level &&
    parentOf(heads, src) === parentOf(heads, dst);
}

/** Verschiebt Abschnitt src vor (after = false) bzw. hinter (after = true) Abschnitt dst. Liefert neuen Text. */
export function moveSection(text, src, dst, after) {
  const heads = outline(text);
  if (!canMove(heads, src, dst)) return text;
  const s = heads[src];
  const d = heads[dst];
  let block = text.slice(s.from, s.to);
  if (!block.endsWith('\n')) block += '\n';
  const rest = text.slice(0, s.from) + text.slice(s.to);
  let at = after ? d.to : d.from;
  if (at > s.from) at -= s.to - s.from;
  // Abschnitt am Textende ohne Leerzeile davor: Leerzeile ergänzen
  let head = rest.slice(0, at);
  if (head && !head.endsWith('\n\n')) head = head.replace(/\n?$/, '\n\n');
  return head + block + rest.slice(at);
}

/** Tage bis zum Datum JJJJ-MM-TT (negativ = vorbei), null bei leerem/ungültigem Datum. */
export function tageBis(datum, heute = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datum || '');
  if (!m) return null;
  const ziel = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const h = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate());
  return Math.round((ziel - h) / 86400000);
}

/* ---------- Links auf Fragen (Kontextmenü) ---------- */

/** Fragetext ohne „Frage:“ – so erscheint er als Linktext. */
export const frageText = (title) => title.replace(/^Frage\s*:\s*/i, '').trim();

/** Hat die Überschriftenzeile schon einen festen Anker {#…}? */
export const festerAnker = (zeile) => (/\{#([^}\s]+)[^}]*\}\s*$/.exec(zeile) || [])[1] || null;

/** Neuer, im Projekt eindeutiger Anker aus dem Fragetext: höchstens fünf Wörter, ohne Füllwörter. */
const FUELL = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'eines', 'einem', 'und', 'oder',
  'man', 'wie', 'was', 'wer', 'wo', 'warum', 'welche', 'welcher', 'welches', 'ist', 'sind', 'wird', 'werden', 'kann',
  'über', 'mit', 'von', 'zu', 'zur', 'zum', 'für', 'als', 'auf', 'im', 'in', 'an', 'am', 'bei', 'sich', 'es', 'ab', 'lief', 'weiß']);
export function neuerAnker(title, vorhanden, frage = true) {
  const woerter = frageText(title).toLowerCase().replace(/[?!.,:;„“"'()]/g, ' ').split(/\s+/).filter(Boolean);
  const kern = woerter.filter((w) => !FUELL.has(w));
  const basis = (kern.length ? kern : woerter).slice(0, 5).join(' ');
  let id = (frage ? 'frage-' : 'abschnitt-') + (basis.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x');
  const set = new Set(vorhanden);
  if (set.has(id)) { let n = 2; while (set.has(`${id}-${n}`)) n++; id = `${id}-${n}`; }
  return id;
}

/** Markdown-Link auf eine Frage; mit Auswahl wird die Auswahl zum Linktext. */
export function linkAuf(title, id, auswahl = '') {
  const text = (auswahl || frageText(title)).replace(/[[\]]/g, '');
  return `[${text}](#${id})`;
}

/** Passt die Suche? Alle Wörter müssen vorkommen (ohne Groß/klein, ä = ae …). */
export function passt(suche, ...texte) {
  const norm = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
  const h = norm(texte.join(' '));
  return norm(suche).split(/\s+/).filter(Boolean).every((w) => h.includes(w));
}

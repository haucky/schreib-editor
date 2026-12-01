// Projektlogik ohne Oberfläche: Wellen, projekt.yaml, Gliederung, Wörter, Zitat-Codes, .bib.
import { rejectAll, commentRanges } from './critic.js';

/** Die Wellen des Schreibprozesses und welche Rolle Claude darin hat (siehe CLAUDE.md im Schreib-Ordner). */
export const WELLEN = {
  1: { name: 'Ideen', claude: 'Rückfragen stellen, Spannungen und Lücken benennen – keine eigenen Ideen, keine Gliederung.' },
  2: { name: 'Fragen', claude: 'Reihenfolge oder Formulierung der Fragen vorschlagen, mit Begründung – keine Antworten.' },
  3: { name: 'Antworten & Belege', claude: 'Stellen in Quellen finden und lila markieren – du wählst aus und formulierst.' },
  4: { name: 'Überarbeiten', claude: 'Gegenlesen; auf Wunsch Wort- und Satzvorschläge zum Annehmen/Ablehnen.' },
};

export const CODE_RE = /\{\{([A-Z0-9]{8})(?:\|(beleg|vgl))?\}\}/g;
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
  t = t.replace(CODE_RE, ' Zitat ').replace(/\[[^\]]*@[^\]]*\]/g, ' ').replace(/\{#[^}]*\}/g, ' ');
  return (t.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length;
}

/** Zitat-Codes im Text (außerhalb von HTML-Kommentaren): [{ code, variante, from, to }]. */
export function codesIn(text) {
  const skip = commentRanges(text);
  const out = [];
  for (const m of text.matchAll(CODE_RE)) {
    if (skip.some(([a, b]) => m.index >= a && m.index < b)) continue;
    out.push({ code: m[1], variante: m[2] || '', from: m.index, to: m.index + m[0].length });
  }
  return out;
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

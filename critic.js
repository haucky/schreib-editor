// CriticMarkup: Änderungsvorschläge als reiner Text (http://criticmarkup.com).
//   {++neu++}  Einfügung    {--alt--}  Löschung    {~~alt~>neu~~}  Ersetzung
//   {>>Kommentar<<}         {==markiert==}{>>Kommentar<<}  Kommentar zu einer Stelle
// Ein Kommentar direkt hinter einem Vorschlag gehört zu ihm (Annehmen/Ablehnen entfernt beides).
// Innerhalb von HTML-Kommentaren <!-- … --> wird nichts erkannt.

const RE = /\{\+\+([\s\S]*?)\+\+\}|\{--([\s\S]*?)--\}|\{~~([\s\S]*?)~>([\s\S]*?)~~\}|\{>>([\s\S]*?)<<\}|\{==([\s\S]*?)==\}/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;

export const ARTEN = { add: 'Einfügung', del: 'Löschung', sub: 'Ersetzung', comment: 'Kommentar', mark: 'Kommentar' };

/** Bereiche von HTML-Kommentaren [[from, to], …]. */
export function commentRanges(text) {
  const out = [];
  for (const m of text.matchAll(HTML_COMMENT)) out.push([m.index, m.index + m[0].length]);
  return out;
}

/**
 * Alle Vorschläge im Text, sortiert. Jeder Eintrag:
 * { type: 'add'|'del'|'sub'|'comment'|'mark', from, to, oldText, newText, comment, commentFrom, line, parts, block? }
 * parts: Teilbereiche für die Anzeige, z. B. { kind: 'open'|'old'|'arrow'|'new'|'close'|'comment', from, to }.
 */
export function findCritic(text) {
  const skip = commentRanges(text);
  const inSkip = (i) => skip.some(([a, b]) => i >= a && i < b);
  const raw = [];
  RE.lastIndex = 0;
  for (let m; (m = RE.exec(text)); ) {
    if (inSkip(m.index)) continue;
    const from = m.index;
    const to = from + m[0].length;
    let item;
    if (m[1] !== undefined) {
      item = { type: 'add', newText: m[1], oldText: '', parts: [
        { kind: 'open', from, to: from + 3 }, { kind: 'new', from: from + 3, to: to - 3 }, { kind: 'close', from: to - 3, to }] };
    } else if (m[2] !== undefined) {
      item = { type: 'del', oldText: m[2], newText: '', parts: [
        { kind: 'open', from, to: from + 3 }, { kind: 'old', from: from + 3, to: to - 3 }, { kind: 'close', from: to - 3, to }] };
    } else if (m[3] !== undefined) {
      const arrow = from + 3 + m[3].length;
      item = { type: 'sub', oldText: m[3], newText: m[4], parts: [
        { kind: 'open', from, to: from + 3 }, { kind: 'old', from: from + 3, to: arrow },
        { kind: 'arrow', from: arrow, to: arrow + 2 }, { kind: 'new', from: arrow + 2, to: to - 3 },
        { kind: 'close', from: to - 3, to }] };
    } else if (m[5] !== undefined) {
      item = { type: 'comment', comment: m[5].trim(), oldText: '', newText: '', parts: [{ kind: 'comment', from, to }] };
    } else {
      item = { type: 'mark', oldText: m[6], newText: m[6], parts: [
        { kind: 'open', from, to: from + 3 }, { kind: 'marked', from: from + 3, to: to - 3 }, { kind: 'close', from: to - 3, to }] };
    }
    item.from = from;
    item.to = to;
    raw.push(item);
  }
  // Kommentar direkt hinter einem Vorschlag/einer Markierung anhängen
  const out = [];
  for (const it of raw) {
    const prev = out[out.length - 1];
    if (it.type === 'comment' && prev && prev.type !== 'comment' && prev.comment === undefined && prev.to === it.from) {
      prev.comment = it.comment;
      prev.commentFrom = it.from;
      prev.to = it.to;
      prev.parts.push(...it.parts);
      continue;
    }
    out.push(it);
  }
  for (const it of out) {
    it.line = text.slice(0, it.from).split('\n').length;
    if (it.type === 'comment') it.block = blockArt(text, it);
  }
  return out;
}

/**
 * Abschnitts-Kommentar: ein Kommentar {>>…<<} allein in seiner Zeile – nicht an Text gebunden.
 *   Faden 2: Kernaussage – Erläuterung   roter Faden, gilt für den Abschnitt darunter
 *   Faden ?: …                           Lücke im roten Faden (fehlende Brücke)
 *   Abschnitt: …                         Einordnung des Abschnitts darunter
 *   Hinweis: … / Leser: … / sonst        steht nur an dieser Stelle
 * Liefert { art, nr, text, kurz, bereich } oder null. bereich = gilt für die Zeilen darunter.
 */
function blockArt(text, it) {
  const ls = text.lastIndexOf('\n', it.from - 1) + 1;
  let le = text.indexOf('\n', it.to);
  if (le < 0) le = text.length;
  if (text.slice(ls, it.from).trim() || text.slice(it.to, le).trim()) return null;
  const m = /^(Faden\s*(\d+|\?)|Abschnitt|Hinweis|Leser)\s*:\s*/i.exec(it.comment);
  const kopf = m ? m[1].toLowerCase() : '';
  const rest = m ? it.comment.slice(m[0].length) : it.comment;
  const kurz = rest.split(/\s+[–—-]\s+/)[0];
  if (kopf.startsWith('faden')) {
    const nr = m[2];
    return nr === '?' ? { art: 'luecke', nr: '?', text: rest, kurz, bereich: false }
      : { art: 'faden', nr: Number(nr), text: rest, kurz, bereich: true };
  }
  if (kopf === 'abschnitt') return { art: 'abschnitt', text: rest, kurz, bereich: true };
  if (kopf === 'hinweis') return { art: 'hinweis', text: rest, kurz, bereich: false };
  return { art: 'leser', text: m ? rest : it.comment, kurz, bereich: false, praefix: !!m };
}

/** Ersatztext beim Annehmen (accept = true) bzw. Ablehnen. Kommentare/Markierungen: „erledigt“ = Text bleibt. */
export function resolution(item, accept) {
  switch (item.type) {
    case 'add': return accept ? item.newText : '';
    case 'del': return accept ? '' : item.oldText;
    case 'sub': return accept ? item.newText : item.oldText;
    case 'mark': return item.oldText;
    default: return '';
  }
}

/**
 * Änderung { from, to, insert } für Annehmen/Ablehnen von `item` in `text` – entfernt dabei einen
 * doppelten Leerraum, der durch das Weglassen entstünde („ein  Wort“ → „ein Wort“).
 */
export function resolveChange(text, item, accept) {
  let { from, to } = item;
  const insert = resolution(item, accept);
  if (!insert) {
    const before = text[from - 1];
    const after = text[to];
    if (before === ' ' && (after === ' ' || after === undefined || /[.,;:!?)\]\n]/.test(after))) from -= 1;
    else if ((before === undefined || before === '\n') && after === ' ') to += 1;
  }
  return { from, to, insert };
}

/** Text, wie er im PDF erscheint: alle offenen Vorschläge abgelehnt (wie tools/zitate.py). */
export function rejectAll(text) {
  const items = findCritic(text);
  let out = '';
  let pos = 0;
  for (const it of items) {
    out += text.slice(pos, it.from) + resolution(it, false);
    pos = it.to;
  }
  return out + text.slice(pos);
}

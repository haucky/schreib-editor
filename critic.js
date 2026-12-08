// CriticMarkup: Änderungsvorschläge als reiner Text (http://criticmarkup.com).
//   {++neu++}  Einfügung    {--alt--}  Löschung    {~~alt~>neu~~}  Ersetzung
//   {>>Kommentar<<}         {==markiert==}{>>Kommentar<<}  Kommentar zu einer Stelle
// Ein Kommentar direkt hinter einem Vorschlag gehört zu ihm (Annehmen/Ablehnen entfernt beides).
// Mehrere Kommentare direkt hintereinander sind ein Faden (Gespräch):
//   {>>Leser: Woran machst du das fest?<<}{>>An den Bögen, Kap. 2<<}{>>Claude: Danke – …<<}
// Wer schreibt, steht am Anfang: Claude: / Leser: / Hinweis: / Abschnitt: / Faden N: → Claude,
// ?? → Frage der Person an Claude, alles andere → die Person.
// Innerhalb von HTML-Kommentaren <!-- … --> wird nichts erkannt.

const RE = /\{\+\+([\s\S]*?)\+\+\}|\{--([\s\S]*?)--\}|\{~~([\s\S]*?)~>([\s\S]*?)~~\}|\{>>([\s\S]*?)<<\}|\{==([\s\S]*?)==\}/g;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;

export const ARTEN = { add: 'Einfügung', del: 'Löschung', sub: 'Ersetzung', comment: 'Kommentar', mark: 'Kommentar' };

const CLAUDE = /^(Claude|Leser|Hinweis|Abschnitt|Faden\s*(\d+|\?))\s*:/i;
const FRAGE = /^\?\?\s*/;

/** Wer hat einen Kommentar geschrieben? 'claude' | 'frage' (?? der Person an Claude) | 'ich'. */
export function wer(text) {
  if (FRAGE.test(text)) return 'frage';
  return CLAUDE.test(text) ? 'claude' : 'ich';
}

/** Anzeigetext eines Faden-Beitrags: ohne ?? bzw. ohne „Claude:“. */
export function beitragText(text) {
  return text.replace(FRAGE, '').replace(/^Claude\s*:\s*/i, '');
}

/** Wartet ein Faden auf Claude? Letzter Beitrag ist von der Person und der Faden enthält eine ??-Frage
 *  oder einen Kommentar von Claude (dann ist der letzte Beitrag eine Antwort darauf). */
export function wartetAufClaude(faden) {
  if (!faden?.length) return false;
  const letzter = faden[faden.length - 1].wer;
  if (letzter === 'claude') return false;
  return faden.some((b) => b.wer === 'frage' || b.wer === 'claude');
}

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
  // Kommentar direkt hinter einem Vorschlag/einer Markierung anhängen; weitere direkt dahinter = Antworten (Faden)
  const out = [];
  const beitrag = (c) => ({ text: c.comment, from: c.from, to: c.to, wer: wer(c.comment) });
  for (const it of raw) {
    const prev = out[out.length - 1];
    if (it.type === 'comment' && prev && prev.to === it.from && (prev.type === 'comment' || prev.faden || prev.comment === undefined)) {
      if (prev.comment === undefined) { prev.comment = it.comment; prev.commentFrom = it.from; }
      (prev.faden ||= []).push(beitrag(it));
      prev.to = it.to;
      prev.parts.push(...it.parts);
      continue;
    }
    if (it.type === 'comment') it.faden = [beitrag(it)];
    out.push(it);
  }
  for (const it of out) {
    it.line = text.slice(0, it.from).split('\n').length;
    it.wartet = wartetAufClaude(it.faden);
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
 *   ?? …                                 Frage der Person an Claude (beantwortet mit /check)
 * Liefert { art, nr, text, kurz, bereich } oder null. bereich = gilt für die Zeilen darunter.
 */
function blockArt(text, it) {
  const ls = text.lastIndexOf('\n', it.from - 1) + 1;
  let le = text.indexOf('\n', it.to);
  if (le < 0) le = text.length;
  if (text.slice(ls, it.from).trim() || text.slice(it.to, le).trim()) return null;
  if (FRAGE.test(it.comment)) return { art: 'anfrage', text: beitragText(it.comment), kurz: '', bereich: false };
  const m = /^(Faden\s*(\d+|\?)|Abschnitt|Hinweis|Leser|Claude)\s*:\s*/i.exec(it.comment);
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
  if (kopf === 'claude') return { art: 'claude', text: rest, kurz, bereich: false };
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

/** Zeichen, die einen Kommentar beenden würden, entschärfen. */
export const kommentarSauber = (t) => t.replace(/<<\}/g, '<< }').replace(/\n+/g, ' ').trim();

/** Einfügung { from, to, insert } für eine Frage an Claude: mit Auswahl als {==Stelle==}{>>?? Frage<<},
 *  sonst als eigene Zeile hinter dem Absatz, in dem `pos` steht. */
export function frageEinfuegen(text, from, to, frage) {
  const kom = `{>>?? ${kommentarSauber(frage)}<<}`;
  if (to > from) {
    const sel = text.slice(from, to);
    // Auswahl, die selbst CriticMarkup enthält oder Absätze überspannt: Frage dahinter anhängen
    if (/\{(\+\+|--|~~|==|>>)|\n\s*\n/.test(sel)) return { from: to, to, insert: kom };
    return { from, to, insert: `{==${sel}==}${kom}` };
  }
  let ende = text.indexOf('\n\n', from);
  if (ende < 0) ende = text.length;
  while (ende > 0 && text[ende - 1] === '\n') ende--;
  return { from: ende, to: ende, insert: `\n\n${kom}` };
}

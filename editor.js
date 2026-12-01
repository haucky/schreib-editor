// Markdown-Editor (CodeMirror 6) mit Live-Vorschau wie in Obsidian – Grundgerüst aus „picker“.
// Markdown wird gerendert, nur wo der Cursor steht, ist der Quelltext zu sehen. Dazu kommt, was es
// für wissenschaftliches Schreiben mit Claude braucht:
//   - CriticMarkup-Vorschläge mit ✓/✗ (critic.js), Kommentare als 💬 mit Karte
//   - Zitat-Codes {{KEY}} als Zitat + Quelle (Daten aus zitate.json), Karte mit Link nach Zotero
//   - Pandoc-Zitate [@key, S] hervorgehoben, unbekannte Schlüssel rot unterstrichen
//   - HTML-Kommentare gedämpft, <!-- welle: N --> als Chip
import {
  EditorState, EditorView, ViewPlugin, Decoration, WidgetType, keymap, placeholder as cmPlaceholder, Prec,
  StateEffect, EditorSelection, history, defaultKeymap, historyKeymap, indentMore, indentLess,
  Language, defineLanguageFacet, LanguageSupport, syntaxTree, markdownParser, GFM,
} from './vendor/codemirror.js';
import { smartTypography } from './typography.js';
import { findCritic, resolveChange } from './critic.js';
import { WELLEN } from './projekt.js';

const markdownLang = new LanguageSupport(new Language(defineLanguageFacet(), markdownParser.configure([GFM]), [], 'markdown'));

const INLINE_HIDE = { Emphasis: 'cm-em', StrongEmphasis: 'cm-strong', Strikethrough: 'cm-strike', InlineCode: 'cm-icode' };
const INLINE_MARKS = new Set(['EmphasisMark', 'CodeMark', 'StrikethroughMark']);
const CODE_NODES = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'CodeText']);
const CODE_RE = /\{\{([A-Z0-9]{8})(?:\|(beleg|vgl))?\}\}/g;
const WELLE_RE = /^<!--\s*welle:\s*(\d)\s*-->/;
const BRACKET_CITE_RE = /\[[^[\]\n]*?@[^[\]\n]*?\]/g;
const BARE_CITE_RE = /(?<![\w.[@-])(-?@)([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]*[\p{L}\p{N}_])/gu;
const KEY_IN_BRACKET_RE = /-?@([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]*[\p{L}\p{N}_])/gu;

export const refreshEffect = StateEffect.define();

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const stop = (e) => { e.preventDefault(); e.stopPropagation(); };

/* ---------- Widgets ---------- */

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() { return el('span', 'cm-bullet', '•'); }
}

class HrWidget extends WidgetType {
  eq() { return true; }
  toDOM() { return el('span', 'cm-hr'); }
}

class WebLinkWidget extends WidgetType {
  constructor(text, href) { super(); this.text = text; this.href = href; }
  eq(o) { return o.text === this.text && o.href === this.href; }
  toDOM() {
    const a = el('a', 'cm-weblink', this.text);
    a.href = /^www\./i.test(this.href) ? 'https://' + this.href : this.href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = this.href;
    return a;
  }
}

class WelleWidget extends WidgetType {
  constructor(n) { super(); this.n = n; }
  eq(o) { return o.n === this.n; }
  toDOM() {
    const w = WELLEN[this.n];
    const s = el('span', 'cm-welle', `Welle ${this.n} · ${w ? w.name : '?'}`);
    if (w) s.title = `Claude in dieser Welle: ${w.claude}`;
    return s;
  }
  ignoreEvent() { return false; }
}

/** Karte (beim Drüberfahren), als Kind des Widgets, damit sie beim Hineinfahren offen bleibt. */
function card(...children) {
  const c = el('span', 'cm-card');
  c.contentEditable = 'false';
  for (const ch of children) if (ch) c.append(ch);
  return c;
}

class ZitatWidget extends WidgetType {
  constructor(code, variante, z) { super(); this.code = code; this.variante = variante; this.z = z; this.sig = JSON.stringify(z); }
  eq(o) { return o.code === this.code && o.variante === this.variante && o.sig === this.sig; }
  toDOM() {
    const z = this.z;
    const wrap = el('span', 'cm-zitat' + (z ? '' : ' cm-zitat-bad'));
    if (!z) {
      wrap.append(el('span', 'cm-zitat-src', `{{${this.code}}} unbekannt`));
      wrap.append(card(el('span', 'cm-card-text',
        'Keine Markierung mit diesem Schlüssel in zitate.json. Im Terminal `make zitate` ausführen – fehlt sie dann noch, liegt die Quelle nicht in der Projekt-Sammlung.')));
      return wrap;
    }
    wrap.style.setProperty('--zf', z.farbe || 'var(--violet)');
    const seite = z.seite ? `, ${z.seite}` : '';
    if (!this.variante) wrap.append(el('span', 'cm-zitat-text', `„${(z.text || '').trim().replace(/[\s:;,]+$/, '')}“`));
    wrap.append(el('span', 'cm-zitat-src', `${this.variante === 'vgl' ? 'vgl. ' : ''}${z.kurz || '@' + z.citekey}${seite}`));
    const link = el('a', 'cm-card-btn', 'In Zotero zeigen ↗');
    link.href = z.link;
    wrap.append(card(
      el('span', 'cm-card-head', `@${z.citekey} · S. ${z.seite || '?'} · ${z.farbname || 'Markierung'}`),
      this.variante ? el('span', 'cm-card-quote', `„${(z.text || '').trim()}“`) : null,
      z.kommentar ? el('span', 'cm-card-text', `→ ${z.kommentar}`) : null,
      el('span', 'cm-card-actions', null),
    ));
    wrap.querySelector('.cm-card-actions').append(link);
    return wrap;
  }
  ignoreEvent(e) { return !!e.target.closest?.('.cm-card'); }
}

/** Anfang eines Kommentars {>> … : 💬 */
class CommentIconWidget extends WidgetType {
  eq() { return true; }
  toDOM() { return el('span', 'cm-kommentar cm-kommentar-icon', '💬'); }
  ignoreEvent() { return false; }
}

/** Ende eines Kommentars … <<} : Knopf „Erledigt“ (entfernt den Kommentar). */
class DoneWidget extends WidgetType {
  constructor(pos, resolve) { super(); this.pos = pos; this.resolve = resolve; }
  eq(o) { return o.pos === this.pos; }
  toDOM(view) {
    const wrap = el('span', 'cm-kommentar cm-kommentar-end');
    const done = el('button', 'cm-kommentar-done', 'Erledigt');
    done.title = 'Kommentar entfernen (Alt+Backspace)';
    done.addEventListener('mousedown', stop);
    done.addEventListener('click', (e) => { stop(e); this.resolve(view, this.pos, false); });
    wrap.append(done);
    return wrap;
  }
  ignoreEvent() { return true; }
}

class ActionWidget extends WidgetType {
  constructor(pos, resolve) { super(); this.pos = pos; this.resolve = resolve; }
  eq(o) { return o.pos === this.pos; }
  toDOM(view) {
    const s = el('span', 'cm-crit-actions');
    s.contentEditable = 'false';
    for (const [label, accept, title] of [['✓', true, 'Annehmen (Alt+Enter)'], ['✗', false, 'Ablehnen (Alt+Backspace)']]) {
      const b = el('button', accept ? 'cm-crit-yes' : 'cm-crit-no', label);
      b.title = title;
      b.addEventListener('mousedown', stop);
      b.addEventListener('click', (e) => { stop(e); this.resolve(view, this.pos, accept); });
      s.append(b);
    }
    return s;
  }
  ignoreEvent() { return true; }
}

/* ---------- Vorschläge annehmen/ablehnen ---------- */

/** Vorschlag, der `pos` enthält (oder dort beginnt), annehmen bzw. ablehnen. */
export function resolveAt(view, pos, accept) {
  const text = view.state.doc.toString();
  const item = findCritic(text).find((it) => pos >= it.from && pos <= it.to);
  if (!item) return false;
  const ch = resolveChange(text, item, accept);
  view.dispatch({ changes: ch, selection: { anchor: ch.from + ch.insert.length }, userEvent: accept ? 'input.accept' : 'delete.reject' });
  return true;
}

/** Nur den Kommentar entfernen, der an einem Vorschlag hängt (der Vorschlag bleibt offen). */
export function removeCommentAt(view, commentFrom) {
  const item = findCritic(view.state.doc.toString()).find((it) => it.commentFrom === commentFrom);
  if (!item) return false;
  view.dispatch({ changes: { from: item.commentFrom, to: item.to }, userEvent: 'delete.comment' });
  return true;
}

const atCursor = (accept) => (view) => resolveAt(view, view.state.selection.main.head, accept);

/* ---------- Live-Vorschau ---------- */

function livePreview(ctx) {
  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = this.build(view); }
    update(u) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged ||
        u.transactions.some((t) => t.effects.some((e) => e.is(refreshEffect)))) this.decorations = this.build(u.view);
    }
    build(view) {
      const { state } = view;
      const doc = state.doc.toString();
      const focused = view.hasFocus;
      const sel = state.selection.ranges;
      const touches = (from, to) => focused && sel.some((r) => r.from <= to && r.to >= from);
      const lineActive = (pos) => { const l = state.doc.lineAt(pos); return touches(l.from, l.to); };
      const out = [];
      // Bereiche, die ein Widget ersetzt: dort keine weiteren Ersetzungen (sie dürfen sich nicht überlappen)
      const zones = [];
      const free = (from, to) => !zones.some(([a, b]) => from < b && to > a);
      // Plugins dürfen keine Zeilenumbrüche ersetzen – solche Bereiche bleiben als Quelltext sichtbar
      const replace = (from, to, spec = {}) => {
        if (to > from && free(from, to) && !doc.slice(from, to).includes('\n')) {
          out.push(Decoration.replace(spec).range(from, to));
          zones.push([from, to]);
        }
      };
      const mark = (from, to, cls) => { if (to > from) out.push(Decoration.mark({ class: cls }).range(from, to)); };
      const code = [];
      const comments = [];
      const inAny = (list, pos) => list.some(([a, b]) => pos >= a && pos < b);
      const zitate = ctx.zitate();
      const bib = ctx.bib();

      // 1. Welle-Zeile am Anfang
      const wm = WELLE_RE.exec(doc);
      if (wm) {
        comments.push([0, wm[0].length]);
        if (!touches(0, wm[0].length)) replace(0, wm[0].length, { widget: new WelleWidget(Number(wm[1])) });
        else mark(0, wm[0].length, 'cm-comment');
      }

      // 2. CriticMarkup
      for (const it of findCritic(doc)) {
        if (inAny(comments, it.from)) continue;
        if (touches(it.from, it.to)) {
          for (const p of it.parts) mark(p.from, p.to, `cm-crit-src cm-crit-src-${p.kind}`);
          continue;
        }
        for (const p of it.parts) {
          if (p.kind === 'open' || p.kind === 'close' || p.kind === 'arrow') replace(p.from, p.to);
          else if (p.kind === 'old') mark(p.from, p.to, 'cm-crit-old');
          else if (p.kind === 'new') mark(p.from, p.to, 'cm-crit-new');
          else if (p.kind === 'marked') mark(p.from, p.to, 'cm-crit-marked');
          else if (p.kind === 'comment') {
            // {>> und <<} durch 💬 bzw. „Erledigt“ ersetzen, Text dazwischen färben (darf über Zeilen gehen)
            replace(p.from, p.from + 3, { widget: new CommentIconWidget() });
            mark(p.from + 3, p.to - 3, 'cm-kommentar cm-kommentar-text');
            const nurKommentar = it.type !== 'comment' && it.type !== 'mark';
            replace(p.to - 3, p.to, { widget: nurKommentar ? new DoneWidget(it.commentFrom, removeCommentAt) : new DoneWidget(it.from, resolveAt) });
          }
        }
        if (it.type === 'add' || it.type === 'del' || it.type === 'sub') {
          out.push(Decoration.widget({ widget: new ActionWidget(it.from, resolveAt), side: 1 }).range(it.to));
        }
      }

      // 3. Markdown-Syntax
      const tree = syntaxTree(state);
      for (const { from, to } of view.visibleRanges) {
        tree.iterate({
          from, to,
          enter: (node) => {
            const name = node.name;
            if (CODE_NODES.has(name)) code.push([node.from, node.to]);
            if (name === 'Comment' || name === 'CommentBlock') {
              comments.push([node.from, node.to]);
              if (node.from !== 0 || !wm) mark(node.from, node.to, 'cm-comment');
              return false;
            }
            const heading = /^ATXHeading(\d)$/.exec(name);
            if (heading) {
              const line = state.doc.lineAt(node.from);
              out.push(Decoration.line({ class: `cm-h cm-h${heading[1]}` }).range(line.from));
              const attr = /\s*\{#[^}]*\}\s*$/.exec(line.text);
              if (attr) {
                const a = line.from + attr.index;
                if (lineActive(node.from)) mark(a, line.to, 'cm-attr'); else replace(a, line.to);
              }
              if (/^#{1,6}\s+Frage\s*:/i.test(line.text) || /\?\s*(\{#[^}]*\})?\s*$/.test(line.text)) {
                out.push(Decoration.line({ class: 'cm-frage' }).range(line.from));
              }
              return;
            }
            if (name === 'HeaderMark') {
              if (!lineActive(node.from)) replace(node.from, node.to + (state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0));
              else mark(node.from, node.to, 'cm-listmark');
              return;
            }
            if (INLINE_HIDE[name]) {
              mark(node.from, node.to, INLINE_HIDE[name]);
              if (!touches(node.from, node.to)) {
                const c = node.node.cursor();
                if (c.firstChild()) do { if (INLINE_MARKS.has(c.name)) replace(c.from, c.to); } while (c.nextSibling());
              }
              return name !== 'InlineCode';
            }
            if (name === 'Link') {
              const c = node.node.cursor();
              let textEnd = null;
              let href = '';
              if (c.firstChild()) {
                do {
                  if (c.name === 'LinkMark' && textEnd == null && state.doc.sliceString(c.from, c.to) === ']') textEnd = c.from;
                  if (c.name === 'URL') href = state.doc.sliceString(c.from, c.to).replace(/^<|>$/g, '');
                } while (c.nextSibling());
              }
              // [Text](#sec:x) Querverweis oder Web-Link; [..@key..] ohne Ziel ist ein Zitat → unten
              if (href && textEnd != null && !touches(node.from, node.to)) {
                const shown = state.doc.sliceString(node.from + 1, textEnd) || href;
                replace(node.from, node.to, { widget: new WebLinkWidget(shown, href) });
              }
              return false;
            }
            if (name === 'ListMark') {
              const m = state.doc.sliceString(node.from, node.to);
              if (/^[-*+]$/.test(m) && !lineActive(node.from)) replace(node.from, node.to, { widget: new BulletWidget() });
              else mark(node.from, node.to, 'cm-listmark');
              return;
            }
            if (name === 'Blockquote') {
              for (let l = state.doc.lineAt(node.from); ; l = state.doc.line(l.number + 1)) {
                out.push(Decoration.line({ class: 'cm-quote' }).range(l.from));
                if (l.to >= node.to || l.number >= state.doc.lines) break;
              }
              return;
            }
            if (name === 'QuoteMark') {
              if (!lineActive(node.from)) replace(node.from, node.to + (state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0));
              return;
            }
            if (name === 'FencedCode') {
              for (let l = state.doc.lineAt(node.from); ; l = state.doc.line(l.number + 1)) {
                out.push(Decoration.line({ class: 'cm-codeblock' }).range(l.from));
                if (l.to >= node.to || l.number >= state.doc.lines) break;
              }
              return false;
            }
            if (name === 'HorizontalRule') {
              if (!lineActive(node.from)) replace(node.from, node.to, { widget: new HrWidget() });
              return false;
            }
          },
        });
      }

      const skip = (pos) => inAny(code, pos) || inAny(comments, pos);

      // 4. Zitat-Codes
      for (const m of doc.matchAll(CODE_RE)) {
        const a = m.index;
        const b = a + m[0].length;
        if (skip(a)) continue;
        if (touches(a, b)) { mark(a, b, 'cm-code-src'); continue; }
        replace(a, b, { widget: new ZitatWidget(m[1], m[2] || '', zitate[m[1]] || null) });
      }

      // 5. Pandoc-Zitate
      const keyClass = (key) => (bib.size && !bib.has(key) ? 'cm-cite cm-cite-bad' : 'cm-cite');
      const bracket = [];
      for (const m of doc.matchAll(BRACKET_CITE_RE)) {
        const a = m.index;
        const b = a + m[0].length;
        if (skip(a) || !free(a, b)) continue;
        bracket.push([a, b]);
        const bad = [...m[0].matchAll(KEY_IN_BRACKET_RE)].some((k) => bib.size && !bib.has(k[1]));
        mark(a, b, bad ? 'cm-cite cm-cite-bad' : 'cm-cite');
      }
      for (const m of doc.matchAll(BARE_CITE_RE)) {
        const a = m.index;
        const b = a + m[0].length;
        if (skip(a) || inAny(bracket, a) || !free(a, b)) continue;
        mark(a, b, keyClass(m[2]));
      }

      return Decoration.set(out, true);
    }
  }, { decorations: (v) => v.decorations });
}

/* ---------- Bearbeiten ---------- */

function wrapped(state, from, to, m) {
  const before = state.sliceDoc(Math.max(0, from - 3), from);
  const after = state.sliceDoc(to, to + 3);
  if (!before.endsWith(m) || !after.startsWith(m)) return false;
  if (m === '*' && before.endsWith('**') && after.startsWith('**')) return before.endsWith('***') && after.startsWith('***');
  return true;
}

/** **fett** / *kursiv* umschalten (um Auswahl oder Wort am Cursor). */
function toggleMark(m) {
  return (view) => {
    const { state } = view;
    const n = m.length;
    view.dispatch(state.changeByRange((r) => {
      let { from, to } = r;
      if (r.empty) { const w = state.wordAt(r.head); if (w) ({ from, to } = w); }
      if (wrapped(state, from, to, m)) {
        return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }],
          range: r.empty ? EditorSelection.cursor(r.head - n) : EditorSelection.range(from - n, to - n) };
      }
      return { changes: [{ from, insert: m }, { from: to, insert: m }],
        range: r.empty ? EditorSelection.cursor(r.head + n) : EditorSelection.range(from + n, to + n) };
    }), { userEvent: 'input' });
    return true;
  };
}

/** Enter im Listenpunkt: nächster Punkt; im leeren Punkt: Liste beenden. */
function continueList(view) {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty) return false;
  const line = state.doc.lineAt(r.head);
  const m = /^(\s*)(?:([-*+])|(\d+)([.)]))(\s+)/.exec(line.text);
  if (!m || r.head < line.from + m[0].length) return false;
  if (!line.text.slice(m[0].length).trim()) {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: m[1] }, selection: { anchor: line.from + m[1].length } });
    return true;
  }
  const marker = m[2] || `${Number(m[3]) + 1}${m[4]}`;
  view.dispatch({ ...state.replaceSelection('\n' + m[1] + marker + m[5]), scrollIntoView: true, userEvent: 'input' });
  return true;
}

/* ---------- Editor ---------- */

/**
 * opts: { parent, doc, onChange(text), onCursor(pos), save(), placeholder,
 *         zitate() → { CODE: {…} }, bib() → Set<citekey> }
 */
export function createEditor(opts) {
  const ctx = { zitate: opts.zitate || (() => ({})), bib: opts.bib || (() => new Set()) };
  const extensions = () => [
    markdownLang,
    history(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: 'true', lang: 'de', autocapitalize: 'sentences' }),
    Prec.high(keymap.of([
      { key: 'Enter', run: continueList },
      { key: 'Tab', run: indentMore },
      { key: 'Shift-Tab', run: indentLess },
      { key: 'Mod-b', run: toggleMark('**') },
      { key: 'Mod-i', run: toggleMark('*') },
      { key: 'Mod-s', run: () => { opts.save?.(); return true; }, preventDefault: true },
      { key: 'Alt-Enter', run: atCursor(true) },
      { key: 'Alt-Backspace', run: atCursor(false) },
    ])),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    livePreview(ctx),
    smartTypography(),
    opts.placeholder ? cmPlaceholder(opts.placeholder) : [],
    EditorView.updateListener.of((u) => {
      if (u.docChanged) opts.onChange?.(u.state.doc.toString(), u);
      if (u.selectionSet || u.docChanged) opts.onCursor?.(u.state.selection.main.head);
    }),
  ];
  const view = new EditorView({ parent: opts.parent, state: EditorState.create({ doc: opts.doc || '', extensions: extensions() }) });

  return {
    view,
    get value() { return view.state.doc.toString(); },
    /** Neuer Inhalt mit frischem Verlauf (andere Datei). */
    set(text) { view.setState(EditorState.create({ doc: text, extensions: extensions() })); },
    /**
     * Inhalt von außen aktualisieren (Datei wurde z. B. von Claude geändert): nur der geänderte Mittelteil
     * wird ersetzt – Cursor und Rückgängig bleiben erhalten.
     */
    merge(text) {
      const old = view.state.doc.toString();
      if (old === text) return;
      let a = 0;
      while (a < old.length && a < text.length && old[a] === text[a]) a++;
      let b = 0;
      while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
      view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) }, userEvent: 'external' });
    },
    dispatch(spec) { view.dispatch(spec); },
    focus() { view.focus(); },
    jumpTo(pos) {
      const p = Math.min(Math.max(0, pos), view.state.doc.length);
      view.focus();
      view.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: 'center' }) });
    },
    insert(text) {
      view.focus();
      view.dispatch({ ...view.state.replaceSelection(text), scrollIntoView: true, userEvent: 'input' });
    },
    resolve(pos, accept) { return resolveAt(view, pos, accept); },
    refresh() { view.dispatch({ effects: refreshEffect.of(null) }); },
    destroy() { view.destroy(); },
  };
}

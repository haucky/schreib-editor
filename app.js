// Schreiben – Editor für den Schreib-Ordner (projekte/<name>/text, notizen, CLAUDE.md …).
// Liest und schreibt direkt im gewählten Ordner. Claude Code arbeitet parallel auf denselben Dateien:
// Änderungen von außen werden erkannt und übernommen (oder als Konflikt gemeldet, wenn hier noch
// Ungespeichertes steht).
import { fsx, memRoot } from './fs.js';
import { DEMO_FILES } from './demo.js';
import { createEditor } from './editor.js';
import { findCritic, ARTEN } from './critic.js';
import { links } from './links.js';
import {
  WELLEN, parseYamlFlat, projektWelle, dateiWelle, welleChange, umfangWoerter, woerter, codesIn, bibKeys,
  outline, canMove, moveSection, tageBis, findeAnker, STANDARD_PRAEFIX, wert,
} from './projekt.js';
import { applyTheme, getTheme, nextTheme, THEMES } from './theme.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEMO = new URLSearchParams(location.search).has('demo');
const ls = {
  key: (k) => (DEMO ? 'demo:' : '') + k,
  get(k, d = null) { try { const v = localStorage.getItem(this.key(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(this.key(k), v); } catch { /* egal */ } },
};
const SAVE_DELAY = 1000;
const POLL_EVERY = 2000;

const S = {
  projekte: [],
  p: null,        // { name, dir, cfg, claude, bib: Set, zitate: {}, zitateErzeugt, text: [], notizen: [], inhalte: Map, mt: {} }
  file: null,     // { path, mtime, saved, dirty }
  editor: null,
  tab: new URLSearchParams(location.search).get('tab') || ls.get('tab', 'gliederung'),
  ansicht: ls.get('ansicht', 'original'),   // Vorschläge: 'original' | 'vorschlag'
  saveTimer: null,
  panelTimer: null,
  saving: false,
  polling: false,
  conflict: null, // { text, mtime } der Version auf der Platte
  filter: '',
  tick: 0,
};

/* ---------- Hilfen ---------- */

let toastTimer;
function toast(msg, ms = 3200) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

const baseName = (path) => path.split('/').pop();
const fileTitle = (path, text) => {
  const m = /^#\s+(.+?)\s*(\{#[^}]*\})?\s*$/m.exec(text || '');
  return m ? m[1] : baseName(path).replace(/\.md$/, '');
};
const isText = (path) => S.p && path.startsWith(`${S.p.dir}/text/`);
const isBriefing = (path) => S.p && path === `${S.p.dir}/CLAUDE.md`;
const textOf = (path) => (S.file && S.file.path === path ? S.editor.value : S.p.inhalte.get(path) || '');
const slug = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const fmtDatum = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : d; };

function effektiveWelle(path, text) {
  if (!path || isBriefing(path)) return null;
  return dateiWelle(text) || projektWelle(S.p.claude) || null;
}

function handleFsError(e) {
  console.error(e);
  if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) $('perm-bar').hidden = false;
  else toast(`Fehler beim Dateizugriff: ${e?.message || e}`);
}

/* ---------- Start ---------- */

async function boot() {
  applyTheme();
  updateThemeBtn();
  wireUi();
  registerServiceWorker();
  if (DEMO) {
    fsx.use(await memRoot(DEMO_FILES), true);
    $('demo-badge').hidden = false;
    return start();
  }
  if (!fsx.supported) {
    showStart(null);
    $('unsupported').hidden = false;
    $('btn-pick').disabled = true;
    return;
  }
  const h = await fsx.restore();
  if (h && await fsx.permission(h)) { fsx.use(h); return start(); }
  showStart(h);
}

function showStart(h) {
  $('start').hidden = false;
  $('app').hidden = true;
  const b = $('btn-resume');
  b.hidden = !h;
  if (h) {
    b.textContent = `Weiter mit „${h.name}“`;
    b.onclick = async () => {
      if (await fsx.permission(h, true)) { fsx.use(h); start(); } else startError('Zugriff wurde nicht erlaubt.');
    };
  }
}

function startError(msg) { const e = $('start-error'); e.textContent = msg; e.hidden = false; }

async function pickFolder() {
  try {
    const h = await fsx.pick();
    fsx.use(h);
    if (S.editor) location.reload(); else start();
  } catch (e) {
    if (e.name !== 'AbortError') startError(e.message);
  }
}

let started = false;
async function start() {
  $('start').hidden = true;
  $('app').hidden = false;
  S.editor ??= createEditor({
    parent: $('editor'),
    placeholder: 'Schreib los …',
    onChange,
    onCursor: () => schedulePanel(),
    save: () => save(),
    zitate: () => S.p?.zitate || {},
    bib: () => S.p?.bib || new Set(),
    praefix: () => wert(S.p, 'beleg_praefix', STANDARD_PRAEFIX),
    zitierweise: () => wert(S.p, 'zitierweise', 'autorjahr'),
    openAnchor,
  });
  S.links ??= links({
    view: () => S.editor.view,
    dateien: () => (S.p ? S.p.text.map((path) => ({ path, text: textOf(path) })) : []),
    aktuell: () => S.file?.path,
    titel: (path) => fileTitle(path, textOf(path)),
    toast,
    zwischenablage: (t) => { S.zwischenablage = t; },
    async schreibeDatei(path, text) {
      S.p.mt[path] = await fsx.write(path, text);
      S.p.inhalte.set(path, text);
    },
  });
  $('editor').addEventListener('contextmenu', (e) => S.links.kontext(e));
  try {
    await loadProjektListe();
  } catch (e) { handleFsError(e); return; }
  if (!S.projekte.length) {
    $('dateien').innerHTML = '<p class="leer">Keine Projekte in <code>projekte/</code> gefunden.</p>';
    return;
  }
  const last = ls.get('projekt');
  await openProjekt(S.projekte.includes(last) ? last : S.projekte[0]);
  if (!started) {
    started = true;
    setInterval(() => poll(), POLL_EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(true); });
    window.addEventListener('focus', () => poll(true));
  }
}

/* ---------- Projekte ---------- */

async function loadProjektListe() {
  const out = [];
  for (const e of await fsx.list('projekte')) {
    if (e.kind === 'directory' && await fsx.exists(`projekte/${e.name}/projekt.yaml`)) out.push(e.name);
  }
  S.projekte = out;
  $('projekt-select').innerHTML = out.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
}

async function openProjekt(name) {
  if (!(await flush())) { $('projekt-select').value = S.p?.name || name; return; }
  S.p = { name, dir: `projekte/${name}`, cfg: {}, profil: {}, claude: '', bib: new Set(), zitate: {}, zitateErzeugt: '',
    text: [], notizen: [], inhalte: new Map(), mt: {} };
  ls.set('projekt', name);
  $('projekt-select').value = name;
  await refreshProjekt();
  const all = [...S.p.text, ...S.p.notizen, `${S.p.dir}/CLAUDE.md`];
  // ?datei=text/02-hauptteil.md öffnet direkt diese Datei (relativ zum Projektordner)
  const wunsch = new URLSearchParams(location.search).get('datei');
  const last = wunsch ? `${S.p.dir}/${wunsch}` : ls.get(`datei:${name}`);
  await openFile(all.includes(last) ? last : (S.p.text[0] || S.p.notizen[0] || null));
}

/** Liest Datei neu, wenn sich die Änderungszeit geändert hat. → undefined (unverändert), null (fehlt) oder Text. */
async function readIfChanged(path) {
  const mt = await fsx.mtime(path);
  if (mt == null) {
    if (path in S.p.mt) { delete S.p.mt[path]; return null; }
    return undefined;
  }
  if (S.p.mt[path] === mt) return undefined;
  const r = await fsx.read(path);
  S.p.mt[path] = r.mtime;
  return r.text;
}

/** Projektdaten und Dateilisten auffrischen. Liefert true, wenn sich etwas geändert hat. */
async function refreshProjekt() {
  const p = S.p;
  let changed = false;
  let marks = false;
  const yaml = await readIfChanged(`${p.dir}/projekt.yaml`);
  if (yaml !== undefined) { p.cfg = parseYamlFlat(yaml || ''); changed = marks = true; }
  // Hochschul-Profil (richtlinie: "kh-freiburg") liefert Standardwerte, projekt.yaml geht vor
  const r = /^[\w-]+$/.test(p.cfg.richtlinie || '') ? p.cfg.richtlinie : '';
  if (r !== p.richtlinie) { p.richtlinie = r; delete p.mt[`vorlagen/richtlinien/${r}/profil.yaml`]; p.profil = {}; marks = changed = true; }
  if (r) {
    const prof = await readIfChanged(`vorlagen/richtlinien/${r}/profil.yaml`);
    if (prof !== undefined) { p.profil = parseYamlFlat(prof || ''); changed = marks = true; }
  }
  const claude = await readIfChanged(`${p.dir}/CLAUDE.md`);
  if (claude !== undefined) { p.claude = claude || ''; p.inhalte.set(`${p.dir}/CLAUDE.md`, p.claude); changed = true; }
  const bib = await readIfChanged(`${p.dir}/literatur.bib`);
  if (bib !== undefined) { p.bib = bibKeys(bib || ''); changed = marks = true; }
  const z = await readIfChanged(`${p.dir}/zitate.json`);
  if (z !== undefined) {
    try { const d = JSON.parse(z || '{}'); p.zitate = d.zitate || {}; p.zitateErzeugt = d.erzeugt || ''; } catch { p.zitate = {}; }
    changed = marks = true;
  }

  const text = (await fsx.list(`${p.dir}/text`)).filter((e) => e.kind === 'file' && e.name.endsWith('.md'))
    .map((e) => `${p.dir}/text/${e.name}`);
  const notizen = await fsx.listMd(`${p.dir}/notizen`);
  if (text.join() !== p.text.join() || notizen.join() !== p.notizen.join()) changed = true;
  p.text = text;
  p.notizen = notizen;
  for (const path of [...text, ...notizen]) {
    if (S.file && S.file.path === path) continue; // offene Datei: poll() kümmert sich
    const t = await readIfChanged(path);
    if (t !== undefined) { if (t == null) p.inhalte.delete(path); else p.inhalte.set(path, t); changed = true; }
  }
  for (const path of [...p.inhalte.keys()]) {
    if (!text.includes(path) && !notizen.includes(path) && !isBriefing(path)) p.inhalte.delete(path);
  }
  if (marks && S.editor) S.editor.refresh();
  return changed;
}

/* ---------- Dateien ---------- */

async function openFile(path) {
  if (!(await flush())) return;
  hideConflict();
  if (!path) {
    S.file = null;
    $('editor').hidden = true;
    $('empty').hidden = false;
    renderAll();
    return;
  }
  let r;
  try { r = await fsx.read(path); } catch (e) { handleFsError(e); return; }
  if (!r) { toast('Datei nicht gefunden.'); return; }
  S.file = { path, mtime: r.mtime, saved: r.text, dirty: false };
  S.p.inhalte.set(path, r.text);
  S.p.mt[path] = r.mtime;
  $('editor').hidden = false;
  $('empty').hidden = true;
  S.editor.set(r.text);
  S.editor.ansicht(S.ansicht);
  ls.set(`datei:${S.p.name}`, path);
  $('scroller').scrollTop = 0;
  renderAll();
}

function onChange(text) {
  if (!S.file) return;
  S.file.dirty = text !== S.file.saved;
  S.p.inhalte.set(S.file.path, text);
  renderSaveState();
  clearTimeout(S.saveTimer);
  if (S.file.dirty) S.saveTimer = setTimeout(save, SAVE_DELAY);
  schedulePanel();
}

/** Speichert, wenn nötig. false, wenn ein Konflikt das verhindert. */
async function save() {
  clearTimeout(S.saveTimer);
  const f = S.file;
  if (!f || !f.dirty) return true;
  if (S.conflict) return false;
  if (S.saving) { S.saveTimer = setTimeout(save, 300); return true; }
  S.saving = true;
  renderSaveState();
  try {
    const disk = await fsx.mtime(f.path);
    if (disk != null && disk !== f.mtime) {
      const r = await fsx.read(f.path);
      if (r.text !== f.saved) { showConflict(r); return false; }
      f.mtime = r.mtime;
    }
    const text = S.editor.value;
    const mt = await fsx.write(f.path, text);
    if (S.file === f) {
      f.mtime = mt;
      f.saved = text;
      f.dirty = S.editor.value !== text;
      S.p.mt[f.path] = mt;
      if (f.dirty) S.saveTimer = setTimeout(save, SAVE_DELAY);
    }
    return true;
  } catch (e) {
    handleFsError(e);
    return false;
  } finally {
    S.saving = false;
    renderSaveState();
  }
}

/** Vor dem Wechsel speichern; bei Konflikt nicht wechseln. */
async function flush() {
  if (S.conflict) { toast('Bitte zuerst den Konflikt oben lösen.'); return false; }
  return save();
}

async function poll(force = false) {
  if (document.hidden || !S.p || S.polling) return;
  S.polling = true;
  try {
    const f = S.file;
    if (f && !S.saving && !S.conflict) {
      const mt = await fsx.mtime(f.path);
      if (mt != null && mt !== f.mtime) {
        const r = await fsx.read(f.path);
        if (S.file === f) {
          if (r.text === f.saved) f.mtime = r.mtime;
          else if (!f.dirty) {
            f.saved = r.text;
            f.mtime = r.mtime;
            S.p.mt[f.path] = r.mtime;
            S.editor.merge(r.text);
            toast('Datei wurde außerhalb geändert – neu geladen.');
          } else showConflict(r);
        }
      }
    }
    if (force || ++S.tick % 3 === 0) {
      if (await refreshProjekt()) renderAll();
    }
  } catch (e) {
    handleFsError(e);
  } finally {
    S.polling = false;
  }
}

function showConflict(r) {
  S.conflict = r;
  $('conflict-bar').hidden = false;
  renderSaveState();
}
function hideConflict() {
  S.conflict = null;
  $('conflict-bar').hidden = true;
}

async function neueDatei(art) {
  const p = S.p;
  const name = prompt(art === 'text' ? 'Name des neuen Kapitels (z. B. Methode):' : 'Name der neuen Notiz:');
  if (!name || !name.trim()) return;
  let path;
  if (art === 'text') {
    const nums = p.text.map((x) => Number(/\/(\d+)-[^/]*$/.exec(x)?.[1] || 0));
    const nr = String(Math.max(0, ...nums) + 1).padStart(2, '0');
    path = `${p.dir}/text/${nr}-${slug(name) || 'kapitel'}.md`;
  } else {
    path = `${p.dir}/notizen/${slug(name) || 'notiz'}.md`;
  }
  if (await fsx.exists(path)) { toast('Gibt es schon.'); return openFile(path); }
  try { await fsx.write(path, `# ${name.trim()}\n\n`); } catch (e) { handleFsError(e); return; }
  await refreshProjekt();
  await openFile(path);
  S.editor.jumpTo(S.editor.value.length);
}

/** Querverweis [Text](#id): zur Überschrift springen – in dieser Datei oder einem anderen Kapitel. */
async function openAnchor(id) {
  const hier = findeAnker(S.editor.value, id);
  if (hier >= 0) return S.editor.jumpTo(hier);
  for (const path of S.p.text) {
    const pos = findeAnker(textOf(path), id);
    if (pos >= 0) {
      await openFile(path);
      if (S.file?.path === path) S.editor.jumpTo(pos);
      return;
    }
  }
  toast(`Keine Überschrift mit dem Anker #${id} gefunden.`);
}

/** Code an der Cursorposition einfügen; „Beleg“ direkt hinter einem Beleg ((…)) wird in ihn aufgenommen. */
function belegEinfuegen(code, art) {
  const view = S.editor.view;
  const pos = view.state.selection.main.head;
  const davor = view.state.doc.sliceString(Math.max(0, pos - 300), pos);
  if (art === 'beleg' && /\(\(@?[A-Z0-9]{8}(?:\s*;\s*[A-Z0-9]{8})*\)\)$/.test(davor)) {
    view.dispatch({ changes: { from: pos - 2, insert: `; ${code}` }, selection: { anchor: pos + code.length + 2 }, userEvent: 'input' });
    view.focus();
    return;
  }
  S.editor.insert(art === 'autor' ? `((@${code}))` : art === 'woertlich' ? `„((${code}))“` : `((${code}))`);
}

/* ---------- Darstellung ---------- */

function renderAll() {
  renderSidebar();
  renderHead();
  renderSaveState();
  renderPanel();
}

function schedulePanel() {
  clearTimeout(S.panelTimer);
  S.panelTimer = setTimeout(() => { renderPanel(); renderSidebar(); renderHead(); }, 250);
}

function renderSidebar() {
  const p = S.p;
  if (!p) return;
  const tage = tageBis(p.cfg.abgabe);
  const welle = projektWelle(p.claude);
  const ziel = umfangWoerter(p.claude);
  const summe = p.text.reduce((n, path) => n + woerter(textOf(path)), 0);
  const zeilen = [`<div class="titel">${esc(p.cfg.titel || p.name)}</div>`];
  if (p.cfg.abgabe) {
    const rest = tage == null ? '' : tage < 0 ? `vor ${-tage} Tagen` : tage === 0 ? 'heute' : `noch ${tage} Tage`;
    zeilen.push(`<div class="zeile"><span>Abgabe ${esc(fmtDatum(p.cfg.abgabe))}</span><span class="muted">${rest}</span></div>`);
  }
  if (p.richtlinie) zeilen.push(`<div class="zeile"><span>Richtlinie ${esc(wert(p, 'name', p.richtlinie))}</span><span class="muted">${esc(wert(p, 'zitierweise', '') === 'apa' ? 'APA' : '')}</span></div>`);
  zeilen.push(`<div class="zeile"><span>${welle ? `Welle ${welle} · ${esc(WELLEN[welle].name)}` : 'Welle: nicht festgelegt'}</span></div>`);
  if (ziel) {
    const pct = Math.min(100, Math.round((summe / ziel) * 100));
    zeilen.push(`<div class="zeile"><span>${summe.toLocaleString('de')} / ${ziel.toLocaleString('de')} Wörter</span><span class="muted">${pct} %</span></div>`,
      `<div class="fortschritt"><span style="width:${pct}%"></span></div>`);
  } else {
    zeilen.push(`<div class="zeile"><span>${summe.toLocaleString('de')} Wörter</span></div>`);
  }
  $('projekt-info').innerHTML = zeilen.join('');

  const datei = (path, mitWelle, label) => {
    const t = textOf(path);
    const n = findCritic(t).filter((it) => !it.block).length;
    const w = mitWelle ? dateiWelle(t) : null;
    const aktiv = S.file && S.file.path === path ? ' aktiv' : '';
    return `<button class="datei${aktiv}" data-path="${esc(path)}" title="${esc(path)}">
      <span class="name">${esc(label || fileTitle(path, t))}</span>
      ${n ? `<span class="badge vorschlag" title="${n} offene Vorschläge/Kommentare">${n}</span>` : ''}
      ${w ? `<span class="badge welle" title="Welle ${w} · ${esc(WELLEN[w].name)}">W${w}</span>` : ''}
      ${mitWelle ? `<span class="meta">${woerter(t)}</span>` : ''}
    </button>`;
  };
  const relNotiz = (path) => path.slice(`${p.dir}/notizen/`.length);
  $('dateien').innerHTML = `
    <div class="gruppe">
      <div class="gruppe-head"><span>Text</span><button data-neu="text" title="Neues Kapitel">+</button></div>
      ${p.text.map((x) => datei(x, true)).join('') || '<p class="leer">Noch keine Kapitel.</p>'}
    </div>
    <div class="gruppe">
      <div class="gruppe-head"><span>Notizen</span><button data-neu="notiz" title="Neue Notiz">+</button></div>
      ${p.notizen.map((x) => datei(x, false, relNotiz(x).includes('/') ? relNotiz(x) : '')).join('') || '<p class="leer">Noch keine Notizen.</p>'}
    </div>
    <div class="gruppe">
      <div class="gruppe-head"><span>Projekt</span></div>
      <button class="datei${S.file && isBriefing(S.file.path) ? ' aktiv' : ''}" data-path="${esc(p.dir)}/CLAUDE.md" title="Projekt-Briefing für Claude">
        <span class="name">Briefing (CLAUDE.md)</span></button>
    </div>`;
}

function renderHead() {
  const f = S.file;
  const sel = $('welle-select');
  if (!f) {
    $('doc-path').innerHTML = '';
    $('doc-welle').textContent = '';
    sel.hidden = true;
    return;
  }
  const rel = f.path.slice(`${S.p.dir}/`.length).split('/');
  $('doc-path').innerHTML = `<span class="muted">${esc(S.p.name)} / ${rel.slice(0, -1).map(esc).join(' / ')}${rel.length > 1 ? ' / ' : ''}</span>${esc(rel[rel.length - 1])}`;
  const text = S.editor.value;
  const w = effektiveWelle(f.path, text);
  $('doc-welle').textContent = w ? `Welle ${w} · ${WELLEN[w].name} — Claude: ${WELLEN[w].claude}` :
    isBriefing(f.path) ? 'Briefing: Claude liest diese Datei bei jedem Start.' : '';
  $('doc-welle').title = $('doc-welle').textContent;
  sel.hidden = isBriefing(f.path);
  const pw = projektWelle(S.p.claude);
  const opts = [`<option value="">Welle: wie Projekt${pw ? ` (${pw} · ${WELLEN[pw].name})` : ''}</option>`,
    ...Object.entries(WELLEN).map(([n, x]) => `<option value="${n}">Welle ${n} · ${esc(x.name)}</option>`)];
  if (sel.dataset.sig !== opts.join()) { sel.innerHTML = opts.join(''); sel.dataset.sig = opts.join(); }
  sel.value = String(dateiWelle(text) || '');
}

function renderSaveState() {
  const s = $('save-state');
  const f = S.file;
  s.classList.toggle('dirty', !!(f && f.dirty));
  s.textContent = !f ? '' : S.conflict ? 'Konflikt' : S.saving ? 'Speichert …' : f.dirty ? 'Ungespeichert' : DEMO ? 'Demo' : 'Gespeichert';
}

/* ---------- Panel ---------- */

function renderPanel() {
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('aktiv', t.dataset.tab === S.tab);
  const text = S.file ? S.editor.value : '';
  const items = S.file ? findCritic(text).filter((it) => !it.block) : [];
  $('count-vorschlaege').textContent = items.length || '';
  renderVorschlagSteuerung(items.length);
  const body = $('panel-body');
  if (S.tab === 'zitate') return renderZitate(body);
  if (!S.file) { body.innerHTML = '<p class="leer">Keine Datei geöffnet.</p>'; return; }
  if (S.tab === 'vorschlaege') return renderVorschlaege(body, items);
  renderGliederung(body, text);
}

/** Kopfleiste: Ansicht „Original / Mit Vorschlägen“ und Prüfmodus – nur, wenn es Vorschläge gibt. */
function renderVorschlagSteuerung(n) {
  const pruefen = S.editor?.modus === 'pruefen';
  $('v-steuerung').hidden = !S.file || (!n && !pruefen);
  for (const b of document.querySelectorAll('[data-ansicht]')) b.setAttribute('aria-pressed', String(b.dataset.ansicht === S.ansicht));
  const btn = $('btn-pruefen');
  btn.textContent = pruefen ? 'Prüfen beenden' : `Prüfen (${n})`;
  btn.classList.toggle('aktiv', pruefen);
}

function renderGliederung(body, text) {
  const heads = outline(text);
  if (!heads.length) {
    body.innerHTML = '<p class="leer">Keine Überschriften. Gliedere mit <code>#</code>, <code>##</code> … – Fragen als <code>## Frage: …?</code></p>';
    return;
  }
  const cur = S.editor.view.state.selection.main.head;
  let aktiv = -1;
  heads.forEach((h, i) => { if (h.from <= cur) aktiv = i; });
  const min = Math.min(...heads.map((h) => h.level));
  body.innerHTML = `<p class="panel-hint">Klicken springt hin. Ziehen ordnet Abschnitte um (innerhalb derselben Ebene).</p>` +
    heads.map((h, i) => `<div class="gl-item l${h.level - min + 1}${i === aktiv ? ' aktiv' : ''}" draggable="true" data-i="${i}"
      style="padding-left:${8 + (h.level - min) * 14}px"><span class="griff">⋮⋮</span>${h.frage ? '<span class="frage">?</span>' : ''}<span>${esc(h.title.replace(/^Frage\s*:\s*/i, ''))}</span></div>`).join('');

  let src = null;
  for (const node of body.querySelectorAll('.gl-item')) {
    const i = Number(node.dataset.i);
    node.addEventListener('click', () => S.editor.jumpTo(outline(S.editor.value)[i]?.from ?? 0));
    node.addEventListener('contextmenu', (e) => {
      if (e.shiftKey) return;
      e.preventDefault();
      const h = S.links.ueberschriften().filter((x) => x.path === S.file.path)[i];
      if (h) S.links.linkKopieren(h);
    });
    node.addEventListener('dragstart', (e) => { src = i; node.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
    node.addEventListener('dragend', () => { src = null; node.classList.remove('dragging'); clearDrop(); });
    node.addEventListener('dragover', (e) => {
      if (src == null || !canMove(outline(S.editor.value), src, i)) return;
      e.preventDefault();
      const r = node.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      clearDrop();
      node.classList.add(after ? 'drop-nach' : 'drop-vor');
    });
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      const after = node.classList.contains('drop-nach');
      clearDrop();
      if (src == null) return;
      const neu = moveSection(S.editor.value, src, i, after);
      if (neu !== S.editor.value) { S.editor.merge(neu); toast('Abschnitt verschoben (⌘Z macht es rückgängig).'); }
    });
  }
  function clearDrop() { for (const n of body.querySelectorAll('.drop-vor,.drop-nach')) n.classList.remove('drop-vor', 'drop-nach'); }
}

function renderVorschlaege(body, items) {
  if (!items.length) {
    body.innerHTML = '<p class="leer">Keine offenen Vorschläge oder Kommentare in dieser Datei.</p>';
    return;
  }
  body.innerHTML = `<p class="panel-hint">Klick auf eine unterstrichene Stelle öffnet den Vorschlag – den vorgeschlagenen Text kannst du dort vor dem Annehmen anpassen. <b>Prüfen</b> oben geht alle einzeln durch. Absichtlich ohne „alle annehmen“.</p>` +
    items.map((it, i) => {
      const inhalt = it.type === 'sub' ? `<span class="alt">${esc(it.oldText)}</span> → <span class="neu">${esc(it.newText)}</span>`
        : it.type === 'add' ? `<span class="neu">${esc(it.newText)}</span>`
          : it.type === 'del' ? `<span class="alt">${esc(it.oldText)}</span>`
            : it.type === 'mark' ? `„${esc(it.oldText)}“` : '';
      const kom = it.comment ? `<div class="kom">💬 ${esc(it.comment)}</div>` : '';
      const aktionen = ['add', 'del', 'sub'].includes(it.type)
        ? `<button class="ja" data-act="ja" data-i="${i}">✓ Annehmen</button><button class="nein" data-act="nein" data-i="${i}">✗ Ablehnen</button>`
        : `<button data-act="nein" data-i="${i}">Erledigt</button>`;
      return `<div class="karte" data-i="${i}">
        <div class="karte-kopf"><span class="art">${ARTEN[it.type]}</span><span>Zeile ${it.line}</span></div>
        ${inhalt ? `<div>${inhalt}</div>` : ''}${kom}
        <div class="karte-aktionen">${aktionen}</div></div>`;
    }).join('');
  body.onclick = (e) => {
    const b = e.target.closest('button[data-act]');
    const k = e.target.closest('.karte');
    if (!k) return;
    const it = items[Number(k.dataset.i)];
    if (b) { S.editor.resolve(it.from, b.dataset.act === 'ja'); renderPanel(); return; }
    S.editor.jumpTo(it.from);
  };
}

function renderZitate(body) {
  const z = S.p?.zitate || {};
  const codes = Object.keys(z);
  if (!codes.length) {
    body.onclick = null;
    body.innerHTML = `<p class="leer">Noch keine Markierungen geladen. Im Terminal im Schreib-Ordner
      <code>make zitate</code> ausführen (oder Claude bitten) – dann erscheinen hier alle Markierungen der
      Projekt-Sammlung mit ihrem Code.</p>`;
    return;
  }
  if (!body.querySelector('.filter')) {
    body.innerHTML = `<input class="filter" placeholder="Zitate filtern …" value="${esc(S.filter)}"><div class="zitat-liste"></div>`;
    body.querySelector('.filter').addEventListener('input', (e) => { S.filter = e.target.value; renderZitate(body); });
  }
  const benutzt = {};
  for (const path of S.p.text) for (const c of codesIn(textOf(path))) (benutzt[c.code] ??= new Set()).add(baseName(path).replace(/\.md$/, ''));
  const q = S.filter.trim().toLowerCase();
  const gruppen = new Map();
  for (const code of codes) {
    const a = z[code];
    if (q && !`${a.text} ${a.kommentar} ${a.kurz} ${a.citekey} ${code}`.toLowerCase().includes(q)) continue;
    if (!gruppen.has(a.citekey)) gruppen.set(a.citekey, []);
    gruppen.get(a.citekey).push([code, a]);
  }
  const html = [`<p class="panel-hint"><b>Beleg</b> setzt <code>((Code))</code> → (Autor, Jahr, S.) – steht der Cursor direkt
    hinter einem Beleg, kommt die Stelle dazu. <b>Autor im Satz</b> → Autor (Jahr, S.). <b>Wörtlich</b> → „Zitat“ (Autor Jahr, S.).
    ${S.p.zitateErzeugt ? `Stand: ${esc(S.p.zitateErzeugt.replace('T', ' '))} (<code>make zitate</code> aktualisiert).` : ''}</p>`];
  for (const [ck, liste] of gruppen) {
    html.push(`<div class="zitat-quelle">${esc(liste[0][1].kurz || ck)} <span class="muted">@${esc(ck)}</span></div>`);
    for (const [code, a] of liste) {
      const wo = benutzt[code] ? [...benutzt[code]].join(', ') : '';
      html.push(`<div class="karte">
        <div class="karte-kopf"><span><span class="farbpunkt" style="background:${esc(a.farbe || '#999')}"></span>S. ${esc(a.seite || '?')} · ${esc(a.farbname || '')}</span>
          <span>${wo ? `<span class="benutzt" title="im Text verwendet">✓ ${esc(wo)}</span>` : esc(code)}</span></div>
        ${a.text ? `<div class="zitat-text">„${esc(a.text)}“</div>` : ''}
        ${a.kommentar ? `<div class="kom">→ ${esc(a.kommentar)}</div>` : ''}
        <div class="karte-aktionen">
          <button data-code="${esc(code)}" data-art="beleg" ${S.file ? '' : 'disabled'}>Beleg</button>
          <button data-code="${esc(code)}" data-art="autor" ${S.file ? '' : 'disabled'}>Autor im Satz</button>
          <button data-code="${esc(code)}" data-art="woertlich" ${S.file ? '' : 'disabled'}>Wörtlich</button>
          <a href="${esc(a.link)}" title="Stelle in Zotero öffnen">Zotero ↗</a>
        </div></div>`);
    }
  }
  if (!gruppen.size) html.push('<p class="leer">Nichts gefunden.</p>');
  body.querySelector('.zitat-liste').innerHTML = html.join('');
  body.onclick = (e) => {
    const b = e.target.closest('button[data-code]');
    if (b && S.file) belegEinfuegen(b.dataset.code, b.dataset.art);
  };
}

/* ---------- Bedienung ---------- */

function updateThemeBtn() { $('btn-theme').textContent = `◐ ${THEMES[getTheme()]}`; }

function togglePanel() {
  const app = $('app');
  if (window.innerWidth <= 1100) app.classList.toggle('show-panel');
  else { app.classList.toggle('no-panel'); ls.set('panel', app.classList.contains('no-panel') ? 'aus' : 'an'); }
}
function toggleSide() {
  const app = $('app');
  app.classList.toggle('no-side');
  ls.set('side', app.classList.contains('no-side') ? 'aus' : 'an');
}

function wireUi() {
  $('btn-pick').addEventListener('click', pickFolder);
  $('btn-folder').addEventListener('click', async () => { if (await flush()) pickFolder(); });
  $('btn-theme').addEventListener('click', () => { nextTheme(); updateThemeBtn(); });
  $('btn-side').addEventListener('click', toggleSide);
  $('btn-panel').addEventListener('click', togglePanel);
  if (ls.get('side') === 'aus') $('app').classList.add('no-side');
  if (ls.get('panel') === 'aus') $('app').classList.add('no-panel');
  $('projekt-select').addEventListener('change', (e) => openProjekt(e.target.value));
  $('dateien').addEventListener('click', (e) => {
    const neu = e.target.closest('[data-neu]');
    if (neu) return neueDatei(neu.dataset.neu);
    const d = e.target.closest('.datei');
    if (d && (!S.file || d.dataset.path !== S.file.path)) openFile(d.dataset.path);
  });
  for (const t of document.querySelectorAll('.tab')) {
    t.addEventListener('click', () => { S.tab = t.dataset.tab; ls.set('tab', S.tab); $('panel-body').innerHTML = ''; renderPanel(); });
  }
  for (const b of document.querySelectorAll('[data-ansicht]')) {
    b.addEventListener('click', () => {
      S.ansicht = b.dataset.ansicht;
      ls.set('ansicht', S.ansicht);
      S.editor.ansicht(S.ansicht);
      renderPanel();
    });
  }
  $('btn-pruefen').addEventListener('click', () => {
    if (S.editor.modus === 'pruefen') S.editor.pruefen(false);
    else if (!S.editor.pruefen(true)) toast('Keine offenen Vorschläge in dieser Datei.');
    renderPanel();
  });
  $('editor').addEventListener('vorschlaege-hinweis', (e) => toast(e.detail));
  $('editor').addEventListener('vorschlaege-modus', (e) => {
    if (e.detail.fertig) toast('Alle Vorschläge dieser Datei erledigt.');
    renderPanel();
  });
  $('welle-select').addEventListener('change', (e) => {
    const n = Number(e.target.value) || null;
    S.editor.dispatch({ changes: welleChange(S.editor.value, n) });
    renderHead();
  });
  $('btn-perm').addEventListener('click', async () => {
    if (await fsx.permission(fsx.root, true)) { $('perm-bar').hidden = true; poll(true); }
  });
  $('btn-take-disk').addEventListener('click', () => {
    const r = S.conflict;
    hideConflict();
    if (!r || !S.file) return;
    S.file.saved = r.text;
    S.file.mtime = r.mtime;
    S.editor.merge(r.text);
    S.file.dirty = false;
    renderSaveState();
    toast('Version von der Platte geladen.');
  });
  $('btn-keep-mine').addEventListener('click', async () => {
    const r = S.conflict;
    hideConflict();
    if (!r || !S.file) return;
    S.file.saved = r.text;
    S.file.mtime = r.mtime;
    S.file.dirty = true;
    await save();
    toast('Deine Version wurde gespeichert.');
  });
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === '\\') { e.preventDefault(); toggleSide(); }
    else if (mod && e.key === '.') { e.preventDefault(); togglePanel(); }
    else if (mod && e.key === 's') { e.preventDefault(); save(); }
  });
  window.addEventListener('beforeunload', (e) => {
    if (S.file?.dirty) { save(); e.preventDefault(); e.returnValue = ''; }
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || DEMO && location.hostname === '') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./service-worker.js').catch(() => { /* lokal ohne https egal */ });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('Neue Version geladen – Seite neu laden, um sie zu nutzen.', 8000);
  });
}

// Nur im Demo-Modus: Zugriff für den automatischen Browser-Test (tests/browser.js, ?demo&selftest)
if (DEMO) window.__app = { S, save, poll, openFile, renderPanel, fsx };

boot().then(async () => {
  if (DEMO && new URLSearchParams(location.search).has('selftest')) (await import('./tests/browser.js')).run(window.__app);
});

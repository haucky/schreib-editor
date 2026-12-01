// Dateizugriff über die File System Access API (Chrome/Edge): ein Ordner-Handle für den Schreib-Ordner,
// in IndexedDB gemerkt. Pfade sind relativ zu diesem Ordner, z. B. "projekte/x/text/01-a.md".
// Rechteabfragen mit Zeitlimit (Chrome kann bei queryPermission hängen) – Muster aus „picker“.

const DB_NAME = 'schreib-editor';
const STUCK = 8000;

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  return dbPromise;
}
async function kv(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('kv', mode);
    const req = fn(t.objectStore('kv'));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  });
}

const withTimeout = (p, ms, fallback) => {
  let timer;
  return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(timer));
};

export const fsx = {
  root: null,
  demo: false,
  supported: typeof window !== 'undefined' && 'showDirectoryPicker' in window,

  /** Gemerkten Ordner laden (ohne Rechte anzufragen). */
  async restore() {
    try { return (await kv('readonly', (s) => s.get('root'))) || null; } catch { return null; }
  },

  /** Hat die Seite Schreibrechte? request = true fragt nach (nur nach Klick möglich). */
  async permission(handle, request = false) {
    const opts = { mode: 'readwrite' };
    let r = await withTimeout(handle.queryPermission(opts).catch(() => 'denied'), STUCK, 'stuck');
    if (r !== 'granted' && request) r = await withTimeout(handle.requestPermission(opts).catch(() => 'denied'), 60000, 'denied');
    return r === 'granted';
  },

  /** Ordner wählen lassen; muss einen Unterordner projekte/ haben. */
  async pick() {
    const handle = await window.showDirectoryPicker({ id: 'schreiben', mode: 'readwrite' });
    try { await handle.getDirectoryHandle('projekte'); } catch {
      throw new Error(`Im Ordner „${handle.name}“ gibt es keinen Unterordner „projekte“. Bitte den Schreib-Ordner selbst wählen (der, in dem CLAUDE.md und projekte/ liegen).`);
    }
    await kv('readwrite', (s) => s.put(handle, 'root'));
    return handle;
  },

  use(handle, demo = false) { this.root = handle; this.demo = demo; },

  async dir(path, create = false) {
    let d = this.root;
    for (const part of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
    return d;
  },

  async fileHandle(path, create = false) {
    const parts = path.split('/');
    const name = parts.pop();
    const d = await this.dir(parts.join('/'), create);
    return d.getFileHandle(name, { create });
  },

  /** { text, mtime } oder null, wenn es die Datei nicht gibt. */
  async read(path) {
    try {
      const f = await (await this.fileHandle(path)).getFile();
      return { text: await f.text(), mtime: f.lastModified };
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null;
      throw e;
    }
  },

  async mtime(path) {
    try { return (await (await this.fileHandle(path)).getFile()).lastModified; } catch { return null; }
  },

  /** Schreibt und liefert die neue Änderungszeit. */
  async write(path, text) {
    const h = await this.fileHandle(path, true);
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    return (await h.getFile()).lastModified;
  },

  async exists(path) {
    try { await this.fileHandle(path); return true; } catch { return false; }
  },

  /** Einträge eines Ordners [{ name, kind }] (versteckte ausgelassen); [] wenn es ihn nicht gibt. */
  async list(path) {
    let d;
    try { d = await this.dir(path); } catch { return []; }
    const out = [];
    for await (const [name, h] of d.entries()) if (!name.startsWith('.')) out.push({ name, kind: h.kind });
    return out.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  },

  /** Alle .md-Dateien unter path (rekursiv), als Pfade relativ zum Wurzelordner. */
  async listMd(path) {
    const out = [];
    for (const e of await this.list(path)) {
      const p = `${path}/${e.name}`;
      if (e.kind === 'directory') out.push(...await this.listMd(p));
      else if (e.name.toLowerCase().endsWith('.md')) out.push(p);
    }
    return out;
  },
};

/* ---------- Demo: Ordner im Speicher (zum Ausprobieren und für Tests) ---------- */

class MemFile {
  constructor(name, text) { this.kind = 'file'; this.name = name; this.text = text; this.t = Date.now(); }
  async getFile() { return new File([this.text], this.name, { lastModified: this.t }); }
  async createWritable() {
    const chunks = [];
    return { write: async (c) => { chunks.push(c); }, close: async () => { this.text = chunks.join(''); this.t = Date.now(); } };
  }
}

class MemDir {
  constructor(name) { this.kind = 'directory'; this.name = name; this.children = new Map(); }
  async *entries() { yield* this.children.entries(); }
  async getDirectoryHandle(name, { create } = {}) {
    let c = this.children.get(name);
    if (!c && create) this.children.set(name, (c = new MemDir(name)));
    if (!c) throw new DOMException('fehlt', 'NotFoundError');
    if (c.kind !== 'directory') throw new DOMException('keine Ordner', 'TypeMismatchError');
    return c;
  }
  async getFileHandle(name, { create } = {}) {
    let c = this.children.get(name);
    if (!c && create) this.children.set(name, (c = new MemFile(name, '')));
    if (!c) throw new DOMException('fehlt', 'NotFoundError');
    if (c.kind !== 'file') throw new DOMException('kein Datei', 'TypeMismatchError');
    return c;
  }
  async queryPermission() { return 'granted'; }
  async requestPermission() { return 'granted'; }
}

/** Baut einen Speicher-Ordner aus { "pfad/datei.md": "Inhalt" }. */
export async function memRoot(files) {
  const root = new MemDir('demo');
  for (const [path, text] of Object.entries(files)) {
    const parts = path.split('/');
    const name = parts.pop();
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
    d.children.set(name, new MemFile(name, text));
  }
  return root;
}

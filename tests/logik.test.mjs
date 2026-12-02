import assert from 'node:assert/strict';
const base = new URL('../', import.meta.url).href;
const { findCritic, resolveChange, rejectAll } = await import(base + 'critic.js');
const P = await import(base + 'projekt.js');

const t = 'Eine {~~Langzeitstudie~>Längsschnittstudie~~}{>>Fachbegriff?<<} mit {++neuen ++}Kursen {--sehr--} gut. {==Zusammenhalt==}{>>Bindung?<<} <!-- {++nicht++} --> {>>allein<<}';
const it = findCritic(t);
assert.deepEqual(it.map(i => i.type), ['sub', 'add', 'del', 'mark', 'comment']);
assert.equal(it[0].comment, 'Fachbegriff?');
assert.equal(it[3].comment, 'Bindung?');
const apply = (txt, ch) => txt.slice(0, ch.from) + ch.insert + txt.slice(ch.to);
assert.equal(apply(t, resolveChange(t, it[0], true)).startsWith('Eine Längsschnittstudie mit'), true);
assert.equal(apply(t, resolveChange(t, it[2], true)).includes('Kursen gut.'), true);   // Doppel-Leerzeichen entfernt
assert.equal(rejectAll('a {++b ++}c {--d--} e {~~f~>g~~}'), 'a c d e f');

const doc = '# A\n\nText a\n\n## Frage: Eins?\n\neins\n\n## Frage: Zwei?\n\nzwei\n\n# B\n\nb\n';
const h = P.outline(doc);
assert.deepEqual(h.map(x => [x.level, x.title, x.frage]), [[1,'A',false],[2,'Frage: Eins?',true],[2,'Frage: Zwei?',true],[1,'B',false]]);
const moved = P.moveSection(doc, 2, 1, false);
assert.ok(moved.indexOf('Zwei?') < moved.indexOf('Eins?'), moved);
assert.ok(moved.includes('zwei\n\n## Frage: Eins?\n\neins\n\n# B'), JSON.stringify(moved));
const moved2 = P.moveSection(doc, 0, 3, true);
assert.ok(moved2.startsWith('# B'), JSON.stringify(moved2));
assert.ok(moved2.includes('b\n\n# A\n'), JSON.stringify(moved2));
assert.equal(P.canMove(h, 1, 3), false);

assert.equal(P.dateiWelle('<!-- welle: 3 -->\n# X'), 3);
assert.equal(P.dateiWelle('# X'), null);
const c = P.welleChange('# X', 2); assert.equal(c.insert + '# X', '<!-- welle: 2 -->\n# X');
const c2 = P.welleChange('<!-- welle: 3 -->\n# X', null); assert.equal('<!-- welle: 3 -->\n# X'.slice(c2.to), '# X');
assert.equal(P.projektWelle('## Stand\n\nAktuelle Welle: 2 – Fragen\n'), 2);
assert.equal(P.projektWelle('- **Aktuelle Welle:** 3'), 3);
assert.equal(P.umfangWoerter('- Umfang: ca. 5 Seiten (Portfolio)'), 1500);
assert.equal(P.umfangWoerter('- Umfang: 12–15 Seiten'), 4500);
assert.equal(P.umfangWoerter('Umfang: 4.000 Wörter'), 4000);
assert.equal(P.woerter('Hallo <!-- weg --> Welt {++neu++} ((RIPPPAXD)) [@a, 1].'), 3);
assert.deepEqual(P.codesIn('x ((RIPPPAXD)) <!-- ((AAAAAAAA)) -->').map(c => c.code), ['RIPPPAXD']);
const bel = P.belegeIn('a ((AAAAAAAA)) b „((AAAAAAAA))“ c ((@AAAAAAAA)) d ((AAAAAAAA; BBBBBBBB)) e „((AAAAAAAA)) f');
assert.deepEqual(bel.map(b => b.form), ['indirekt', 'direkt', 'autor', 'indirekt', 'indirekt']);
const tx = 'a ((AAAAAAAA)) b „((AAAAAAAA))“ c ((@AAAAAAAA)) d ((AAAAAAAA; BBBBBBBB)) e „((AAAAAAAA)) f';
assert.equal(tx.slice(bel[1].from, bel[1].to), '„((AAAAAAAA))“');
assert.equal(tx.slice(bel[4].from, bel[4].to), '((AAAAAAAA))');   // einzelnes „ bleibt Text
const za = { citekey: 'pearce2015', seite: '1', autor: 'Pearce u. a.', jahr: '2015' };
const zb = { citekey: 'pearce2015', seite: '4', autor: 'Pearce u. a.', jahr: '2015' };
const zc = { citekey: 'daykin2018', seite: '', kurz: 'Daykin et al. 2018' };
assert.equal(P.belegText('indirekt', [za, zb, zc]), '(vgl. Pearce u. a. 2015, S. 1, 4; Daykin u. a. 2018)');
assert.equal(P.belegText('indirekt', [za], ''), '(Pearce u. a. 2015, S. 1)');
assert.equal(P.belegText('autor', [za]), 'Pearce u. a. (2015, S. 1)');
assert.equal(P.belegText('direkt', [za]), '(Pearce u. a. 2015, S. 1)');
assert.equal(P.ankerVon('# Hintergrund {#sec:hintergrund}'), 'sec:hintergrund');
assert.equal(P.ankerVon('## Frage: Was weiß man?'), 'frage-was-weiß-man');
assert.equal(P.findeAnker('x\n# Hintergrund {#sec:hintergrund}\n', 'sec:hintergrund'), 2);
assert.deepEqual([...P.bibKeys('@article{a1,\n x\n}\n@book{b2,\n}')], ['a1', 'b2']);
assert.equal(P.parseYamlFlat('titel: "A \\"B\\""\nabgabe: ""\n# x: y\n').titel, 'A "B"');
assert.equal(P.tageBis('2026-12-11', new Date(2026, 11, 1)), 10);
console.log('alle Tests ok');

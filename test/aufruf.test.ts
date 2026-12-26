/** Aufrufe, Hilfe, Vervollständigung und Texte */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { DEFAULT_PROXY } from 'werkbank/src/remote/types';
import type { PeerInfo } from 'werkbank/src/shared/types';
import kernDe from 'werkbank/src/shared/i18n/de/remote.json';
import kernEn from 'werkbank/src/shared/i18n/en/remote.json';
import { all, COMMANDS, flagsOf, helpFor, main, overview, parse, type Befehl } from '../src/cli/aufruf';
import { SETTINGS } from '../src/cli/befehle';
import { complete, script, SHELLS } from '../src/cli/ergaenzen';
import { argFor, askShare, find, findPeer, labelOf, shortId } from '../src/cli/freigabe';
import { io, setupIo, width } from '../src/cli/term';
import { Fehler } from '../src/fehler';
import { AREAS } from 'werkbank/src/shared/i18n';
import * as kernTables from 'werkbank/src/shared/i18n/de';
import einbauDe from '../einbau/texte/de.json';
import einbauEn from '../einbau/texte/en.json';
import { useLanguage } from '../src/sprache';
import { sag, tx, type Meldung } from '../src/texte';
import de from '../src/texte/de.json';
import en from '../src/texte/en.json';
import { untilUp, type EinbauStatus } from '../src/cli/service';

const every = (list: Befehl[] = all(), before: Befehl[] = []): Befehl[][] => list.flatMap((c) => [[...before, c], ...(c.subs ? every(c.subs, [...before, c]) : [])]);
const said = (f: () => unknown, cols = 80): string => { const out: string[] = [], was = io.ui; io.ui = { isTTY: false, columns: cols, rows: 24, write: (s: string) => { out.push(s); return true; } } as unknown as NodeJS.WriteStream; try { f(); } finally { io.ui = was; } return out.join(''); };
const wrong = (argv: string[], key: string, hint?: RegExp): void => { assert.throws(() => parse(argv), (e: unknown) => { assert.ok(e instanceof Fehler, String(e)); assert.equal((e.what as { k: string }).k, key); assert.equal(e.exit, 2); if (hint) assert.match(tx(e.hint!), hint); return true; }, argv.join(' ')); };

test('service: Solange der Prozess lebt, wird gewartet; lebt keiner mehr oder dauert es zu lange, ist Schluss', async () => {
  useLanguage('de');
  const run = async (upAfter: number, dies: number, most = 5000): Promise<string> => {
    const out: string[] = [], was = io.ui, start = Date.now(); let error = ''; io.ui = { isTTY: false, columns: 200, rows: 24, write: (s: string) => { out.push(s); return true; } } as unknown as NodeJS.WriteStream;
    try { await untilUp({ status: async () => ({ running: Date.now() - start < dies }) as EinbauStatus }, 7, async () => ({ pid: Date.now() - start < upAfter ? 7 : 8, working: 0, peers: 0 }), [200, most]); } catch (e) { error = (e as Fehler & { what: { k: string } }).what.k; } finally { io.ui = was; }
    return `${out.length ? 'wartet ' : ''}${error || 'da'}`;
  };
  assert.equal(await run(0, 1e9), 'da'); assert.equal(await run(900, 1e9), 'wartet da', 'langsam ist kein Fehler');
  assert.equal(await run(1e9, 0), 'service.notUp'); assert.equal(await run(1e9, 1e9, 700), 'wartet service.notUp');
});
test('Aufruf: Befehle, Schalter und Werte', () => {
  useLanguage('de');
  const p = parse(['share', 'Mein PC', '--projects', 'a,b', '--projects=c', '--level=work', '--json']);
  assert.deepEqual([p.path[0].name, p.args, p.flags.get('projects'), p.flags.get('level'), p.flags.has('json')], ['share', ['Mein PC'], 'a,b,c', 'work', true]);
  assert.deepEqual(parse(['logs', '-f', '-n', '20']).flags, new Map([['follow', ''], ['lines', '20']]));
  assert.deepEqual(parse(['project', 'add', 'x', '--name', 'Kasse']).path.map((c) => c.name), ['project', 'add']);
  assert.deepEqual(parse(['config', 'claude-args', '--dangerously-skip-permissions', '--model', 'opus']).args, ['claude-args', '--dangerously-skip-permissions', '--model', 'opus']);
  assert.deepEqual([...parse(['config', 'claude-args', '--reset']).flags.keys()], ['reset']);
  assert.deepEqual(parse(['rename', 'a', '--', '--b']).args, ['a', '--b']);
  assert.equal(parse(['help', 'pair']).help, true); assert.equal(parse(['--version']).path[0].name, 'version'); assert.deepEqual(parse(['join', '-']).args, ['-']);
  wrong(['stauts'], 'err.unknownCommand', /werkbank status/); wrong(['service', 'instal'], 'err.unknownCommand', /werkbank service install/); wrong(['xyzxyz'], 'err.unknownCommand', /werkbank help/);
  wrong(['pair', '--porjects', 'all'], 'err.unknownFlag', /--projects/); wrong(['pair', '--level'], 'err.flagValue'); wrong(['pair', '--level', '--json'], 'err.flagValue'); wrong(['pair', '--level', 'alles'], 'err.flagValues'); wrong(['pair', '--no-qr=1'], 'err.flagNoValue');
});

test('Hilfe: jeder Befehl, beide Sprachen, auch in einem schmalen Fenster', () => {
  for (const lang of ['de', 'en']) for (const cols of [80, 40]) {
    setupIo(); useLanguage(lang);
    for (const show of [overview, ...every().map((p) => () => helpFor(p))]) {
      const s = said(show, cols);
      assert.doesNotMatch(s, /\{\w+\}|\b(help|flag|args)\.\w/, s); assert.ok(s.trim().length > 40);
      for (const l of s.split('\n')) if (!/^ {2}werkbank |^werkbank /.test(l)) assert.ok(width(l) <= Math.max(cols, 34), `${cols}: ${l}`);
    }
  }
});
test('Hilfe und Befehle passen zueinander: jede Einstellung steht im Text', () => {
  for (const x of [de, en]) for (const s of SETTINGS) assert.ok(x.help.configLong.includes(s.key), s.key);
  assert.equal(new Set(all().map((c) => c.name)).size, COMMANDS.flatMap((g) => g.list).length);
  for (const p of every()) { const c = p[p.length - 1], names = flagsOf(c).flatMap((f) => [f.name, ...(f.short ? [f.short] : [])]); assert.equal(new Set(names).size, names.length, c.name); assert.ok(c.run || c.subs, c.name); }
});

test('Limits aus bleibt aus, auch wenn eine Verbindung zwischendurch gar nichts sieht', async () => {
  const o = { none: true, title: '' }, ask = (flags: Parameters<typeof askShare>[0], now: Awaited<ReturnType<typeof askShare>>) => askShare(flags, [], { ...o, now });
  const off = await ask({ limits: 'off' }, { projects: 'alle', ids: [], level: 'arbeiten' }); assert.deepEqual(off, { projects: 'alle', ids: [], level: 'arbeiten', limits: false });
  const none = await ask({ projects: 'none' }, off), again = await ask({ projects: 'all', level: 'view' }, none); assert.deepEqual([none.limits, again], [false, { projects: 'alle', ids: [], level: 'lesen', limits: false }]);
  assert.equal((await ask({ projects: 'all', level: 'view', limits: 'on' }, again)).limits, true);
});

test('Vervollständigung kennt Befehle, Schalter und Werte', async () => {
  useLanguage('de');
  const words = async (...a: string[]) => (await complete(a)).map((l) => l.split('\t')[0]);
  assert.deepEqual(await words('--cur=p'), ['pair', 'peers', 'projects', 'project']); assert.deepEqual(await words('--cur=', 'project'), ['add', 'hide', 'show']);
  assert.deepEqual(await words('--cur=--l', 'pair'), ['--level', '--limits', '--lang']); assert.deepEqual(await words('--cur=', 'pair', '--level'), ['view', 'work']);
  assert.deepEqual(await words('--cur=c', 'config'), ['connections', 'claude-path', 'claude-args']); assert.deepEqual(await words('--cur=', 'config', 'connections'), ['on', 'off']); assert.deepEqual(await words('--cur=', 'config', 'proxy'), []);
  assert.deepEqual(await words('--cur=', 'project', 'add'), []); assert.deepEqual(await words('--cur=', 'completion'), [...SHELLS]);
  for (const s of SHELLS) assert.match(script(s)!, /werkbank __complete/); assert.equal(script('tcsh'), undefined);
});

test('Namen: ganzer Name vor Anfang, Mehrdeutiges wird genannt', () => {
  const list = [{ id: 'abcdef123', name: 'PC' }, { id: 'xyz987654', name: 'PC Büro' }, { id: 'q', name: 'Handy' }], none = (w: string) => new Fehler(sag('peers.none', { name: w })), many = (w: string, names: string) => new Fehler(sag('peers.many', { name: w, names }));
  const f = (w: string) => find(w, list, none, many).name;
  assert.deepEqual([f('pc'), f('PC B'), f('han'), f('xyz987'), f('q')], ['PC', 'PC Büro', 'Handy', 'PC Büro', 'Handy']);
  assert.throws(() => find('p', list, none, many), /peers.many|PC/); assert.throws(() => f(''), /peers.none|gibt es/); assert.throws(() => f('abc'), Fehler);
});
test('Zwei Verbindungen mit demselben Namen: Meldung nennt Zustand und Kennung, und mit der Kennung geht jeder Befehl', () => {
  const at = Date.now() - 3 * 86_400_000, peer = (id: string, name: string, status: PeerInfo['status']): PeerInfo => ({ id, name, status, since: at - 1000, lastSeen: at } as PeerInfo);
  const list = [peer('k3f9ab2222', 'sdk_gphone64', 'verbunden'), peer('k3f9ab7777', 'SDK_gphone64', 'offline'), peer('q7m2xx1111', 'Laptop', 'verbunden')];
  assert.deepEqual(list.map((p) => shortId(p, list)), ['k3f9ab2', 'k3f9ab7', 'q7m2xx']); // sechs Zeichen träfen hier beide
  for (const p of list) assert.equal(findPeer(shortId(p, list), list), p);
  assert.deepEqual(list.map((p) => labelOf(p, list)), ['sdk_gphone64 (k3f9ab2)', 'SDK_gphone64 (k3f9ab7)', 'Laptop']);
  assert.deepEqual(list.map((p) => argFor(p, list)), ['k3f9ab2', 'k3f9ab7', 'Laptop']);
  for (const what of ['sdk_gphone64', 'sdk']) assert.throws(() => findPeer(what, list), (e: Fehler) => { const s = JSON.stringify([e.what, e.hint]); assert.match(s, /k3f9ab2.*k3f9ab7/); assert.doesNotMatch(s, /peers\.many|ganzen Namen/); return true; });
  assert.equal(findPeer('laptop', list), list[2]);
});

/* ---------------------------------------------------------------- Texte */

type Leaf = string | { one: string; other: string };
const flat = (o: object, p = ''): [string, Leaf][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'string' || 'other' in v ? [[p + k, v as Leaf]] : flat(v, `${p}${k}.`)) as [string, Leaf][]);
const holes = (s: string): string[] => [...s.matchAll(/\{(\w+)\}|`/g)].map((m) => m[1] ?? '`').sort();
test('Texte: beide Sprachen vollständig, gleiche Platzhalter, gleiche Befehle', () => {
  const a = new Map(flat(de)), b = new Map(flat(en));
  assert.deepEqual([...a.keys()], [...b.keys()]);
  for (const [k, v] of a) {
    const w = b.get(k)!;
    assert.equal(typeof v, typeof w, k);
    const [x, y] = [v, w].map((l) => (typeof l === 'string' ? l : l.other));
    assert.deepEqual(holes(x), holes(y), k);
    for (const l of [v, w]) if (typeof l !== 'string') { assert.ok(l.one && l.other, k); assert.match(l.other, /\{n\}/, k); }
    for (const s of [x, y]) { assert.ok(s.trim() === s && s, k); assert.doesNotMatch(s, /[–—]| - |\.\.\.|"/, k); }
    // Werte in <…> heißen je Sprache anders, der Befehl davor nicht
    const commands = (s: string) => [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/<[^>]*>/g, '<>')).sort();
    assert.deepEqual(commands(x), commands(y), k);
  }
});
test('Texte: jeder benutzte Schlüssel ist da und keiner überflüssig', () => {
  const src = path.join(__dirname, '../src'), code = (fs.readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
  const have = new Set(flat(de).map(([k]) => k).filter((k) => !k.startsWith('instead.')));
  const areas = Object.keys(de).join('|'), used = new Set([...code.matchAll(new RegExp(`'((?:${areas})\\.[\\w]+)'`, 'g'))].map((m) => m[1]));
  const built = (k: string): boolean => /^help\.service_|^config\.bad|^service\.\w+Done$/.test(k);
  assert.deepEqual([...used].filter((k) => !have.has(k)), []); assert.deepEqual([...have].filter((k) => !used.has(k) && !built(k)), []);
});
test('Texte: Befehle, zu denen sie raten, gibt es', () => {
  for (const [k, v] of [...flat(de), ...flat(en)]) for (const m of (typeof v === 'string' ? v : v.other).matchAll(/`werkbank ([^`]+)`/g)) {
    const argv = m[1].replace(/<[^>]+>/g, 'x').replace(/\{\w+\}/g, 'x').split(' ');
    assert.doesNotThrow(() => parse(argv), `${k}: ${m[0]}`);
  }
});
test('Die Warnung vor „arbeiten“ ist dieselbe wie in der Desktop-App', () => {
  const here = (s: string): string => s.replace('als dieser PC', 'als dieser Rechner').replace('as this PC', 'as this computer');
  assert.equal(de.share.workWarnWindows, here(kernDe.workWarn.win32)); assert.equal(en.share.workWarnWindows, here(kernEn.workWarn.win32));
  assert.equal(de.share.workWarn, here(kernDe.workWarn.win32).replace('Windows-Konto', 'Konto auf diesem Rechner')); assert.equal(en.share.workWarn, here(kernEn.workWarn.win32).replace('Windows account', 'account on this computer'));
});

const root = path.join(__dirname, '..'), core = path.resolve(root, process.env.WERKBANK_QUELLE ?? '../werkbank');
const sources = (dir: string): { file: string; text: string }[] => (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.startsWith('i18n')).map((f) => ({ file: path.join(dir, f), text: fs.readFileSync(path.join(dir, f), 'utf8') }));
const onSystem = <T,>(platform: NodeJS.Platform, f: () => T): T => { const was = Object.getOwnPropertyDescriptor(process, 'platform')!; Object.defineProperty(process, 'platform', { ...was, value: platform }); try { return f(); } finally { Object.defineProperty(process, 'platform', was); } };
const THIS_PC = /\bdiese[mnrs]? PCs?\b|\bthis PC\b/i;
test('Texte aus dem Kern sprechen auf Linux und macOS nie von Windows und nirgends von diesem PC', () => {
  // Was der Dienst davon zeigen kann, steht als Schlüssel in den Quellen, aus denen er gebaut ist.
  const text = ['kern', 'remote', 'shared'].flatMap((d) => sources(path.join(core, 'src', d))).map((x) => x.text).join('\n');
  const known = new Set(AREAS.flatMap((a) => Object.keys((kernTables as Record<string, object>)[a]).map((k) => `${a}.${k}`)));
  const used = new Set([...text.matchAll(/'([a-z]+\.\w+)'/g)].map((m) => m[1]).filter((k) => known.has(k)));
  assert.doesNotMatch(text, /`(?:main|remote|recorder)\.\w*\$\{/, 'Zusammengesetzte Schlüssel fände diese Suche nicht');
  for (const k of ['remote.errKeyUnreadable', 'remote.errNoVault', 'remote.relayUnreachable', 'remote.relayRefused', 'remote.relayCodeNeeded', 'main.parkedToast']) assert.ok(used.has(k), `${k} nicht gefunden: Die Suche greift nicht mehr`);
  const found: string[] = [];
  for (const lang of ['de', 'en']) { useLanguage(lang); for (const system of ['linux', 'darwin', 'win32'] as const) for (const k of used) for (const n of [1, 2]) { const s = onSystem(system, () => tx({ k, p: { n } } as Meldung)); if ((system !== 'win32' && /Windows/i.test(s)) || THIS_PC.test(s)) found.push(`${lang} ${system} ${k}: ${s}`); } }
  assert.deepEqual(found, []);
  for (const own of [de, en]) for (const k of Object.keys(own.instead)) assert.ok(used.has(k.replace(/^posix\./, '')), `${k} zeigt niemand mehr`);
});
test('Eigene Texte mit dem Wort Windows gibt es nur dort, wo Windows läuft oder gemeint ist', () => {
  // Unter WSL ist Windows gemeint. vault.dpapi steht im Tresor für Windows
  const meant = new Set(['einbau.wsl1Hilfe', 'einbau.wsl2Hilfe', 'vault.dpapi']), code = [...sources(path.join(root, 'src')), ...sources(path.join(root, 'einbau'))].filter((x) => !x.file.startsWith(path.join(root, 'einbau', 'windows'))).flatMap((x) => x.text.split('\n'));
  const found: string[] = [];
  for (const [k, v] of [...flat(de), ...flat(en), ...flat(einbauDe, 'einbau.'), ...flat(einbauEn, 'einbau.')]) {
    const s = typeof v === 'string' ? v : Object.values(v).join(' ');
    if (!k.startsWith('einbau.') && THIS_PC.test(s)) found.push(`${k}: ${s}`);
    if (!/Windows/i.test(s) || meant.has(k)) continue;
    // Eine Fassung für Windows, neben der es eine für die anderen gibt, oder jede Zeile, die den Text nimmt, fragt nach dem System
    if (k.startsWith('instead.') ? `posix.${k.slice(8)}` in de.instead : code.filter((l) => l.includes(`'${k}'`)).every((l) => /'win32'|\bwindows\b/.test(l))) continue;
    found.push(`${k}: ${s}`);
  }
  assert.deepEqual(found, []);
});
test('Die Tests kommen nicht über diesen Rechner hinaus', () => {
  // Die Vorgabe für den Proxy ist der echte. Die Sperre steht in nur-lokal.cjs
  const r = spawnSync(process.execPath, ['--require', path.join(__dirname, '../test/nur-lokal.cjs'), '-e', `require('node:https').get(${JSON.stringify(DEFAULT_PROXY.replace(/\/\/.*/, '//werkbank.invalid'))})`], { encoding: 'utf8' });
  assert.equal(r.status, 97, r.stderr); assert.match(r.stderr, /NACH AUSSEN: werkbank\.invalid/);
  assert.match(String(net.Socket.prototype.connect), /NACH AUSSEN/, 'gilt auch in diesem Prozess: npm test');
});
test('Unbekanntes im Aufruf endet mit 2, ohne etwas zu tun', async () => {
  await assert.rejects(main(['rename', 'nur-einer']), (e: unknown) => e instanceof Fehler && e.exit === 2);
  await assert.rejects(main(['peers', 'zuviel']), (e: unknown) => e instanceof Fehler && e.exit === 2);
});

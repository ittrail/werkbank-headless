/** Tresor, Rechte, Sperre, Protokoll, Papierkorb, Orte und Vorschau. Alles in eigenen Ordnern. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { allowed } from '../src/macos';
import { frist } from '../src/frist';
import { trash, xdgTrash } from '../src/papierkorb';
import { addressFor, dataDir, filesIn } from '../src/pfade';
import { describe, openLog, parse, redact } from '../src/protokoll';
import { ask } from '../src/pruefen';
import { fixCommand, isPrivate, openFiles, privateDir, strangers, writePrivate } from '../src/rechte';
import { lock, trouble } from '../src/sperre';
import { languages } from '../src/sprache';
import { sid } from '../src/windows';
import type { Text } from '../src/texte';
import { openVault } from '../src/tresor';
import { canThumb, measure, Thumbs } from '../src/vorschau';

const windows = process.platform === 'win32', posix = { skip: windows && 'nur Linux und macOS' };
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-dienst-')));
let n = 0;
const folder = (name = ''): string => { const d = path.join(base, `${++n}${name}`); fs.mkdirSync(d); return d; };
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

test('Tresor: hin und zurück, jedes Mal anders, verändert unlesbar', () => {
  const file = path.join(folder(), 'schluessel'), v = openVault(file), text = 'Geheimnis mit Umlaut ä und 😀', a = v.encrypt(text), b = v.encrypt(text);
  assert.ok(a && a !== b); assert.equal(v.decrypt(a), text); assert.equal(v.problem(), undefined);
  assert.doesNotMatch(a, /Geheimnis/); assert.ok(!Buffer.from(a.slice(3), 'base64').includes('Geheimnis'));
  assert.equal(openVault(file).decrypt(b), text); // auch der nächste Start liest es
  // Jedes Byte einzeln. Nur die Kennung des Anbieters im Kopf des Blobs (Byte 4 bis 19, immer dieselbe) sichert Windows nicht mit und liest sie auch nicht: Der Text bleibt dann, wie er war
  const raw = Buffer.from(a.slice(3), 'base64'), provider = 'd08c9ddf0115d1118c7a00c04fc297eb', unread = windows ? [4, 19] : [-1, -1]; if (windows) assert.equal(raw.toString('hex', 4, 20), provider);
  for (let at = 0; at < raw.length; at++) { const x = Buffer.from(raw); x[at] ^= 1; assert.equal(v.decrypt(a.slice(0, 3) + x.toString('base64')), at >= unread[0] && at <= unread[1] ? text : '', `Byte ${at}`); }
  for (const x of ['', 'k1:', 'w1:', 'k1:AAAA', 'v1:' + a.slice(3), text]) assert.equal(v.decrypt(x), '', x);
});

test('Tresor: ein lesbarer Schlüssel gilt nicht mehr, ein kaputter wird nicht ersetzt', posix, () => {
  const file = path.join(folder(), 'schluessel'), v = openVault(file), blob = v.encrypt('x');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.equal(fs.statSync(file).size, 32);
  fs.chmodSync(file, 0o640);
  assert.equal(v.encrypt('y'), ''); assert.equal(v.decrypt(blob), ''); assert.equal(v.problem()?.what.k, 'vault.open');
  spawnSync('/bin/sh', ['-c', String(v.problem()!.hint!.p!.command)]); // der Rat muss auch helfen
  assert.equal(v.decrypt(blob), 'x');
  const key = fs.readFileSync(file);
  fs.writeFileSync(file, key.subarray(0, 10));
  assert.equal(v.encrypt('y'), ''); assert.equal(v.problem()?.what.k, 'vault.broken'); assert.equal(fs.statSync(file).size, 10);
  fs.rmSync(file); fs.symlinkSync(path.join(path.dirname(file), 'woanders'), file); fs.writeFileSync(path.join(path.dirname(file), 'woanders'), key, { mode: 0o600 });
  assert.equal(v.encrypt('y'), '', 'eine Verknüpfung könnte überall hinzeigen');
});

test('Tresor: Lesen legt keinen Schlüssel an', posix, () => {
  const file = path.join(folder(), 'schluessel');
  assert.equal(openVault(file).decrypt('k1:' + Buffer.alloc(40).toString('base64')), ''); assert.ok(!fs.existsSync(file));
});

test('Rechte unter Windows: Wer steht in der Zugriffsliste?', () => {
  const me = 'S-1-5-21-1-2-3-1001';
  assert.deepEqual(strangers(`O:${me}D:P(A;OICI;FA;;;${me})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`, me), []);
  assert.deepEqual(strangers(`O:BAD:AI(A;ID;FA;;;SY)(A;ID;FA;;;${me})`, me), []);
  assert.deepEqual(strangers(`O:${me}D:P(A;;FA;;;${me})(A;;FR;;;BU)(A;;FR;;;WD)`, me), ['BU', 'WD']);
  assert.deepEqual(strangers(`O:S-1-5-21-1-2-3-1002D:P(A;;FA;;;${me})`, me), ['S-1-5-21-1-2-3-1002'], 'ein fremder Besitzer kann sich Rechte geben');
  assert.deepEqual(strangers(`O:${me}D:P(D;;FA;;;BU)(A;;FA;;;${me})`, me), [], 'ein Verbot erlaubt nichts');
  assert.deepEqual(strangers(`O:${me}D:P(A;OICIIO;FA;;;BU)(A;;FA;;;${me})`, me), [], 'gilt nur für Unterordner');
  for (const x of [`O:${me}`, `O:${me}D:NO_ACCESS_CONTROL`, '']) assert.deepEqual(strangers(x, me), ['*'], x);
  assert.deepEqual(strangers(`O:${me}D:P`, me), [], 'eine leere Liste lässt niemanden heran');
  assert.deepEqual(strangers(`O:BUD:AI(A;;FR;;;WD)(A;ID;FR;;;S-1-5-21-9-9-9-1001)(A;OICIID;FR;;;BU)`, me, true), ['WD'], 'Geerbtes und der Besitzer stehen nicht an der Datei selbst');
});

test('Dateien und Ordner sind nur für dieses Konto da', () => {
  const d = path.join(folder(), 'neu', 'daten');
  assert.ok(privateDir(d)); assert.ok(isPrivate(d));
  const f = path.join(d, 'geheim'); writePrivate(f, 'a'); writePrivate(f, 'bb');
  assert.equal(fs.readFileSync(f, 'utf8'), 'bb'); assert.ok(isPrivate(f)); assert.deepEqual(fs.readdirSync(d), ['geheim']);
  assert.throws(() => isPrivate(path.join(d, 'fehlt')));
});
test('Ein zu weiter Datenordner wird eng, eine Datei ist keiner', posix, () => {
  const d = folder(); fs.chmodSync(d, 0o755);
  assert.ok(!isPrivate(d)); assert.ok(privateDir(d)); assert.equal(fs.statSync(d).mode & 0o777, 0o700);
  const f = path.join(d, "mit ' Strich"); fs.writeFileSync(f, ''); fs.chmodSync(f, 0o666);
  assert.equal(privateDir(f), false);
  spawnSync('/bin/sh', ['-c', fixCommand(f)]); assert.ok(isPrivate(f));
});
test('macOS: Auch eine Zugriffsliste öffnet eine Datei. Ein Verbot, wie es jeder Heimordner hat, tut es nicht', { skip: process.platform !== 'darwin' && 'nur macOS' }, () => {
  const d = folder(), acl = (rule: string, at: string): void => { assert.equal(spawnSync('/bin/chmod', ['+a', rule, at]).status, 0); }, f = path.join(d, 'geheim'), g = path.join(d, 'neu'); fs.chmodSync(d, 0o700);
  acl('everyone deny delete', d); acl(`user:${os.userInfo().username} allow read`, d); assert.ok(isPrivate(d));
  fs.writeFileSync(f, 'x', { mode: 0o600 }); assert.ok(isPrivate(f)); acl('everyone allow read', f); assert.ok(!isPrivate(f));
  assert.match(fixCommand(f), /^chmod -N /); spawnSync('/bin/sh', ['-c', fixCommand(f)]); assert.ok(isPrivate(f));
  acl('everyone allow read,file_inherit,directory_inherit', d); assert.ok(!isPrivate(d));
  writePrivate(g, 'y'); assert.ok(isPrivate(g), 'geerbt wird nichts'); assert.ok(privateDir(d)); assert.ok(isPrivate(d));
  assert.deepEqual(allowed(`!#acl 1\nuser:F-1:erika:501:allow,inherited:read\nuser:F-2:max:502:allow:read\ngroup:A-C:everyone:12:deny:delete\nuser:F-3:::allow:read\n`, 501), ['max', 'F-3']);
});
test('Windows: Ein offener Ordner wird samt dem eng, was schon darin liegt, und der Rat gilt in beiden Shells', { skip: !windows && 'nur Windows' }, () => {
  const d = folder(), open = (...a: string[]): void => { assert.equal(spawnSync('icacls', a, { encoding: 'utf8' }).status, 0); }, own = path.join(d, 'eigene Liste.txt'), heir = path.join(d, 'erbt.txt'), deep = path.join(d, 'tiefer', 'erbt.txt');
  fs.mkdirSync(path.dirname(deep)); for (const f of [own, heir, deep]) fs.writeFileSync(f, 'x');
  open(own, '/grant', '*S-1-1-0:R'); open(d, '/grant', '*S-1-1-0:(OI)(CI)R'); for (const f of [d, own, heir, deep]) assert.ok(!isPrivate(f), f);
  assert.ok(privateDir(d)); for (const f of [d, own, heir, deep]) assert.ok(isPrivate(f), f);
  // Der Ordner ist zu, eine Datei darin steht trotzdem jemandem offen: Das fällt auf, und der nächste Start behebt es
  open(own, '/grant', '*S-1-5-32-545:R'); assert.ok(isPrivate(d)); assert.deepEqual(openFiles(d), [own]); assert.ok(privateDir(d)); assert.deepEqual(openFiles(d), []); assert.ok(isPrivate(own));
  for (const [shell, ...args] of [['cmd.exe', '/d', '/s', '/c'], ['powershell.exe', '-NoProfile', '-Command']]) for (const f of [d, own]) {
    open(f, '/grant', '*S-1-1-0:R', '*S-1-5-32-545:RX'); assert.ok(!isPrivate(f)); // Jeder und Benutzer
    const r = advise(shell, args, f); assert.ok(isPrivate(f), `${shell}: ${r}`);
  }
  // Reste gelöschter Konten: icacls lehnt sie ab. Geerbt stören sie nicht, an der Datei selbst braucht es einen anderen Rat
  const gone = 'S-1-5-21-1-2-3-1009', ps = (at: string, sddl: string): void => { const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$a = Get-Acl -LiteralPath '${at}'; $a.SetSecurityDescriptorSddlForm('${sddl}', 'Access'); (Get-Item -LiteralPath '${at}').SetAccessControl($a)`], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); }, parent = folder(), child = path.join(parent, 'daten');
  ps(own, `D:P(A;;FA;;;${sid()})(A;;FR;;;${gone})`); assert.ok(!isPrivate(own)); assert.match(fixCommand(own), /\/reset$/); const said = advise('cmd.exe', ['/d', '/s', '/c'], own); assert.ok(isPrivate(own), said);
  ps(parent, `D:P(A;OICI;FA;;;${sid()})(A;OICI;FR;;;${gone})`); fs.mkdirSync(child); assert.ok(!isPrivate(child)); assert.match(fixCommand(child), /\/inheritance:r/); const told = advise('cmd.exe', ['/d', '/s', '/c'], child); assert.ok(isPrivate(child), told);
});
/** Führt den Rat aus, wie ihn jemand in die Shell einfügt */
const advise = (shell: string, args: string[], f: string): string => { const r = spawnSync(shell, [...args, shell === 'cmd.exe' ? `"${fixCommand(f)}"` : fixCommand(f)], { encoding: 'utf8', windowsVerbatimArguments: shell === 'cmd.exe' }); return `${r.stdout}${r.stderr}`; };

test('Windows: Auch ein claude.cmd in einem Ordner mit Leerzeichen, & und Klammern antwortet', { skip: !windows && 'nur Windows' }, async () => {
  const f = path.join(folder(' Erika & Co (alt)'), 'claude.cmd'); fs.writeFileSync(f, '@echo 2.1.352 %1 %2\r\n');
  assert.deepEqual(await ask(f, ['auth', 'status']), { code: 0, out: '2.1.352 auth status\r\n', late: false });
});
test('Fristen: Was der Prozess selbst stillsteht, zählt nicht', async () => {
  const at = Date.now(); let late = 0; const stop = frist(600, () => { late = Date.now() - at; });
  await new Promise((r) => setTimeout(r, 50)); for (const end = Date.now() + 1500; Date.now() < end;); // so steht er, solange Windows ein Programm startet
  await new Promise((r) => setTimeout(r, 30)); assert.equal(late, 0, 'gleich nach dem Stillstand ist noch Zeit für die Antwort, die schon wartet');
  await new Promise((r) => setTimeout(r, 900)); assert.ok(late > 1500, String(late)); stop();
  let never = 0; frist(100, () => never++)(); await new Promise((r) => setTimeout(r, 300)); assert.equal(never, 0);
});
test('Sperre: ein zweiter Prozess kommt nicht hinein, nach einem Absturz schon', async () => {
  const file = path.join(folder(), 'dienst.sperre'), code = `const l=require(${JSON.stringify(path.join(__dirname, 'sperre.js'))}).lock(${JSON.stringify(file)});process.stdout.write(l?'frei':'belegt');setInterval(()=>{},1e3)`;
  const start = async (): Promise<{ said: string; kill(): Promise<void> }> => { const p = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }), said = await new Promise<string>((r) => p.stdout.once('data', (d) => r(String(d)))); return { said, kill: () => new Promise((r) => { p.once('exit', () => r()); p.kill('SIGKILL'); }) }; };
  const a = await start(); assert.equal(a.said, 'frei');
  assert.equal(lock(file), undefined);
  await a.kill();
  const mine = lock(file); assert.ok(mine);
  const b = await start(); assert.equal(b.said, 'belegt'); await b.kill();
  mine(); const again = lock(file); assert.ok(again); again();
});
test('Kann das Dateisystem keine Sperren, heißt das nicht, dass schon ein Dienst läuft', posix, () => {
  const no = os.constants.errno, seen = (n: number) => { const e = trouble('/x', n); return e && [String((e.what as Text).p!.code).replace('EOPNOTSUPP', 'ENOTSUP'), e.exit]; }; // unter Linux hat die Nummer zwei Namen
  assert.equal(seen(no.EAGAIN), undefined); assert.deepEqual(seen(no.ENOTSUP), ['ENOTSUP', 4]); assert.deepEqual(seen(no.ENOLCK), ['ENOLCK', 1]);
});

test('Protokoll: Links, Schlüssel und Pfade kommen nicht hinein', () => {
  const link = 'https://proxy.example.com/koppeln/#1abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_0123456789', cases: [string, string][] = [
    [`Fehler bei ${link} im Dienst`, 'Fehler bei https://proxy.example.com im Dienst'],
    ['werkbank://koppeln/proxy.example.com/#geheim', 'werkbank:…'],
    ["ENOENT: no such file or directory, open '/Users/erika/Projekte/Geheime Sache/plan.md'", 'ENOENT: no such file or directory, open <Pfad>'],
    ["EPERM: operation not permitted, rename 'C:\\Users\\Erika\\x y.json' -> 'D:\\z'", 'EPERM: operation not permitted, rename <Pfad> -> <Pfad>'],
    ['    at f (/home/erika/projekt/a.js:12:3)', '    at f (<Pfad>:12:3)'],
    ['Schlüssel 0123456789abcdef0123456789abcdef0123456789abcdef', 'Schlüssel <…>'],
    ['-----BEGIN PRIVATE KEY-----\nMIGH\n-----END PRIVATE KEY-----', '<Schlüssel>'],
    ['Proxy erreicht', 'Proxy erreicht'], ['a/b und 3/4 bleiben', 'a/b und 3/4 bleiben'],
  ];
  for (const [text, want] of cases) assert.equal(redact(text, '/opt/werkbank/dist'), want);
  assert.equal(redact('    at run (/opt/werkbank/dist/dienst.js:10:5)', '/opt/werkbank/dist').includes('dienst.js:10:5'), true);
});
test('Protokoll: Heim-, Daten- und Projektordner verschwinden auch mitten im Satz, mit allem, was darin liegt', () => {
  const known = ["/srv/Erika's Rezepte (alt)", '/srv/Erika'], clean = (s: string): string => redact(s, '/opt/werkbank/dist', known);
  for (const [text, want] of [
    ["In /srv/Erika's Rezepte (alt) fehlt etwas", 'In <Pfad> fehlt etwas'], ["Datei /srv/Erika's Rezepte (alt)/Neuer Ordner/plan.md ist weg", 'Datei <Pfad> ist weg'], ["{ dir: \"/srv/Erika's Rezepte (alt)/x\", n: 1 }", '{ dir: <Pfad>, n: 1 }'],
    ['/srv/Erika und /srv/Erikas Sachen/x', '<Pfad> und <Pfad>'], [`${path.join(os.homedir(), 'geheim')} nicht da`, '<Pfad> nicht da'], ['a/b und 3/4 bleiben', 'a/b und 3/4 bleiben'],
  ]) assert.equal(clean(text), want);
});
test('Protokoll: Pfade von Windows, in jeder Schreibweise und auch ohne Anführungszeichen', () => {
  const dir = 'C:\\Users\\Erika Muster\\AppData\\Local\\Programs\\werkbank-dienst\\dist';
  for (const [text, want] of [
    ['    at f (C:\\Users\\Erika Muster\\x y\\a.js:1:2)', '    at f (<Pfad>:1:2)'], ['    at async file:///C:/Users/Erika%20Muster/a.js:1:2', '    at async <Pfad>:1:2'], ['import file:///C:/Users/Erika%20Muster/a.js fehlt', 'import <Pfad> fehlt'],
    ['Datei D:\\Kunden\\Neue Sache (alt)\\plan.md ist weg', 'Datei <Pfad> ist weg'], ['Datei D:/Kunden/Neue Sache (alt)/plan.md ist weg', 'Datei <Pfad> ist weg'], ['Datei \\\\?\\D:\\Neue Sache\\plan.md ist weg', 'Datei <Pfad> ist weg'],
    ['Ordner C:\\Users\\ERIKAM~1\\AppData', 'Ordner <Pfad>'], ['Ordner \\\\server\\Neue Freigabe\\Huber\\a.txt ist weg', 'Ordner <Pfad> ist weg'], ['von C:\\a b\\c nach D:\\d e\\f', 'von <Pfad> nach <Pfad>'], ['{"dir":"C:\\\\Users\\\\Erika Muster"}', '{"dir":<Pfad>}'],
    ['    at node:internal/main/run_main_module:36:49', '    at node:internal/main/run_main_module:36:49'],
  ]) assert.equal(redact(text, dir), want);
  if (!windows) return;
  // Hier nimmt das System beide Schrägstriche und jede Groß- und Kleinschreibung. Eigene Programmdateien bleiben auch dann beim Namen
  for (const own of [dir, dir.replaceAll('\\', '/'), dir.replace('C:', 'c:'), 'file:///' + dir.replaceAll('\\', '/').replaceAll(' ', '%20')]) assert.equal(redact(`    at run (${own}/dienst.js:10:5)`, dir), '    at run (dienst.js:10:5)');
  for (const at of ['D:\\Kunden (geheim)\\Huber', 'd:/kunden (geheim)/Huber', 'D:\\\\Kunden (geheim)\\\\Huber', 'D:\\Kunden (geheim)']) assert.equal(redact(`In ${at} fehlt etwas`, dir, ['D:\\Kunden (geheim)']), 'In <Pfad> fehlt etwas');
});
test('Protokoll: Ordner mit Leerzeichen, Apostroph und Klammer verschwinden ganz, bei Fehlern, wie Node sie wirklich meldet', async () => {
  const dir = path.join(folder(), 'Erika Muster'), sache = path.join(dir, "Erika's Rezepte (alt)"), caught = (f: () => unknown): unknown => { try { f(); } catch (e) { return e; } return undefined; }; fs.mkdirSync(sache, { recursive: true });
  const missing = await new Promise((r) => { spawn(path.join(dir, 'claude')).once('error', r); }), left: string[] = [];
  const module = path.join(dir, 'modul.js'); fs.writeFileSync(module, 'module.exports = () => { throw new Error("x"); };');
  for (const [what, e] of [
    ['Programm fehlt', missing], ['Datei fehlt', caught(() => fs.readFileSync(path.join(sache, 'plan.md')))], ['Umbenennen', caught(() => fs.renameSync(path.join(sache, 'a'), path.join(sache, 'b')))],
    ['Stapel eines Moduls', caught(() => require(module)())], ['JSON', caught(() => JSON.parse('Rezepte von Muster'))],
  ] as const) { const line = redact(describe([e])); if (/Muster|Rezepte/.test(line)) left.push(`${what}: ${line.split('\n').find((l) => /Muster|Rezepte/.test(l))!.trim()}`); }
  assert.deepEqual(left, []);
});
test('Protokoll: bleibt klein, ist nur für dieses Konto da und liest sich zurück', () => {
  const file = path.join(folder(), 'protokoll.log'), said: string[] = [], log = openLog(file, (l, x) => said.push(l + x));
  log.write('info', 'eins'); log.write('error', 'zwei\nmit zweiter Zeile');
  assert.deepEqual(parse(fs.readFileSync(file, 'utf8')).map((e) => [e.level, e.text]), [['info', 'eins'], ['error', 'zwei\nmit zweiter Zeile']]);
  assert.deepEqual(said, ['infoeins', 'errorzwei\n    mit zweiter Zeile']); assert.ok(isPrivate(file));
  const long = 'x y '.repeat(2000);
  for (let i = 0; i < 700; i++) log.write('info', long);
  log.close();
  assert.ok(fs.statSync(file).size < 1_010_000); assert.ok(fs.statSync(file + '.alt').size < 1_010_000); assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['protokoll.log', 'protokoll.log.alt']);
  assert.match(describe(['Ging schief:', new TypeError('x'), { a: 1 }]), /^Ging schief: TypeError: x\n[\s\S]*\{ a: 1 \}$/);
});

test('Papierkorb nach der freedesktop-Vorgabe', async () => {
  const d = folder(), trashDir = path.join(d, 'Trash'), name = 'Plan ä%.txt';
  for (const x of ['a', 'b']) { fs.writeFileSync(path.join(d, name), x); await xdgTrash(path.join(d, name), trashDir); }
  fs.mkdirSync(path.join(d, 'Ordner')); fs.writeFileSync(path.join(d, 'Ordner', 'x'), ''); await xdgTrash(path.join(d, 'Ordner'), trashDir);
  assert.deepEqual(fs.readdirSync(path.join(trashDir, 'files')).sort(), ['Ordner', 'Plan ä% 2.txt', name].sort());
  assert.deepEqual(fs.readdirSync(path.join(trashDir, 'info')).sort(), ['Ordner.trashinfo', 'Plan ä% 2.txt.trashinfo', name + '.trashinfo'].sort());
  const info = fs.readFileSync(path.join(trashDir, 'info', name + '.trashinfo'), 'utf8');
  assert.match(info, /^\[Trash Info\]\nPath=.*Plan%20%C3%A4%25\.txt\nDeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\n$/);
  assert.equal(fs.readFileSync(path.join(trashDir, 'files', name), 'utf8'), 'a');
  await assert.rejects(xdgTrash(path.join(d, 'fehlt'), trashDir)); assert.ok(!fs.existsSync(path.join(trashDir, 'info', 'fehlt.trashinfo')));
});
test('Papierkorb: Was nicht hineingeht, liegt im Datenordner statt weg zu sein', { skip: process.platform !== 'linux' && 'nur Linux' }, async () => {
  const d = folder(), f = path.join(d, 'wichtig.txt'); fs.writeFileSync(f, 'x');
  const was = process.env.XDG_DATA_HOME; process.env.XDG_DATA_HOME = '/proc/geht-nicht';
  try { await trash(f, d); } finally { if (was === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = was; }
  assert.ok(!fs.existsSync(f)); assert.equal(fs.readFileSync(path.join(d, 'Papierkorb', 'wichtig.txt'), 'utf8'), 'x');
  await trash(path.join(d, 'gibt es nicht'), d);
});

test('Orte: eigener Datenordner und eine Adresse, die in jedem Ordner passt', () => {
  assert.equal(dataDir({ WERKBANK_DATA: path.join(base, 'x') }), path.join(base, 'x'));
  if (!windows) { assert.equal(dataDir({ XDG_DATA_HOME: '/srv/daten' }), '/srv/daten/werkbank'); assert.equal(dataDir({ XDG_DATA_HOME: 'relativ' }), path.join(os.homedir(), '.local/share/werkbank')); }
  const deep = path.join(base, 'tief'.repeat(40)), a = addressFor(deep), b = addressFor(path.join(base, 'kurz'));
  if (windows) assert.match(a.address, /^\\\\\.\\pipe\\werkbank-[0-9a-f]{24}$/);
  else { assert.ok(Buffer.byteLength(a.address) <= 103, a.address); assert.ok(a.own); if (Buffer.byteLength(base) < 80) assert.equal(b.address, filesIn(path.join(base, 'kurz')).token.replace('token', 'sock')); }
  assert.notEqual(addressFor(deep + 'x').address, a.address);
});

test('Sprache des Systems aus der Umgebung', () => {
  assert.equal(languages({ LANG: 'de_AT.UTF-8' })[0], 'de-AT');
  assert.deepEqual(languages({ LANG: 'en_GB.UTF-8', LANGUAGE: 'de_DE:en' }).slice(0, 3), ['de-DE', 'en', 'en-GB']);
  assert.ok(!languages({ LANG: 'C.UTF-8' }).includes('C')); assert.ok(languages({}).length);
});

/* Ein PNG aus dem Nichts: ein Farbverlauf mit durchsichtiger Hälfte */
function png(w: number, h: number): Buffer {
  const { deflateSync, crc32 } = require('node:zlib') as typeof import('node:zlib'), raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([200, 30, 30, x < w / 2 ? 255 : 0], y * (1 + w * 4) + 1 + x * 4);
  const chunk = (type: string, d: Buffer): Buffer => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), d]); len.writeUInt32BE(d.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 6], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
test('Vorschau: verkleinert, legt Durchsichtiges auf Weiß und weist Unsinn ab', async () => {
  const t = new Thumbs(path.join(__dirname, 'vorschau-thread.js')), big = png(800, 400), file = path.join(folder(), 'bild.png');
  fs.writeFileSync(file, big); assert.deepEqual(['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'pdf', ''].filter(canThumb), ['png', 'jpg', 'jpeg', 'webp']);
  try {
    const j = await t.make(file, 200); assert.ok(j);
    assert.deepEqual(measure(j), { kind: 'jpeg', width: 200, height: 100 });
    const small = await t.make(j, 50); assert.deepEqual(measure(small!), { kind: 'jpeg', width: 50, height: 25 }); // JPEG hinein geht auch
    assert.deepEqual(measure((await t.make(png(10, 10), 200))!), { kind: 'jpeg', width: 10, height: 10 }, 'vergrößert wird nicht');
    const bomb = Buffer.from(big); bomb.writeUInt32BE(60_000, 16); bomb.writeUInt32BE(60_000, 20);
    const broken = Buffer.concat([big.subarray(0, 60), Buffer.alloc(500, 7)]);
    for (const x of [bomb, broken, Buffer.from('GIF89a'), Buffer.alloc(0), path.join(base, 'fehlt.png')]) assert.equal(await t.make(x, 200), undefined);
    assert.ok(await t.make(file, 20), 'nach einem kaputten Bild geht es weiter');
  } finally { t.end(); }
});

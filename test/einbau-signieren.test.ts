/** Signieren vor dem Packen, mit nachgestelltem signtool: Eine echte Signatur kostet Kontingent und braucht den Zugang der Firma. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { hasSignature, signed } from '../scripts/paket/signieren.mjs';

/** Der kleinste Kopf eines Programms für Windows x64, mit oder ohne Eintrag in der Tabelle der Zertifikate */
function program(withSignature = false, plus = true): Buffer {
  const d = Buffer.alloc(0x400); d.write('MZ', 'latin1'); d.writeUInt32LE(0x80, 0x3c); d.write('PE\0\0', 0x80, 'latin1'); d.writeUInt16LE(plus ? 0x20b : 0x10b, 0x98);
  if (withSignature) mark(d); return d;
}
function mark(d: Buffer): void { const at = 0x98 + (d.readUInt16LE(0x98) === 0x20b ? 112 : 96) + 32; d.writeUInt32LE(0x300, at); d.writeUInt32LE(0x100, at + 4); }
const entry = (path: string, data: Buffer | string) => ({ path, mode: 0o644, data: Buffer.from(data) });
const pack = () => [entry('node/node.exe', program(true)), entry('einbau/Dienst.exe', program()), entry('pty.node', program()), entry('install.ps1', '\ufeff"gut"\r\n'), entry('bin/werkbank.cmd', '@echo off'), entry('dist/dienst.js', 'MZ'), entry('leer.dll', '')];
const azure = { AZURE_TENANT_ID: 'mandant', AZURE_CLIENT_ID: 'programm', AZURE_CLIENT_SECRET: 'sehr-geheim' }, env = { WERKBANK_SIGNTOOL: 'signtool.exe', WERKBANK_SIGNIERBIBLIOTHEK: 'dlib.dll', WERKBANK_SIGNIERENDPUNKT: 'https://signieren.example', WERKBANK_SIGNIERKONTO: 'konto', WERKBANK_SIGNIERPROFIL: 'profil' };

test('Signatur erkennen: Programme mit 32 und 64 Bit, Skripte, und was sich nicht signieren lässt', () => {
  for (const plus of [true, false]) { assert.equal(hasSignature('a.exe', program(true, plus)), true); assert.equal(hasSignature('A.NODE', program(false, plus)), false); }
  assert.equal(hasSignature('a.ps1', Buffer.from('"x"\r\n# SIG # Begin signature block\r\n')), true); assert.equal(hasSignature('a.ps1', Buffer.from('"x"')), false);
  for (const [name, data] of [['a.js', program()], ['a.dll', Buffer.from('MZ')], ['a.cmd', Buffer.from('x')]] as const) assert.equal(hasSignature(name, data), undefined, name);
});

test('Windows ohne Zugang: nichts ändert sich, und da steht, was dran wäre', () => {
  const said: string[] = [], all = pack();
  assert.equal(signed('win32', all, 'paket', { azure: {}, env, log: (l) => said.push(l), run: () => assert.fail('darf nichts aufrufen') }), all);
  assert.match(said.join('\n'), /3 Dateien:\n {2}einbau\/Dienst\.exe\n {2}pty\.node\n {2}install\.ps1$/);
});

test('Windows mit Zugang: nur was keine Signatur hat, in einem Aufruf, und das Geheimnis steht in keinem Argument und keiner Datei', () => {
  const calls: string[][] = [], all = pack(); let account = '';
  const done = signed('win32', all, 'paket', { azure, env, log: () => {}, run: (_file, args, given) => {
    calls.push(args);
    if (args[0] === 'sign') {
      account = fs.readFileSync(args[args.indexOf('/dmdf') + 1]!, 'utf8'); assert.equal(given.AZURE_CLIENT_SECRET, azure.AZURE_CLIENT_SECRET);
      for (const f of args.slice(args.indexOf('/dmdf') + 2)) { const d = fs.readFileSync(f); if (f.endsWith('.ps1')) fs.appendFileSync(f, '# SIG # Begin signature block\r\n'); else { mark(d); fs.writeFileSync(f, d); } }
    } else assert.equal(given.AZURE_CLIENT_SECRET, undefined);
    return '';
  } });
  assert.deepEqual(calls.map((c) => [c[0], c.filter((a) => /Dienst\.exe$|pty\.node$|install\.ps1$|node\.exe$|\.cmd$/.test(a)).length]), [['sign', 3], ['verify', 3]]);
  assert.ok(!calls.flat().join(' ').includes(azure.AZURE_CLIENT_SECRET) && !account.includes(azure.AZURE_CLIENT_SECRET)); assert.match(account, /^\{"Endpoint":"https:\/\/signieren\.example","CodeSigningAccountName":"konto","CertificateProfileName":"profil",/);
  assert.deepEqual(done.map((e) => e.path), all.map((e) => e.path));
  assert.deepEqual(done.map((e) => hasSignature(e.path, e.data!)), [true, true, true, true, undefined, undefined, undefined]);
  // Der Hersteller hat node schon signiert: Zeichen für Zeichen dieselbe Datei
  assert.equal(done[0], all[0]);
});

test('Halber Zugang, ein Signieren ohne Wirkung und ein Fehler von signtool halten den Bau an', () => {
  const quiet = { env, log: () => {} };
  assert.throws(() => signed('win32', pack(), 'p', { ...quiet, azure: { AZURE_TENANT_ID: 'x' } }), /AZURE_CLIENT_ID und AZURE_CLIENT_SECRET/);
  assert.throws(() => signed('win32', pack(), 'p', { ...quiet, azure, env: { WERKBANK_SIGNTOOL: 'signtool.exe' } }), /WERKBANK_SIGNIERENDPUNKT und WERKBANK_SIGNIERKONTO und WERKBANK_SIGNIERPROFIL und WERKBANK_SIGNIERBIBLIOTHEK/);
  assert.throws(() => signed('win32', pack(), 'p', { ...quiet, azure, run: () => '' }), /keine Signatur/);
  // Der eigene Aufruf, mit Node an der Stelle von signtool: Es kennt „sign“ nicht und meldet einen Fehler
  assert.throws(() => signed('win32', pack(), 'p', { ...quiet, azure, env: { ...env, WERKBANK_SIGNTOOL: process.execPath } }), (e: Error) => !e.message.includes(azure.AZURE_CLIENT_SECRET) && /sign/.test(e.message));
});

test('macOS mit Ordner: Nur die Programme kommen von der Platte zurück, und das Skript sieht das ganze Paket mit seinen Rechten', { skip: process.platform !== 'darwin' && 'nur macOS: Anderswo gibt es kein codesign' }, () => {
  const head = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]), all = [{ ...entry('node/bin/node', head), mode: 0o755 }, entry('install.sh', '#!/bin/sh')];
  const done = signed('darwin', all, 'paket', { env: { WERKBANK_SIGNATUR: '/x' }, log: () => {}, run: (_file, [script, dir]) => {
    assert.match(script!, /signieren-mac\.sh$/); assert.equal(fs.statSync(`${dir}/node/bin/node`).mode & 0o777, 0o755);
    for (const f of ['node/bin/node', 'install.sh']) fs.appendFileSync(`${dir}/${f}`, '+'); return '';
  } });
  assert.equal(done[0]!.data!.length, 9); assert.equal(done[0]!.mode, 0o755); assert.equal(done[1], all[1]);
});

test('macOS ohne Ordner für die Signatur, und Linux: nichts ändert sich', () => {
  const said: string[] = [], bin = entry('pty.node', Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0])), all = [bin, entry('install.sh', '#!/bin/sh')];
  assert.equal(signed('darwin', all, 'p', { env: {}, log: (l) => said.push(l) }), all); assert.match(said.join(), /1 Dateien:\n {2}pty\.node$/);
  assert.equal(signed('linux', all, 'p', { env: { WERKBANK_SIGNATUR: '/x' } }), all);
});

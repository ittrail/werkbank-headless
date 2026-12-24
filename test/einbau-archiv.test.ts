/** Die selbst geschriebenen Archive: gelesen von den Werkzeugen, die auch beim Benutzer auspacken. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deb, TAR, tar, targz, zip } from '../scripts/paket/archiv.mjs';

const long = `paket/${'langer-ordner/'.repeat(8)}datei.txt`, big = Buffer.alloc(70_000, 'Ä');
const entries = [{ path: 'paket', mode: 0o755 }, { path: 'paket/leer', mode: 0o644, data: Buffer.alloc(0) }, { path: long, mode: 0o644, data: big }, { path: 'paket/start', mode: 0o755, data: Buffer.from('#!/bin/sh\necho gut\n') }];
const at = 1_766_000_000;
function unpacked(name: string, data: Buffer, check: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-archiv-'));
  try { fs.writeFileSync(path.join(dir, name), data); const r = spawnSync(TAR, ['-xf', name], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); check(dir); } finally { fs.rmSync(dir, { recursive: true }); }
}
const same = (dir: string): void => {
  assert.ok(fs.readFileSync(path.join(dir, long)).equals(big)); assert.equal(fs.statSync(path.join(dir, 'paket/leer')).size, 0);
  assert.equal(fs.statSync(path.join(dir, 'paket/start')).mtimeMs, at * 1000);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'paket/start')).mode & 0o777, 0o755);
};

const link = { path: 'paket/link', mode: 0o777, link: 'start' }, windows = process.platform === 'win32';
// Unter Windows darf ein gewöhnliches Konto keine Verknüpfung anlegen, dort zeigt sie das Verzeichnis des Archivs
test('tar.gz: Inhalt, Rechte, lange Namen, Verknüpfung', () => unpacked('a.tar.gz', targz(windows ? entries : [...entries, link], at), (dir) => {
  same(dir); if (!windows) return assert.equal(fs.readlinkSync(path.join(dir, 'paket/link')), 'start');
  fs.writeFileSync(path.join(dir, 'b.tar.gz'), targz([link], at)); assert.match(spawnSync(TAR, ['-tvf', 'b.tar.gz'], { cwd: dir, encoding: 'utf8' }).stdout, /^lrwxrwxrwx .*paket\/link -> start\s*$/);
}));
test('zip: Inhalt und Rechte', { skip: process.platform === 'linux' && 'GNU tar liest kein zip' }, () => unpacked('a.zip', zip(entries, at), (dir) => {
  assert.ok(fs.readFileSync(path.join(dir, long)).equals(big)); assert.equal(fs.statSync(path.join(dir, 'paket/leer')).size, 0);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'paket/start')).mode & 0o777, 0o755);
}));
test('gleicher Inhalt ergibt dasselbe Archiv', () => { assert.ok(targz(entries, at).equals(targz(entries, at))); assert.ok(zip(entries, at).equals(zip(entries, at))); });
test('deb: drei Teile in der richtigen Reihenfolge', () => {
  const d = deb([{ path: './control', mode: 0o644, data: Buffer.from('Package: x\n') }], entries, at).toString('latin1');
  assert.ok(d.startsWith('!<arch>\ndebian-binary   ')); assert.ok(d.indexOf('control.tar.gz') < d.indexOf('data.tar.gz'));
});
test('ein Name, der in kein Feld passt, fällt beim Bauen auf', () => { assert.throws(() => tar([{ path: 'x'.repeat(120), mode: 0o644, data: Buffer.alloc(0) }], at), /zu lang/); });

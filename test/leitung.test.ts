/** Steuerleitung: wer hineinkommt, wer nicht, und was bei Unsinn geschieht */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Fehler } from '../src/fehler';
import { connect, serveLine, type Befehle, type Kanal, type Steuerung } from '../src/leitung';
import { addressFor, filesIn } from '../src/pfade';
import { isPrivate } from '../src/rechte';
import { sag } from '../src/texte';

const windows = process.platform === 'win32', base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-leitung-'))), open: Steuerung[] = [];
after(async () => { for (const s of open) await s.close().catch(() => {}); fs.rmSync(base, { recursive: true, force: true }); });
let n = 0;
const folder = (): string => { const d = path.join(base, `d${++n}`); fs.mkdirSync(d, { mode: 0o700 }); return d; };
async function serve(commands: Befehle, dir = folder()): Promise<{ dir: string; line: Steuerung; odd: unknown[]; address: string }> {
  const odd: unknown[] = [], a = addressFor(dir), line = await serveLine({ dir, ...a, commands, unexpected: (e) => odd.push(e) });
  open.push(line);
  return { dir, line, odd, address: a.address };
}
const key = (k: string) => (e: unknown): boolean => { assert.ok(e instanceof Fehler, String(e)); assert.equal((e.what as { k: string }).k, k); return true; };
/** Redet roh mit, ohne sich an die Regeln zu halten */
const rough = (address: string, say: (hello: any, s: net.Socket) => void): Promise<string> => new Promise((ok) => {
  const s = net.connect(address); let all = '', first = true;
  s.on('error', () => {}).on('data', (d) => { all += d; if (first && all.includes('\n')) { first = false; say(JSON.parse(all.split('\n')[0]), s); } }).on('close', () => ok(all.split('\n').slice(1).join('\n')));
});

test('Fragen, Antworten, Meldungen und Fehler', async () => {
  let from: Kanal | undefined;
  const { dir, odd } = await serve({
    mal: ({ a, b }) => a * b, warte: async () => { await new Promise((r) => setTimeout(r, 30)); return 'spät'; }, melde: (_a, c) => { from = c; c.push('neu', { x: 1 }); },
    nein: () => { throw new Fehler(sag('err.peerGone'), sag('err.seeStatus'), 1); }, kaputt: () => { throw new Error('/Users/erika/geheim'); },
  });
  const l = await connect(dir), seen: unknown[] = [];
  l.on('neu', (x) => seen.push(x));
  const slow = l.ask('warte');
  assert.equal(await l.ask('mal', { a: 6, b: 7 }), 42); assert.equal(await slow, 'spät');
  await l.ask('melde'); assert.deepEqual(seen, [{ x: 1 }]);
  await assert.rejects(l.ask('nein'), key('err.peerGone'));
  await assert.rejects(l.ask('kaputt'), key('err.unexpected')); assert.equal(odd.length, 1);
  for (const x of ['gibt es nicht', 'constructor', '__proto__', 'toString']) await assert.rejects(l.ask(x), key('err.versionCommand'), x);
  let gone = 0; from!.onClose(() => gone++);
  l.close(); await l.ended; await new Promise((r) => setTimeout(r, 50));
  assert.equal(gone, 1); assert.ok(from!.closed);
});

test('Ohne den Ausweis geht nichts, und das Token steht nie auf der Leitung', async () => {
  let ran = 0;
  const { dir, address } = await serve({ geheim: () => { ran++; return 'x'; } }), token = fs.readFileSync(filesIn(dir).token, 'utf8').split('\n')[0];
  assert.match(token, /^[0-9a-f]{64}$/); assert.ok(isPrivate(filesIn(dir).token));
  if (!windows) assert.equal(fs.statSync(address).mode & 0o777, 0o600);
  const no = '{"ok":false}\n';
  assert.equal(await rough(address, (_h, s) => s.write(JSON.stringify({ nonce: 'a'.repeat(64), proof: 'b'.repeat(64) }) + '\n')), no);
  assert.equal(await rough(address, (_h, s) => s.write(JSON.stringify({ nonce: 'a'.repeat(64), proof: token }) + '\n')), no);
  assert.equal(await rough(address, (h, s) => s.write(JSON.stringify({ nonce: h.nonce, proof: 1 }) + '\n')), no);
  assert.equal(await rough(address, (_h, s) => s.write('{"id":1,"cmd":"geheim"}\n{"id":2,"cmd":"geheim"}\n')), no);
  assert.equal(await rough(address, (_h, s) => s.write('kein json\n')), '');
  assert.equal(await rough(address, (_h, s) => s.write('x'.repeat(5000))), '', 'vor dem Ausweis ist nach 1 KB Schluss');
  assert.equal(ran, 0);
  const real = fs.readFileSync(filesIn(dir).token, 'utf8');
  fs.writeFileSync(filesIn(dir).token, real.replace(token, '0'.repeat(64)));
  await assert.rejects(connect(dir), key('err.notOurs'));
  fs.writeFileSync(filesIn(dir).token, real);
  (await connect(dir)).close();
});

test('Ein mitgeschriebener Ausweis gilt weder ein zweites Mal noch in der Gegenrichtung', async () => {
  let ran = 0;
  const { dir, address } = await serve({ geheim: () => { ran++; return 'x'; } }), token = Buffer.from(fs.readFileSync(filesIn(dir).token, 'utf8').split('\n')[0], 'hex');
  const mac = (who: string, a: string, b: string): string => createHmac('sha256', token).update(`werkbank-leitung-1 ${who} ${a} ${b}`).digest('hex'), mine = 'a'.repeat(64);
  // Ein Lauscher zwischen echter Befehlszeile und Dienst schreibt mit, was sie sagt, und spielt es danach ab
  const heard: string[] = [], real = fs.readFileSync(filesIn(dir).token, 'utf8'), at = addressFor(folder()).address, spy = net.createServer((s) => { const on = net.connect(address); on.on('error', () => {}).pipe(s); s.on('error', () => {}).on('data', (d) => { heard.push(String(d)); on.write(d); }).on('close', () => on.destroy()); });
  await new Promise<void>((r) => spy.listen(at, r)); fs.writeFileSync(filesIn(dir).token, `${token.toString('hex')}\n${at}\n`);
  const l = await connect(dir); assert.equal(await l.ask('geheim'), 'x'); l.close(); await l.ended; fs.writeFileSync(filesIn(dir).token, real); spy.close();
  assert.ok(!heard.join('').includes(token.toString('hex'))); assert.equal(ran, 1);
  assert.equal(await rough(address, (_h, s) => s.write(heard.join(''))), '{"ok":false}\n');
  assert.equal(await rough(address, (h, s) => s.write(JSON.stringify({ nonce: mine, proof: mac('dienst', h.nonce, mine) }) + '\n{"id":1,"cmd":"geheim"}\n')), '{"ok":false}\n');
  assert.equal(ran, 1);
});

test('Ein fremdes Programm an derselben Adresse erfährt nichts und wird erkannt', async () => {
  const dir = folder(), a = addressFor(dir), token = 'c'.repeat(64), heard: string[] = [];
  fs.writeFileSync(filesIn(dir).token, `${token}\n${a.address}\n`, { mode: 0o600 });
  const srv = net.createServer((s) => { s.on('error', () => {}).write(JSON.stringify({ v: 1, nonce: 'd'.repeat(64) }) + '\n'); s.on('data', (d) => { heard.push(String(d)); s.write(JSON.stringify({ ok: true, proof: 'e'.repeat(64) }) + '\n'); }); });
  await new Promise<void>((r) => srv.listen(a.address, r));
  await assert.rejects(connect(dir), key('err.notOurs'));
  assert.equal(heard.length, 1); assert.ok(!heard[0].includes(token));
  await new Promise((r) => srv.close(r));
});

test('Zu lange Befehle beenden nur ihre eigene Verbindung', async () => {
  const { dir } = await serve({ laenge: ({ x }) => x.length, gross: () => 'y'.repeat(2_000_000) }), a = await connect(dir), b = await connect(dir);
  assert.equal(await a.ask('laenge', { x: 'z'.repeat(900_000) }), 900_000);
  assert.equal((await a.ask('gross')).length, 2_000_000);
  await assert.rejects(a.ask('laenge', { x: 'z'.repeat(1_200_000) }), key('err.lineGone'));
  assert.equal(await b.ask('laenge', { x: 'abc' }), 3); b.close();
});

test('Wer sich nicht ausweist, belegt keinen Platz auf Dauer', async () => {
  const { dir, address } = await serve({ da: () => true }), idle = await Promise.all(Array.from({ length: 40 }, () => new Promise<net.Socket>((r) => { const s = net.connect(address); s.on('error', () => {}).once('connect', () => r(s)); })));
  await new Promise((r) => setTimeout(r, 100));
  for (const s of idle) s.destroy();
  await new Promise((r) => setTimeout(r, 100));
  const l = await connect(dir); assert.equal(await l.ask('da'), true); l.close();
});

test('Lässt sich der Dienst Zeit, wartet die Befehlszeile und sagt es. Erst wenn lange nichts kommt, gibt sie auf', async () => {
  const { dir, address } = await serve({ da: () => 1 }), real = fs.readFileSync(filesIn(dir).token, 'utf8'), at = addressFor(folder()).address; const held: net.Socket[] = []; let hold = 300, said = 0;
  // Ein ausgelasteter Rechner: Verbinden geht gleich, die erste Zeile kommt später
  const slow = net.createServer((s) => { held.push(s); s.on('error', () => {}); setTimeout(() => { const on = net.connect(address); on.on('error', () => {}).pipe(s); s.pipe(on); }, hold).unref(); }); await new Promise<void>((r) => { slow.listen(at, r); });
  fs.writeFileSync(filesIn(dir).token, real.replace(address, at));
  const l = await connect(dir, () => said++, [100, 5000]); assert.equal(await l.ask('da'), 1); assert.equal(said, 1); l.close();
  hold = 60_000; await assert.rejects(connect(dir, () => said++, [50, 200]), key('err.silent')); assert.equal(said, 2);
  hold = 0; (await connect(dir, () => said++, [5000, 10_000])).close(); assert.equal(said, 2, 'wer gleich antwortet, bekommt kein Warten gemeldet');
  for (const s of held) s.destroy();
  await new Promise<void>((r) => { slow.close(() => r()); });
});

test('Kein Dienst, beendeter Dienst und ein Rest nach einem Absturz', async () => {
  const dir = folder();
  await assert.rejects(connect(dir), (e) => key('err.notRunning')(e) && (e as Fehler).exit === 3);
  const { line, address } = await serve({ da: () => true }, dir), l = await connect(dir);
  await line.close(); await l.ended;
  await assert.rejects(l.ask('da'), key('err.lineGone'));
  assert.ok(!fs.existsSync(filesIn(dir).token)); if (!windows) assert.ok(!fs.existsSync(address));
  await assert.rejects(connect(dir), key('err.notRunning'));
  // Abgestürzt: Token und Socket liegen noch da, niemand hört zu
  fs.writeFileSync(filesIn(dir).token, `${'0'.repeat(64)}\n${address}\n`, { mode: 0o600 });
  if (!windows) { const s = net.createServer(); await new Promise<void>((r) => s.listen(address + 'x', r)); fs.renameSync(address + 'x', address); s.close(); }
  await assert.rejects(connect(dir), key('err.notRunning'));
  const again = await serve({ da: () => true }, dir), m = await connect(dir); assert.equal(await m.ask('da'), true); m.close(); await again.line.close();
});

test('Ein sehr tiefer Datenordner bekommt einen eigenen, engen Ordner für den Socket', { skip: windows && 'nur Linux und macOS' }, async () => {
  const dir = path.join(folder(), 'tief'.repeat(30)); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { line } = await serve({ da: () => 1 }, dir), own = addressFor(dir).own!;
  assert.equal(fs.statSync(own).mode & 0o777, 0o700);
  const l = await connect(dir); assert.equal(await l.ask('da'), 1); l.close(); await line.close();
  assert.ok(!fs.existsSync(own));
  // Liegt etwas Fremdes darin, bleibt es liegen, auch hinter einer Verknüpfung
  const away = folder(), again = await serve({ da: () => 1 }, dir); fs.writeFileSync(path.join(away, 'bleibt'), 'x'); fs.symlinkSync(away, path.join(own, 'fort'));
  await again.line.close(); assert.deepEqual([fs.readdirSync(own), fs.readdirSync(away)], [['fort'], ['bleibt']]); fs.unlinkSync(path.join(own, 'fort')); fs.rmdirSync(own);
});

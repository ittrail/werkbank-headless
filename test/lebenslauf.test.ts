/** Der Dienst als eigener Prozess, ohne Proxy und ohne Claude: was ihm im Datenordner begegnet, zwei zugleich, offene Ports, Ende im falschen Augenblick. */
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Fehler } from '../src/fehler';
import { connect, serveLine } from '../src/leitung';
import { addressFor, filesIn } from '../src/pfade';
import { privateDir } from '../src/rechte';

const windows = process.platform === 'win32', posix = { skip: windows && 'nur Linux und macOS' };
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-leben-'))), running = new Set<ChildProcess>();
after(async () => { for (const p of running) p.kill('SIGKILL'); await new Promise((r) => setTimeout(r, 300)); fs.rmSync(base, { recursive: true, force: true, maxRetries: 10 }); });
// Port 9 (discard) nimmt hier niemand an: So wählt auch ein Dienst mit eingeschalteten Verbindungen nichts Fremdes an
const NOWHERE = 'http://127.0.0.1:9', guard = path.join(__dirname, '../test/nur-lokal.cjs'), PROGRAM = path.join(__dirname, 'werkbank.js');
let n = 0;
interface Ort { home: string; dir: string; env: NodeJS.ProcessEnv }
const place = (remote: object = {}): Ort => {
  const home = path.join(base, `h${++n}`), dir = path.join(home, 'daten'), claude = path.join(home, '.claude');
  for (const d of [dir, claude]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  if (windows) privateDir(dir); // der Temp-Ordner darüber gibt dort womöglich noch jemandem Rechte weiter
  fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ enabled: false, deviceName: 'Probe', proxy: NOWHERE, ...remote }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, WERKBANK_DATA: dir, CLAUDE_CONFIG_DIR: claude, LANG: 'de_AT.UTF-8', LC_ALL: '', NODE_OPTIONS: `--require "${guard.replace(/\\/g, '/')}"` };
  for (const k of ['WERKBANK_AUFSICHT', 'LANGUAGE', 'NODE_TEST_CONTEXT', 'XDG_DATA_HOME']) delete (env as NodeJS.ProcessEnv)[k];
  return { home, dir, env };
};
interface Lauf { p: ChildProcess; said: () => string; ended: Promise<number | string> }
const start = (o: Ort, args = ['run']): Lauf => {
  const p = spawn(process.execPath, [PROGRAM, ...args], { env: o.env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
  running.add(p); for (const s of [p.stdout!, p.stderr!]) s.on('data', (d) => { out += d; });
  return { p, said: () => out, ended: new Promise((r) => p.once('close', (code, sig) => { running.delete(p); r(code ?? sig ?? ''); })) };
};
const cli = (o: Ort, ...args: string[]): Promise<{ code: number; out: string; err: string }> => new Promise((r) => { execFile(process.execPath, [PROGRAM, ...args], { env: o.env }, (e, out, err) => r({ code: e ? Number(e.code) : 0, out, err })).stdin!.end(); });
const until = async (what: string, f: () => unknown, ms = 90_000): Promise<void> => { for (const end = Date.now() + ms; !(await f()); await new Promise((r) => setTimeout(r, 40))) if (Date.now() > end) throw new Error(`Nicht eingetreten: ${what}`); };
const answers = async (dir: string): Promise<boolean> => { try { (await connect(dir)).close(); return true; } catch { return false; } };
const up = async (o: Ort): Promise<Lauf> => { const l = start(o); let over = false; void l.ended.then(() => { over = true; }); await until('Dienst antwortet', async () => { if (over) throw new Error(`Dienst endete: ${l.said()}`); return answers(o.dir); }); return l; };
/** Unter Windows gibt es kein SIGTERM, kill() risse ihn weg. Dort endet er über die Leitung, sofern o sie nennt */
const down = async (l: Lauf, o?: Ort): Promise<number | string> => { if (windows && o) { const line = await connect(o.dir); await line.ask('stop').catch(() => {}); } else l.p.kill('SIGTERM'); return l.ended; };
const remote = (o: Ort): any => JSON.parse(fs.readFileSync(filesIn(o.dir).remote, 'utf8'));
const log = (o: Ort): string => fs.readFileSync(filesIn(o.dir).log, 'utf8');
const PEER = { id: 'ab'.repeat(32), cert: 'x', name: 'Handy', theirName: 'Handy', proxy: NOWHERE, share: { projects: 'alle', ids: [], level: 'lesen' }, projects: [], lastSeen: 0, role: 'client' };

test('Fünf Starts zugleich: einer läuft, die anderen enden mit 4', async () => {
  const o = place(), all = Array.from({ length: 5 }, () => start(o)), codes: (number | string)[] = [];
  for (const l of all) void l.ended.then((c) => codes.push(c));
  await until('vier geben auf', () => codes.length === 4); assert.deepEqual(codes, [4, 4, 4, 4]);
  await until('einer antwortet', () => answers(o.dir));
  const last = all.find((l) => l.p.exitCode === null)!;
  assert.equal(await down(last, o), 0);
});

test('Kein offener Port, auch nicht mit eingeschalteten Verbindungen', async (t) => {
  const o = place({ enabled: true }), l = await up(o), line = await connect(o.dir);
  assert.equal((await line.ask('status')).remote.enabled, true); line.close();
  // Beide nennen alle Protokolle: TCP, das auf Anrufe wartet, und jeden UDP-Port. Unter Windows ist das Wort dafür übersetzt, die Gegenstelle :0 nicht
  const r = windows ? spawnSync('netstat', ['-ano'], { encoding: 'latin1' }) : spawnSync(process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof', ['-nP', '-a', '-p', String(l.p.pid), '-i'], { encoding: 'utf8' });
  await down(l, o);
  if (r.error) return t.skip('lsof gibt es hier nicht');
  const own = windows ? r.stdout.split('\n').filter((x) => x.trim().split(/\s+/).pop() === String(l.p.pid)).join('\n') : r.stdout;
  if (windows) assert.match(r.stdout, /TCP\s+\S+\s+(?:0\.0\.0\.0|\[::\]):0\s/, 'netstat nennt gar keinen offenen Port: Die Suche greift nicht mehr');
  assert.ok(!/LISTEN|UDP|\s(?:0\.0\.0\.0|\[::\]):0\s/.test(own), own);
});

test('Datenordner nur für dieses Konto, auch bei umask 0 und wenn er vorher offen stand', posix, async () => {
  const o = place(), was = process.umask(0);
  try {
    fs.chmodSync(o.dir, 0o777); const l = await up(o), line = await connect(o.dir);
    await line.ask('enable', { on: true }); await until('Ausweis gespeichert', () => remote(o).identity); line.close(); await down(l);
    assert.equal(fs.statSync(o.dir).mode & 0o777, 0o700); assert.equal(fs.statSync(filesIn(o.dir).key).mode & 0o777, 0o600); assert.equal(fs.statSync(filesIn(o.dir).log).mode & 0o777, 0o600);
    assert.match(remote(o).identity.key, /^k1:/); assert.doesNotMatch(fs.readFileSync(filesIn(o.dir).remote, 'utf8'), /PRIVATE KEY/);
  } finally { process.umask(was); }
});

test('Fehlt die Schlüsseldatei, verwirft pair nicht stillschweigend alle Verbindungen', posix, async () => {
  const o = place(); let l = await up(o), line = await connect(o.dir);
  await line.ask('enable', { on: true }); await until('Ausweis', () => remote(o).identity?.id); line.close(); await down(l);
  const id = remote(o).identity.id;
  fs.writeFileSync(filesIn(o.dir).remote, JSON.stringify({ ...remote(o), peers: [PEER] })); fs.rmSync(filesIn(o.dir).key);
  l = await up(o); line = await connect(o.dir);
  try {
    assert.equal((await line.ask('peers')).length, 1);
    const s = await line.ask('status'); assert.ok(s.vault || s.remote.proxyError, 'status nennt den Grund');
    const e = await line.ask('pair', { share: PEER.share }).then(() => undefined, (x: unknown) => x);
    assert.ok(e instanceof Fehler);
    assert.deepEqual([remote(o).identity.id === id, !!remote(o).peers[0]?.removedByThem], [true, false], `pair meldete ${JSON.stringify(e.what)} und hat dabei den Ausweis ersetzt`);
  } finally { line.close(); await down(l); }
});

test('Eine beschädigte Datei mit den Verbindungen fällt auf: Protokoll oder status sagen, dass sie fehlen', async () => {
  const o = place(); fs.writeFileSync(filesIn(o.dir).remote, '{"enabled":true,"peers":[');
  // Ohne lesbare Datei gilt die Vorgabe des Proxys; Verbindungen sind dann aus, es wird also nichts angewählt
  const l = await up(o), s = await cli(o, 'status'); await down(l, o);
  assert.ok(fs.readdirSync(o.dir).some((f) => f.startsWith('remote.json.defekt-')), 'das Original bleibt liegen');
  assert.match(log(o) + s.out, /beschädigt|defekt|unlesbar|nicht lesen/i);
});

for (const [file, text] of [['werkbank.json', '{'], ['werkbank.json', 'null'], ['werkbank.json', '[]'], ['werkbank.json', '{"settings":null}'], ['werkbank.json', '{"projects":null}'], ['remote.json', 'null'], ['remote.json', '{"peers":{}}'], ['remote.json', `{"proxy":"${NOWHERE}","codes":null}`], ['remote.json', `{"proxy":"${NOWHERE}","identity":{}}`]] as const)
  test(`Fremder Inhalt in ${file}: ${text} hält den Dienst nicht auf`, async () => {
    const o = place(); fs.writeFileSync(path.join(o.dir, file), text);
    const l = start(o); let code: number | string | undefined; void l.ended.then((c) => { code = c; });
    await until('antwortet oder endet', async () => code !== undefined || answers(o.dir));
    if (code === undefined) { const r = await cli(o, 'status', '--json'); assert.equal(await down(l, o), 0); assert.equal(r.code, 0, r.err); return; }
    assert.fail(`endet mit ${code}: ${l.said().split('\n').find((x) => /Error/.test(x)) ?? l.said()}`);
  });

test('Der Hinweis auf eine beschädigte Datei bleibt, bis jemand das Original gelöscht hat', async () => {
  const o = place(); fs.writeFileSync(filesIn(o.dir).db, '{'); await down(await up(o), o); let l = await up(o); // auch beim zweiten Start noch
  const problems = async (): Promise<string[]> => JSON.parse((await cli(o, 'status', '--json')).out).problems, copy = fs.readdirSync(o.dir).find((f) => f.startsWith('werkbank.json.defekt-'))!;
  assert.equal((await problems()).length, 1); assert.match((await cli(o, 'status')).out.replace(/\s+/g, ' '), new RegExp(copy));
  fs.rmSync(path.join(o.dir, copy)); assert.deepEqual(await problems(), []);
  await down(l, o); l = await up(o); assert.deepEqual(await problems(), []); await down(l, o);
});

test('doctor legt nichts an, auch keinen Schlüssel', async () => {
  const o = place(), before = fs.readdirSync(o.dir), r = await cli(o, 'doctor', '--json'), checks: { id: string; state: string }[] = JSON.parse(r.out).checks;
  assert.deepEqual(fs.readdirSync(o.dir), before); assert.deepEqual(checks.filter((c) => /^(vault|files)$/.test(c.id)).map((c) => c.state), ['ok', 'ok']);
  const l = await up(o), k = JSON.parse((await cli(o, 'doctor', '--json')).out).checks; assert.ok(!fs.existsSync(filesIn(o.dir).key)); assert.equal(k.find((c: { id: string }) => c.id === 'vault').state, 'ok'); await down(l, o);
});

test('doctor --json liefert immer checks, auch wenn dort etwas Fremdes antwortet oder sich der Aufseher nicht fragen lässt', async () => {
  const o = place(), ask = async (): Promise<{ id: string; state: string; text: string }[]> => { const r = await cli(o, 'doctor', '--json'); assert.ok(JSON.parse(r.out).checks, r.out + r.err); return JSON.parse(r.out).checks; }, of = (list: { id: string; state: string }[], id: string) => list.find((c) => c.id === id)?.state;
  // Im Quellbaum fehlt unter Windows das Dienstprogramm: Das ist ein Befund wie jeder andere
  const alone = await ask(); assert.equal(of(alone, 'running'), 'warn'); assert.ok(of(alone, 'service')); for (const id of ['terminal', 'proxy', 'vault', 'files']) assert.ok(of(alone, id), id);
  const a = addressFor(o.dir).address, old = net.createServer((s) => { s.on('error', () => {}).end('{"v":0}\n'); }); await new Promise<void>((r) => { old.listen(a, r); });
  try { fs.writeFileSync(filesIn(o.dir).token, `${'0'.repeat(64)}\n${a}\n`, { mode: 0o600 }); const list = await ask(); assert.equal(of(list, 'running'), 'bad'); assert.ok(of(list, 'terminal')); } finally { old.close(); }
});

test('service status und stop gehen auch, wenn sich der Aufseher nicht fragen lässt', { skip: !windows && 'nur Windows: Dort fehlt im Quellbaum sein Programm' }, async () => {
  const o = place(), l = await up(o), s = JSON.parse((await cli(o, 'service', 'status', '--json')).out); assert.deepEqual([s.installed, s.running, s.pid], [null, true, l.p.pid]); assert.match(s.problem, /WerkbankDienst\.exe/);
  const r = await cli(o, 'service', 'stop'); assert.equal(r.code, 0, r.err); assert.equal(await l.ended, 0);
  assert.match((await cli(o, 'service', 'stop')).err, /WerkbankDienst\.exe/);
});

test('Neustart auf Verlangen: Ausgang 5, aber nur wenn ein Aufseher da ist, der ihn wieder startet', async () => {
  const o = place(), l = await up(o), line = await connect(o.dir);
  await assert.rejects(line.ask('restart')); line.close(); assert.equal(await answers(o.dir), true); assert.equal(await down(l, o), 0);
  const held = { ...o, env: { ...o.env, WERKBANK_AUFSICHT: 'probe' } }, h = await up(held), again = await connect(o.dir);
  await again.ask('restart'); await again.ended; assert.equal(await h.ended, 5);
  if (!windows) { const s = await up(held); s.p.kill('SIGUSR2'); assert.equal(await s.ended, 5); }
});
test('service stop aus einem Terminal des Dienstes: ein Satz, und er läuft weiter', async () => {
  const o = place(), l = await up(o), r = await cli({ ...o, env: { ...o.env, WERKBANK_SERVICE_PID: String(l.p.pid) } }, 'service', 'stop', '--yes');
  // Diesen hat niemand eingerichtet, also startete ihn auch niemand neu, und der Satz verspricht es nicht
  assert.equal(r.code, 1, r.out); assert.match(r.err.replace(/\s+/g, ' '), /Dieses Terminal läuft im Dienst.+über SSH/); assert.doesNotMatch(r.err, /service restart/);
  assert.equal(await answers(o.dir), true); assert.equal((await cli(o, 'service', 'stop', '--yes')).code, 0); assert.equal(await l.ended, 0);
});
test('Eine Datei, die gerade ein anderes Programm festhält: Ausgang 1, den der Aufseher wiederholt, und sie steht im Satz', { skip: !windows && 'nur Windows: Woanders sperrt niemand eine Datei gegen das Lesen' }, async () => {
  for (const file of ['remote.json', 'werkbank.json']) {
    const o = place(), at = path.join(o.dir, file); if (!fs.existsSync(at)) fs.writeFileSync(at, '{}');
    const p = spawn('powershell.exe', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${at}', 'Open', 'ReadWrite', 'None'); 'offen'; [Console]::In.ReadLine() | Out-Null; $f.Dispose()`], { stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise<void>((r) => p.stdout.once('data', () => r()));
    try { const l = start(o); assert.equal(await l.ended, 1, l.said()); assert.match(l.said(), new RegExp(file.replace('.', '\\.'))); } finally { p.stdin.end('\n'); await new Promise((r) => p.once('close', r)); }
    const l = await up(o); assert.equal(await down(l, o), 0);
  }
});
test('project add nennt den Namen, der danach in der Liste steht', async () => {
  const o = place(), dir = path.join(o.home, 'ordner'), l = await up(o); fs.mkdirSync(dir);
  const added = JSON.parse((await cli(o, 'project', 'add', dir, '--name', 'Kasse', '--json')).out), list: { id: string; name: string }[] = JSON.parse((await cli(o, 'projects', '--json')).out);
  await down(l, o); assert.equal(added.name, 'Kasse'); assert.deepEqual(list.map((p) => [p.id, p.name]), [[added.id, 'Kasse']]);
});

test('Was den Start verhindert, steht als Satz da, nicht als Fehlerbericht von Node', async () => {
  const seen: string[] = [];
  for (const [what, spoil] of [
    ['Ordner am Ort der Sperre', (d: string) => fs.mkdirSync(filesIn(d).lock)],
    ...(windows ? [] : [['Sperre nicht zu öffnen', (d: string) => { fs.writeFileSync(filesIn(d).lock, ''); fs.chmodSync(filesIn(d).lock, 0o000); }], ['Ordner am Ort des Sockets', (d: string) => fs.mkdirSync(addressFor(d).address)]] as const),
    ['Ordner am Ort des Tokens', (d: string) => fs.mkdirSync(filesIn(d).token)],
    ['Datei am Ort des Zwischenspeichers', (d: string) => fs.writeFileSync(path.join(d, 'cache'), '')],
    ['Ordner am Ort der Einstellungen', (d: string) => fs.mkdirSync(filesIn(d).db)],
  ] as const) {
    const o = place(); spoil(o.dir);
    const l = start(o); let over = false; void l.ended.then(() => { over = true; });
    await until('antwortet oder endet', async () => over || answers(o.dir));
    if (!over) await down(l, o); else if (/^\s+at /m.test(l.said())) seen.push(`${what}: ${l.said().split('\n').find((x) => /Error/.test(x))}`);
  }
  assert.deepEqual(seen, []);
  // Auch die Befehlszeile nennt die Datei und schiebt es nicht auf ein fremdes Konto
  const o = place(); fs.mkdirSync(filesIn(o.dir).token);
  const r = await cli(o, 'status', '--json'), said = JSON.parse(r.out).error; assert.equal(r.code, 1); assert.match(JSON.stringify(said), /dienst\.token/); assert.doesNotMatch(JSON.stringify(said), /anderen Konto/);
});

test('Der Ordner der Desktop-App wird erkannt, auch über eine Verknüpfung oder anders geschrieben', async () => {
  const o = place(), desk = path.join(o.home, 'Werkbank'), link = path.join(o.home, 'verknuepft'); fs.mkdirSync(desk); fs.symlinkSync(desk, link, 'junction');
  const accepted: string[] = [];
  for (const d of [desk, link, ...(fs.existsSync(path.join(o.home, 'werkbank')) ? [path.join(o.home, 'werkbank')] : [])]) {
    const l = start({ ...o, env: { ...o.env, WERKBANK_DATA: d } }); let code: number | string | undefined; void l.ended.then((c) => { code = c; });
    await until('antwortet oder endet', async () => code !== undefined || answers(d));
    if (code === undefined) { accepted.push(path.basename(d)); await down(l, { ...o, dir: d }); } else assert.equal(code, 4, l.said());
  }
  assert.deepEqual(accepted, []);
});

test('SIGTERM in jedem Augenblick des Starts: danach geht er wieder an', posix, async () => {
  const o = place({ enabled: true });
  for (const ms of [30, 80, 120, 160, 200, 260, 340, 450]) { const l = start(o); await new Promise((r) => setTimeout(r, ms)); const c = await down(l); assert.ok(c === 0 || c === 'SIGTERM', `${ms} ms: ${c} ${l.said()}`); }
  assert.equal(await down(await up(o)), 0);
  assert.deepEqual(fs.readdirSync(o.dir).filter((f) => /^dienst\.(token|sock)$/.test(f)), []);
});

test('Was ein weggerissener Start liegen ließ, räumt der nächste weg: Darin steht ein Schlüssel oder ein Token', async () => {
  const o = place(), left = ['.schluessel.6be58fca-8cc1-4225-b518-69e34ab9fa53', '.dienst.token.cea48797-7ba2-49b4-8b7e-9bc382aa022c']; // so entstanden bei SIGTERM zwischen Anlegen und Umbenennen
  for (const f of left) fs.writeFileSync(path.join(o.dir, f), 'x', { mode: 0o600 });
  const l = await up(o); await down(l, o);
  assert.deepEqual(fs.readdirSync(o.dir).filter((f) => left.includes(f)), []);
});

test('kill -9 mitten im Schreiben: Die Einstellungen sind danach ganz, alt oder neu', async () => {
  const o = place();
  for (let i = 0; i < 6; i++) {
    const l = await up(o), line = await connect(o.dir); line.ended.catch(() => {});
    void (async () => { for (let k = 0; ; k++) await line.ask('setup', { deviceName: `Name ${i}-${k}`, claudeArgs: 'x'.repeat(2000) + k }); })().catch(() => {});
    await new Promise((r) => setTimeout(r, 60 + i * 90)); l.p.kill('SIGKILL'); await l.ended;
    assert.match(remote(o).deviceName, /^(Probe|Name \d+-\d+)$/);
  }
  const l = await up(o); assert.ok(!fs.readdirSync(o.dir).some((f) => f.includes('.defekt-'))); await down(l, o);
});

test('Was nur der Proxy über eine Trennung behauptet, zeigt peers als seine Behauptung und nicht als getrennt', async () => {
  // Ein ehrlicher Proxy sagt das nie ohne Beweis, darum steht hier statt des Dienstes eine Antwort von Hand
  const o = place(), peer = { id: PEER.id, name: 'Büro oben', color: '', status: 'offline', saidRemoved: true, since: 1, lastSeen: Date.now() - 60_000, proxy: NOWHERE, share: PEER.share, granted: null, watching: 0 };
  const line = await serveLine({ dir: o.dir, ...addressFor(o.dir), commands: { status: () => ({ remote: { enabled: true, peers: [peer] } }), projects: () => [], peers: () => [peer] }, unexpected: () => {} });
  try {
    const text = (await cli(o, 'peers', '--lang', 'de')).out.replace(/\s+/g, ' '), [json] = JSON.parse((await cli(o, 'peers', '--json')).out);
    assert.match(text, /Laut Proxy getrennt .*Der Proxy meldet, Büro oben habe getrennt, kann es aber nicht belegen\..*`?werkbank unpair "Büro oben"/); assert.doesNotMatch(text, /Von drüben getrennt/);
    assert.deepEqual([json.status, json.saidRemoved], ['offline', true]);
  } finally { await line.close(); }
});

test('--json: Fehler kommen als JSON auf stdout, mit dem Ausgang aus der README', async () => {
  const o = place(), at = async (code: number, ...args: string[]): Promise<void> => { const r = await cli(o, ...args, '--json'); assert.equal(r.code, code, `${args.join(' ')}: ${r.code} ${r.err}${r.out || '(nichts gesagt)'}`); const e = JSON.parse(r.out.trim().split('\n').pop()!).error; assert.ok(e?.text, `${args.join(' ')}: ${r.out}`); };
  for (const args of [['peers'], ['projects'], ['config'], ['config', 'name', 'x'], ['share', 'x', '--projects', 'all', '--level', 'view'], ['unpair', 'x', '--yes'], ['rename', 'a', 'b']]) await at(3, ...args);
  for (const args of [['gibtsnicht'], ['status', 'zuviel'], ['pair', '--level', 'alles'], ['service', 'quatsch'], ['logs', '-n', 'viele']]) await at(2, ...args);
  assert.equal((await cli(o, 'status', '--json')).code, 3); assert.equal((await cli(o, 'status')).code, 3);
});

test('Ein eingefügter Link taucht in keiner Fehlermeldung wieder auf', async () => {
  const o = place(), secret = '1' + 'abcDEF_-9'.repeat(16), link = `${NOWHERE}/koppeln/#${secret}`, leaks: string[] = [];
  for (const args of [['join', link], ['join', link, 'zuviel'], ['join', `--link=${link}`], ['pair', link], [link], ['status', link], ['config', link]]) for (const more of [[], ['--json']]) { const r = await cli(o, ...args, ...more); assert.ok(r.code); if ((r.out + r.err).replace(/\s/g, '').includes(secret.slice(0, 60))) leaks.push([...args, ...more].map((a) => (a.includes(secret) ? '<Link>' : a)).join(' ')); }
  assert.deepEqual(leaks, []);
});

test('Ein fremdes Programm am Socket: Der Dienst startet trotzdem, und die Befehlszeile spricht mit ihm', async () => {
  const o = place(), a = addressFor(o.dir).address, srv = net.createServer((s) => s.destroy()); await new Promise<void>((r) => srv.listen(a, r));
  try { const l = await up(o); assert.equal((await cli(o, 'status')).code, 0); assert.equal(await down(l, o), 0); } finally { srv.close(); }
});

// macOS macht sich das kleine Laufwerk selbst; unter Linux braucht das root, darum bringt es der Container mit: --tmpfs /klein:size=3m,uid=1000 und WB_KLEINE_PLATTE=/klein
const SMALL = process.env.WB_KLEINE_PLATTE;
test('Volle Platte: Was nicht gespeichert ist, heißt nicht gespeichert, und ein Start scheitert mit einem Satz', { skip: process.platform !== 'darwin' && !SMALL && 'braucht ein eigenes kleines Laufwerk' }, async () => {
  const at = place(), o = SMALL ? { ...at, dir: SMALL, env: { ...at.env, WERKBANK_DATA: SMALL } } : at, image = path.join(base, 'klein'), kept = fs.readFileSync(filesIn(at.dir).remote), hdi = (...a: string[]) => { const r = spawnSync('/usr/bin/hdiutil', a, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  if (SMALL) fs.chmodSync(SMALL, 0o700); else { hdi('create', '-quiet', '-size', '3m', '-fs', 'HFS+', '-volname', 'wb-klein', image); fs.rmSync(o.dir, { recursive: true }); fs.mkdirSync(o.dir); hdi('attach', '-quiet', '-nobrowse', '-mountpoint', o.dir, `${image}.dmg`); }
  const bulk = path.join(o.dir, 'fuellung'), fill = (): void => { const fd = fs.openSync(bulk, 'a'); for (const size of [65536, 4096, 512, 1]) try { for (;;) fs.writeSync(fd, Buffer.alloc(size)); } catch { /* voll */ } fs.closeSync(fd); }, seen: string[] = [];
  try {
    fs.writeFileSync(filesIn(o.dir).remote, kept); const project = path.join(o.home, 'Kasse'); fs.mkdirSync(project);
    let l = await up(o); fill();
    const a = await cli(o, 'config', 'name', 'Neu'), b = await cli(o, 'project', 'add', project); await new Promise((r) => setTimeout(r, 1500));
    if (!a.code && remote(o).deviceName !== 'Neu') seen.push(`config name meldet Erfolg (${a.out.trim()}), auf der Platte steht ${remote(o).deviceName}`);
    if (!b.code && !(fs.existsSync(filesIn(o.dir).db) && fs.readFileSync(filesIn(o.dir).db, 'utf8').includes('Kasse'))) seen.push(`project add meldet Erfolg (${b.out.trim().split('\n')[0]}), auf der Platte steht nichts`);
    assert.equal((await cli(o, 'status')).code, 0, 'er läuft weiter'); l.p.kill('SIGKILL'); await l.ended; fill();
    l = start(o); let over = false; void l.ended.then(() => { over = true; }); await until('antwortet oder endet', async () => over || answers(o.dir));
    if (!over) await down(l, o); else if (/^\s+at /m.test(l.said())) seen.push(`Start: ${l.said().split('\n').find((x) => /Error/.test(x))}`);
    fs.rmSync(bulk); l = await up(o); assert.match(remote(o).deviceName, /^(Probe|Neu)$/); await down(l); // sobald wieder Platz ist, geht alles weiter
  } finally { if (!SMALL) spawnSync('/usr/bin/hdiutil', ['detach', '-quiet', '-force', o.dir]); }
  assert.deepEqual(seen, []);
});

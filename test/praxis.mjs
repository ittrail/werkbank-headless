// Praxistest: der gebaute Dienst als eigener Prozess, die gebaute Befehlszeile in einem Pseudoterminal, der echte Proxy und ein zweiter Kern als Gegenstelle.
// Aufruf: npm run praxis. Der Proxy muss daneben liegen und gebaut sein (../werkbank-proxy, sonst WERKBANK_PROXY=<Ordner>).
// Nichts davon berührt echte Sitzungen: Benutzerordner, Datenordner und Claude sind eigene. Link und Ziffern stehen in keiner Ausgabe.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { Schirm, wait } from './schirm.mjs';
import { readFrom, writtenSession } from './verlauf.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), windows = process.platform === 'win32', CLI = path.join(ROOT, 'dist', 'werkbank.js');
const PROXY = path.join(path.resolve(process.env.WERKBANK_PROXY ?? path.join(ROOT, '../werkbank-proxy')), 'paket/app/start.cjs');
if (!fs.existsSync(PROXY)) { console.error(`Kein gebauter Proxy: ${PROXY}\nDort npm ci && npm run build aufrufen, oder WERKBANK_PROXY auf seinen Ordner setzen.`); process.exit(2); }
// Nicht im Temp-Ordner: Sitzungen dort hält der Kern für Wegwerfläufe und zeigt sie nicht
fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(ROOT, 'build', 'praxis-'))), HOME = path.join(TMP, 'Erika Muster'), DATA = path.join(TMP, 'dienst'), PROJECTS = path.join(HOME, 'Projekte');
const CODE = 'Zugang-' + randomBytes(24).toString('hex'), PATIENCE = 30_000;

let bad = 0, count = 0;
const t0 = Date.now(), ok = (name, v, extra = '') => { count++; if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? `  (${extra})` : ''}`); return v; };
const until = async (what, f, ms = PATIENCE) => { for (const end = Date.now() + ms; ; await wait(40)) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`Nicht eingetreten: ${what}`); } };

/* ---------------------------------------------------------------- Umgebung */

// Ein Claude, das nichts kann, außer da zu sein: Der Test startet keine echte Sitzung
const BIN = path.join(HOME, 'bin'), CLAUDE = path.join(BIN, windows ? 'claude.cmd' : 'claude');
// Ohne AppData legte PowerShell seinen Zwischenspeicher in den Ordner, in dem der Test gerade steht
for (const d of [BIN, ...(windows ? [path.join(HOME, 'AppData/Local'), path.join(HOME, 'AppData/Roaming')] : []), path.join(HOME, '.claude', 'sessions'), path.join(HOME, '.claude', 'projects'), ...['Kasse', 'Leitstand', 'Leitstand/.git', 'Geheim', 'Website mit einem ziemlich langen Namen'].map((p) => path.join(PROJECTS, p))]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(BIN, 'claude.cjs'), `const a=process.argv.slice(2);if(a[0]==='--version')console.log('2.1.352 (Claude Code)');else if(a[0]==='auth')console.log('{"loggedIn":true}');else{const fs=require('fs'),path=require('path'),home=process.env.HOME||process.env.USERPROFILE,go=()=>{const id=a[a.indexOf('--session-id')+1];fs.writeFileSync(path.join(home,'claude-args.txt'),a.join('\\n'));fs.writeFileSync(path.join(home,'.claude/sessions',process.pid+'.json'),JSON.stringify({pid:process.pid,sessionId:id,cwd:process.cwd(),startedAt:Date.now(),status:'busy',statusUpdatedAt:Date.now(),updatedAt:Date.now()}));console.log('Claude-Probe arbeitet')};if(fs.existsSync('.git')){console.log('Trust this folder?');process.stdin.setRawMode(true).on('data',(d)=>{if(String(d).includes('1'))go()})}else go();setInterval(()=>{},1000)}`);
fs.writeFileSync(CLAUDE, windows ? `@"${process.execPath}" "%~dp0claude.cjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/claude.cjs" "$@"\n`, { mode: 0o755 });
const env = { ...process.env, HOME, USERPROFILE: HOME, WERKBANK_DATA: DATA, LANG: 'de_AT.UTF-8', LC_ALL: '', PATH: BIN + path.delimiter + process.env.PATH, TERM: 'xterm-256color' };
for (const k of ['CLAUDE_CONFIG_DIR', 'NO_COLOR', 'WERKBANK_AUFSICHT', 'JOURNAL_STREAM', 'LANGUAGE', 'LC_CTYPE', 'LC_MESSAGES']) delete env[k];
// Dienst, Befehlszeile und Proxy dürfen nur diesen Rechner anwählen, siehe nur-lokal.cjs
env.NODE_OPTIONS = process.env.NODE_OPTIONS = `--require "${path.join(ROOT, 'test/nur-lokal.cjs').replaceAll('\\', '/')}"`;
Object.assign(process.env, { HOME, USERPROFILE: HOME }); delete process.env.CLAUDE_CONFIG_DIR; // gilt auch für die Gegenstelle in diesem Prozess
const { gegenstelle, readQr, PUBLIC_CODE } = createRequire(import.meta.url)('../dist-test/gegenstelle.cjs');

/** Weiterleiter vor dem Proxy: Damit lässt sich die Leitung kappen */
const socks = new Set(), line = { closed: false, cut() { for (const s of socks) s.destroy(); },
  /** Wie nach dem Ruhezustand: Was offen ist, sieht heil aus, nur kommt nichts mehr an. Neue Verbindungen gehen */
  freeze() { for (const s of socks) s.unpipe().resume(); } };
let proxyPort = 0;
const road = net.createServer((c) => {
  if (line.closed) return c.destroy();
  const up = net.connect(proxyPort, '127.0.0.1');
  for (const [a, b] of [[c, up], [up, c]]) { socks.add(a); a.on('error', () => {}).once('close', () => { socks.delete(a); b.destroy(); }); a.pipe(b); }
});
await new Promise((r) => road.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${road.address().port}`;
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
let proxy;
async function startProxy(ZUGANGSCODE = '') {
  proxyPort ||= await freePort();
  proxy = spawn(process.execPath, [PROXY], { env: { ...process.env, PORT: String(proxyPort), DATEN_ORDNER: path.join(TMP, 'proxy'), ZUGANGSCODE }, stdio: 'ignore' });
  await until('Proxy antwortet', () => fetch(`http://127.0.0.1:${proxyPort}/gesund`).then((r) => r.ok, () => false));
}
const ended = (p) => new Promise((r) => (p.exitCode !== null || p.signalCode ? r(p.exitCode) : p.once('exit', (code) => r(code))));

/** Befehl ohne Terminal: Ausgang, Ausgabe und Fehler */
const cli = (args, { input, env: more } = {}) => new Promise((r) => { const p = execFile(process.execPath, [CLI, ...args], { env: { ...env, ...more }, maxBuffer: 1 << 24 }, (e, out, err) => r({ code: e ? e.code : 0, out, err })); if (input !== undefined) p.stdin.end(input); else p.stdin.end(); });
const json = async (...args) => { const r = await cli([...args, '--json']); try { return JSON.parse(r.out); } catch { throw new Error(`${args.join(' ')} --json: Ausgang ${r.code}, ${r.err.slice(0, 300)}`); } };
const screen = (args, o = {}) => new Schirm(process.execPath, [CLI, ...args], { env, ...o });

let service;
async function startService() {
  service = spawn(process.execPath, [CLI, 'run', '--supervised'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  service.said = ''; for (const s of [service.stdout, service.stderr]) s.on('data', (d) => { service.said += d; });
  await until('Dienst antwortet', async () => { if (service.exitCode !== null) throw new Error(`Dienst endete mit ${service.exitCode}: ${service.said}`); return (await cli(['status', '--json'])).code === 0; });
}
const flat = (x) => x.text(true).replace(/\s+/g, ' ');
const secrets = []; // was nirgends auftauchen darf
/** Der QR-Code auf dem Schirm, gelesen wie von einem Handy */
const qrOn = (s) => { const rows = s.cells().map((r) => r.map((x) => ({ ch: x.ch, dark: x.bg === 16, on: x.bg === 231 || x.bg === 16 }))), hit = rows.filter((r) => r.some((x) => x.on)); if (!hit.length) return undefined; const from = hit[0].findIndex((x) => x.on), to = hit[0].findLastIndex((x) => x.on); return readQr(hit.map((r) => r.slice(from, to + 1))); };
let there;

try {
  /* ---------------------------------------------------------------- Start */
  const out = await new Promise((r) => execFile(process.execPath, ['-e', "fetch('https://werkbank.invalid').catch(()=>{})"], { env }, (e, _o, err) => r(e?.code === 97 && /NACH AUSSEN/.test(err))));
  if (!ok('Die Sperre hält: Kein Prozess dieses Tests kommt über diesen Rechner hinaus', out && process.execArgv.join().includes('nur-lokal') )) throw new Error('ohne Sperre läuft dieser Test nicht: npm run praxis');
  await startProxy();
  const none = await cli(['status']);
  ok('Ohne Dienst sagt die Befehlszeile, was zu tun ist (Ausgang 3)', none.code === 3 && /Der Dienst läuft nicht/.test(none.err) && /werkbank service start/.test(none.err));
  await startService();
  ok('Dienst startet als eigener Prozess und antwortet', true);
  if (!windows) ok('Datenordner, Token und Socket gehören nur diesem Konto', (fs.statSync(DATA).mode & 0o77) === 0 && fs.readdirSync(DATA).filter((f) => /^dienst|schluessel/.test(f)).every((f) => (fs.statSync(path.join(DATA, f)).mode & 0o77) === 0));
  const twice = await cli(['run', '--supervised']);
  ok('Ein zweiter Dienst im selben Ordner lehnt ab (Ausgang 4)', twice.code === 4 && /läuft schon ein Dienst/.test(twice.err));
  ok('Unter launchd endet derselbe Fall mit 0', (await cli(['run', '--supervised'], { env: { WERKBANK_AUFSICHT: 'launchd' } })).code === 0);

  /* ---------------------------------------------------------------- Einrichten */
  for (const [k, ...v] of [['name', 'Büro-Server'], ['proxy', URL_], ['claude-path', CLAUDE], ['park-after', '0'], ['claude-args', '--model', 'opus']]) { const r = await cli(['config', k, ...v]); if (r.code) ok(`config ${k}`, false, r.err.trim()); }
  const c = await json('config');
  ok('Einstellungen kommen an', c.name === 'Büro-Server' && c.proxy.startsWith(URL_) && c['claude-args'] === '--model opus' && c['park-after'] === 0 && c.connections === false, JSON.stringify(c.connections));
  await cli(['config', 'claude-args', '--reset']);
  ok('Zurück zur Vorgabe', (await json('config', 'claude-args')) === '');
  for (const [args, want] of [[['config', 'park-after', 'bald'], /zwischen 0 und 10080/], [['config', 'proxy', 'das ist keine Adresse'], /Adresse/], [['config', 'fabre'], /gibt es nicht/], [['config', 'proxy-code', 'geheim'], /nicht in die Befehlszeile/]]) { const r = await cli(args); ok(`Falsches wird erklärt: ${args.slice(0, 2).join(' ')}`, r.code && want.test(r.err), r.code ? '' : 'angenommen'); }
  for (const p of fs.readdirSync(PROJECTS)) await cli(['project', 'add', path.join(PROJECTS, p)]);
  const list = await json('projects');
  ok('Projekte aufgenommen', list.length === 4 && list.every((p) => p.folder.startsWith(PROJECTS)), list.map((p) => p.name).join(', '));
  await cli(['project', 'hide', 'Geheim']);
  ok('Ausblenden', (await json('projects')).find((p) => p.name === 'Geheim').hidden && !(await cli(['projects'])).out.includes('Geheim'));
  const doc = await cli(['doctor', '--json']), checks = JSON.parse(doc.out).checks;
  ok('doctor findet alles in Ordnung', checks.filter((x) => x.id !== 'service').every((x) => x.state === 'ok'), checks.filter((x) => x.state !== 'ok').map((x) => `${x.id}: ${x.text}`).join('; '));

  /* ---------------------------------------------------------------- Vervollständigung in den Shells, die es hier gibt */
  const bin = path.join(TMP, 'befehl'), sh4 = { ...env, PATH: bin + path.delimiter + env.PATH, PS1: '$ ', HISTFILE: '' }; fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, windows ? 'werkbank.cmd' : 'werkbank'), windows ? `@"${process.execPath}" "${CLI}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`, { mode: 0o755 });
  for (const [shell, ...args] of [['pwsh', '-NoLogo', '-NoProfile'], ...(windows ? [['powershell', '-NoLogo', '-NoProfile']] : [['bash', '--noprofile', '--norc', '-i'], ['zsh', '-f', '-i'], ['fish', '--no-config', '-i']])]) {
    if (!(await new Promise((r) => execFile(windows ? 'where' : 'which', [shell], (e) => r(!e))))) { console.log(`                ${shell} gibt es hier nicht`); continue; }
    const ps = /^p/.test(shell), file = path.join(TMP, ps ? 'ergaenzen.ps1' : `ergaenzen.${shell}`); fs.writeFileSync(file, (await cli(['completion', ps ? 'powershell' : shell])).out);
    const x = new Schirm(windows ? shell + '.exe' : shell, args, { env: sh4, cols: 110 }), ready = async (n) => { x.type(ps ? `echo ("be"+"reit${n}")\r` : `echo be""reit${n}\r`); await x.until(`${shell} bereit`, new RegExp(`bereit${n}`), 30_000); };
    await ready(1); if (shell === 'zsh') x.type('autoload -Uz compinit && compinit -u -D\r'); x.type(`${ps ? '.' : 'source'} "${file}"\r`); await ready(2);
    x.type('werkbank pee'); x.type('\t'); await x.until('Befehl ergänzt', /werkbank peers/); x.type('\r'); await x.until('peers läuft', /Noch ist niemand verbunden/);
    x.type('werkbank project hide Web'); x.type('\t'); await x.until('Name ergänzt', /hide .?Website[\s\S]*Namen/); x.type('\r');
    await until(`${shell}: ausgeblendet`, async () => (await json('projects')).find((p) => p.name.startsWith('Website')).hidden, 8000); await ready(3);
    x.type('werkbank project show W'); x.type('\t'); await x.until('Ausgeblendetes ergänzt', /show .?Website[\s\S]*Namen/); x.type('\r');
    await until(`${shell}: eingeblendet`, async () => !(await json('projects')).find((p) => p.name.startsWith('Website')).hidden, 8000);
    ok(`${shell} ergänzt Befehle und Namen mit Leerzeichen`, true); x.kill();
  }

  /* ---------------------------------------------------------------- Einladen im Terminal */
  there = gegenstelle(path.join(TMP, 'notebook'));
  await there.kern.hub.setup({ deviceName: 'Notebook', proxy: URL_ });
  const s = screen(['pair'], { cols: 80, rows: 60 });
  await s.until('Frage nach den Projekten', /Was darf die andere Seite sehen\?[\s\S]*› Alle Projekte, immer/);
  s.type('\x1b[B'); await s.until('Pfeil nach unten', /› Ausgewählte Projekte/); s.type('\r');
  await s.until('Liste', /0 von 4 gewählt/);
  s.type('\r'); await s.until('Hinweis ohne Auswahl', /Hake mindestens ein Projekt an/);
  s.type('kas'); await s.until('Suche', () => !/Leitstand/.test(s.text()) && /Kasse/.test(s.text())); s.type(' ');
  await s.until('angehakt', /\[×\] Kasse[\s\S]*1 von 4/); s.type('\x7f\x7f\x7fleit'); await s.until('zweite Suche', /Leitstand/); s.type(' '); await s.until('zwei', /2 von 4/); s.type('\r');
  await s.until('Frage nach dem Recht', /› Nur ansehen/); s.type('\x1b[B'); await s.until('Warnung vor arbeiten', /alles, was dein (Windows-Konto|Konto\s+auf diesem Rechner) kann/); s.type('\r');
  const linkOf = () => { const all = s.lines(), at = all.findIndex((l) => l.includes('/koppeln')); if (at < 0) return ''; let t = ''; for (let i = at; all[i]; i++) { t += all[i]; if (all[i].length < s.term.cols) break; } return /^\S+$/.test(t) ? t : ''; };
  const link = await s.until('Link', () => linkOf()); secrets.push(link.split('#')[1]);
  await s.until('QR-Code', () => s.text().includes('▀'));
  const qr = () => { const rows = s.cells().map((r) => r.map((x) => ({ ch: x.ch, dark: x.bg === 16, on: x.bg === 231 || x.bg === 16 }))), hit = rows.filter((r) => r.some((x) => x.on)); const from = hit[0].findIndex((x) => x.on), to = hit[0].findLastIndex((x) => x.on); return readQr(hit.map((r) => r.slice(from, to + 1))); };
  ok('QR-Code auf dem Schirm (80 Spalten) enthält genau den Link', qr() === link);
  s.resize(60, 60); await wait(500);
  ok('… auch nach dem Verkleinern auf 60 Spalten', linkOf() === link && qr() === link);
  s.resize(60, 24); await s.until('Hinweis auf die Fenstergröße', /zu klein/);
  ok('In einem zu kleinen Fenster steht der ganze Link und wie groß es sein müsste', linkOf() === link && /mindestens \d+ Spalten und \d+ Zeilen/.test(s.text().replace(/\s+/g, ' ')));
  s.resize(80, 60); await wait(300);
  const st = await cli(['status', '--json']), stText = await cli(['status']);
  ok('Ein anderes Terminal erfährt von der Kopplung, aber nicht den Link', JSON.parse(st.out).pairing === true && ![st.out, stText.out].some((x) => x.includes(secrets[0]) || x.includes('/koppeln')));
  const other = await cli(['peers', '--json']); ok('Vor der Bestätigung ist niemand verbunden', other.out.trim() === '[]');

  await there.kern.hub.join(link, { projects: 'keine', ids: [], level: 'lesen' });
  const code = await until('Ziffern drüben', () => there.kern.hub.state().pairing?.code);
  const digits = await s.until('Ziffern', () => /(\d{3}) (\d{3})/.exec(s.text())); secrets.push(code, `${code.slice(0, 3)} ${code.slice(3)}`);
  ok('Beide Seiten zeigen dieselben sechs Ziffern', digits[1] + digits[2] === code && /Zeigt Notebook dieselben Ziffern\?/.test(s.text()));
  ok('Der Link ist vom Schirm verschwunden', !s.text(true).includes('/koppeln'));
  s.type('\r'); await wait(700); ok('Enter bestätigt nichts', /dieselben Ziffern/.test(s.text()));
  s.type('j'); await s.until('Warten', /Warte auf die Bestätigung auf Notebook/);
  there.kern.hub.confirm(true);
  ok('Kopplung im Terminal abgeschlossen', (await s.exit) === 0 && /Verbunden mit Notebook\./.test(s.text(true)));
  ok('Danach stehen weder Link noch Ziffern im Verlauf des Terminals', !s.text(true).includes(link.slice(-20)) && !s.text(true).includes(`${code.slice(0, 3)} ${code.slice(3)}`));
  ok('Was erlaubt ist, steht am Ende da', /2 ausgewählte Projekte\. Darf arbeiten\./.test(flat(s)));

  /* ---------------------------------------------------------------- Bedienen von drüben */
  const k = there.kern, peerHere = () => k.hub.state().peers.find((p) => p.status !== 'getrennt'), far = (name) => k.mixed().projects.find((p) => p.peer && p.name === name);
  await until('Projekte drüben', () => far('Kasse') && far('Leitstand'));
  ok('Drüben sind genau die gewählten Projekte zu sehen', k.mixed().projects.filter((p) => p.peer).length === 2);
  const row = (await json('peers'))[0];
  ok('peers kennt die Verbindung', row.name === 'Notebook' && row.status === 'connected' && row.share.level === 'work' && row.share.projects === 'selected');
  const KASSE = path.join(PROJECTS, 'Kasse'), open = () => k.call('openShell', [{ projectId: far('Kasse').id, cwd: KASSE, cols: 90, rows: 25 }]);
  const sh = await open(); ok('Terminal auf dem Dienst geöffnet', sh.ok, sh.ok ? '' : JSON.stringify(sh.error));
  await k.call('viewing', [[sh.ptyId], '']);
  await until('Eingabezeile', () => (there.out.get(sh.ptyId)?.length ?? 0) > 1); await wait(700);
  // Auf einem frischen Server hat das Konto noch keine .zshrc. Dann fragt zsh wie bei jeder ersten Anmeldung, und die Frage muss drüben beantwortbar sein
  if (/zsh-newuser-install/.test(there.out.get(sh.ptyId))) { void k.call('write', [sh.ptyId, 'q']); await wait(700); ok('zsh fragt bei der ersten Anmeldung nach der Einrichtung; drüben beantwortet, geht es weiter', true); }
  const say = (x) => void k.call('write', [sh.ptyId, x + '\r']), heard = (re) => until(String(re), () => re.test((there.out.get(sh.ptyId) ?? '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')));
  say(windows ? 'echo ("fern" + (40+2)); (Get-Location).Path' : 'echo fern$((40+2)); pwd'); await heard(/fern42/); await heard(/Kasse/);
  ok('Tippen und lesen im entfernten Terminal', true);
  await until('Dienst sieht den Zuschauer', async () => (await json('peers'))[0].watching === 1);
  ok('peers sagt, dass drüben eine Sitzung offen ist', /hat gerade eine Sitzung von hier offen/.test((await cli(['peers'])).out));
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const put = await k.addImage(far('Kasse').id, PNG); if (!ok('Datei hinübergelegt', put.startsWith(DATA) && fs.readFileSync(put).equals(PNG))) throw new Error(`Abgelegt wurde: ${put || 'nichts'}; drüben gemeldet: ${there.toasts.slice(-3).join(' | ')}`);
  const big = randomBytes(6_000_000); fs.writeFileSync(path.join(path.dirname(put), 'gross.bin'), big);
  const asset = await until('Datei drüben in der Liste', () => k.mixed().assets.find((a) => a.name === 'gross.bin')), parts = [];
  for await (const d of (await k.hub.fileOf('asset', asset.id)).body) parts.push(d);
  ok('6 MB herübergeholt, Prüfsumme gleich', createHash('sha256').update(Buffer.concat(parts)).digest('hex') === createHash('sha256').update(big).digest('hex'));
  const thumb = async () => { const f = await k.hub.fileOf('thumb', k.mixed().assets.find((a) => a.kind === 'image' && a.size === PNG.length).id), b = []; for await (const d of f.body) b.push(d); return { type: f.type, b: Buffer.concat(b) }; };
  const tn = await thumb(); ok('Vorschaubild kommt vom Dienst', tn.b.length > 60 && tn.b.readUInt16BE(0) === 0xffd8, `${tn.type}, ${tn.b.length} Byte`);

  /* ---------------------------------------------------------------- Rechte */
  const share = await cli(['share', 'note', '--projects', 'Kasse', '--level', 'view']);
  ok('Freigabe ohne Rückfrage geändert', share.code === 0 && /1 ausgewähltes Projekt\. Darf nur ansehen\./.test(share.out), share.err.trim());
  await until('Recht drüben', () => peerHere().granted?.level === 'lesen' && !far('Leitstand'));
  const before = there.out.get(sh.ptyId).length; say('echo verboten'); await wait(700);
  ok('Tippen kommt danach nicht mehr an', !/verboten/.test(there.out.get(sh.ptyId).slice(before)));
  ok('Neue Terminals gehen nicht mehr auf', !(await open()).ok);
  await cli(['share', 'Notebook', '--projects', 'all', '--level', 'work']); await until('Recht wieder da', () => peerHere().granted?.level === 'arbeiten' && far('Leitstand'));
  say(windows ? 'echo ("wieder" + 1)' : 'echo wieder$((1))'); await heard(/wieder1/); ok('Mit dem Recht geht es im selben Terminal weiter', true);
  for (const [args, want] of [[['share', 'Niemand', '--projects', 'all', '--level', 'view'], /gibt es nicht/], [['share', 'Notebook', '--projects', 'Kase', '--level', 'view'], /gibt es hier nicht/], [['pair', '--projects', 'none', '--level', 'view'], /Terminal|ohne Projekte/]]) { const r = await cli(args); ok(`Abgelehnt: ${args.slice(0, 3).join(' ')}`, r.code > 0 && want.test(r.err)); }

  /* ---------------------------------------------------------------- Leitung kappen, Neustart */
  line.closed = true; line.cut();
  await until('offline', async () => (await json('status')).connections.proxyStatus === 'offline');
  ok('Ohne Netz sagt status, dass der Proxy fehlt', /Keine Verbindung zu 127\.0\.0\.1[\s\S]*antwortet nicht\. Prüf, ob dieser Rechner im Internet ist/.test((await cli(['status'])).out));
  line.closed = false;
  await until('wieder verbunden', async () => (await json('peers'))[0].status === 'connected' && peerHere().status === 'verbunden', 60_000);
  say(windows ? 'echo ("nach" + "her")' : 'echo nach""her'); await heard(/nachher/); ok('Nach dem Ausfall läuft dasselbe Terminal weiter', true);
  // Ohne den Weckruf fiele dem Dienst die tote Leitung zum Proxy erst nach 90 Sekunden auf, und bis dahin käme kein Anruf bei ihm an.
  // Im Protokoll steht das nicht immer: Verbindet er sich binnen 50 ms neu, fasst der Hub beides zusammen
  // Der Dienst wacht einen Augenblick später auf: Dann hält ihn der Proxy noch für da, und der erste Anruf läuft ins Leere. Der nächste darf nicht erst nach einer Minute kommen
  const slept = Date.now();
  line.freeze(); k.wakeUp(); await wait(400); service.stdin.write('wake\n');
  await until('Terminal antwortet nach dem Aufwachen', async () => { say(windows ? 'echo ("aufge" + "wacht")' : 'echo aufge""wacht'); await wait(500); return /aufgewacht/.test(there.out.get(sh.ptyId) ?? ''); }, 60_000);
  ok('Aufwachen ersetzt tote Leitungen gleich', Date.now() - slept < 45_000 && /Ruhezustand/.test(fs.readFileSync(path.join(DATA, 'protokoll.log'), 'utf8')), `${((Date.now() - slept) / 1000).toFixed(1)} s`);

  const agent = await k.call('newSession', [{ projectId: far('Leitstand').id, cwd: path.join(PROJECTS, 'Leitstand'), cols: 90, rows: 25 }]);
  ok('Agent von drüben gestartet', agent.ok, agent.ok ? '' : JSON.stringify(agent.error));
  await k.call('viewing', [[agent.ptyId], agent.sessionId]);
  await until('Frage nach dem Vertrauen', () => /Trust this folder\?/.test(there.out.get(agent.ptyId) ?? '')); await wait(6000);
  const mine = async () => (await k.call('terms', [])).find((x) => x.id === agent.ptyId);
  ok('Fragt Claude nach dem Vertrauen in den Ordner, wartet die Sitzung offen, und die Frage steht drüben', (await json('status')).agents.open === 1 && (await mine())?.exited === false && !/Claude-Probe arbeitet/.test(there.out.get(agent.ptyId)));
  void k.call('write', [agent.ptyId, '1']); await until('Antwort von drüben kommt an', () => /Claude-Probe arbeitet/.test(there.out.get(agent.ptyId)));
  await until('Sitzung drüben bei der Arbeit', () => k.mixed().sessions.some((x) => x.live?.status === 'busy'), 10_000);
  ok('Von drüben beantwortet, arbeitet sie weiter', (await json('status')).agents.working === 1 && (await json('projects')).find((p) => p.name === 'Leitstand').running === 1);
  { const w = writtenSession(path.join(HOME, '.claude'), path.join(PROJECTS, 'Leitstand')), read = await readFrom(k, w.id, until); ok('Was man mitten in der Arbeit schickt, steht von drüben gelesen im Verlauf, Fremdes nicht', read.join('|') === w.turns.join('|'), read.join('|')); }
  /* ---------------------------------------------------------------- Verbrauch */
  const pc = peerHere().id, H = 3_600_000, hours = [Date.now() - 24 * H, Math.floor(Date.now() / H - 1) * H, Date.now() + 60_000]; // Gezählt wird je volle Stunde: Läge die Grenze mitten in einer, ginge es kurz nach voller Stunde schief
  const used = await until('Tokens drüben', async () => { const u = await k.call('usage', [pc, hours]); return u.ready === 1 && u.bars[1][0] > 0 && u; }, 60_000);
  ok('Der Dienst zählt Tokens und nennt sie drüben je Abschnitt, Projekt und Modell', JSON.stringify(used.bars) === '[[0,0,0,0,0],[1234,0,3,5000,70]]' && used.projects.length === 1 && used.projects[0].id === far('Leitstand').id && used.models[0].model === 'claude-opus-5-6', JSON.stringify(used.bars));
  const args = fs.readFileSync(path.join(HOME, 'claude-args.txt'), 'utf8').split('\n'), line_ = args[args.lastIndexOf('--settings') + 1];
  ok('Eine Sitzung bekommt die stumme Statuszeile mit', /limits-statuszeile/.test(line_) && JSON.parse(fs.readFileSync(line_, 'utf8')).statusLine.type === 'command', line_);
  const box = line_.replace(/-statuszeile.*$/, ''), report = (n, spent) => fs.writeFileSync(path.join(box, `${spent}.json`), JSON.stringify({ session_id: 'x', cost: { total_api_duration_ms: spent }, rate_limits: { five_hour: { used_percentage: n, resets_at: Math.floor(Date.now() / 1000) + 9000 } } }));
  const was = (await json('peers'))[0].share; await cli(['share', 'note', '--projects', 'Kasse,Leitstand', '--level', 'work']);
  report(41, 1); await wait(1500); ok('Bei ausgewählten Projekten bleiben die Limits hier', k.mixed().accounts.length === 0 && (await json('peers'))[0].share.limits === false);
  const on = await cli(['share', 'note', '--limits', 'on']); ok('--limits allein lässt Projekte und Recht stehen', on.code === 0 && /Darf arbeiten\. Sieht auch die Limits deines Claude-Kontos\./.test(on.out.replace(/\s+/g, ' ')), on.err.trim());
  await until('Limits drüben', () => k.mixed().accounts[0]?.limits[0]?.used === 41); report(42, 2); await until('neuer Wert drüben', () => k.mixed().accounts[0]?.limits[0]?.used === 42); ok('Danach stehen sie drüben, und ein neuer Wert kommt von selbst', true);
  await cli(['share', 'note', '--limits', 'off']); await until('Limits drüben weg', () => k.mixed().accounts.length === 0); ok('--limits off nimmt sie sofort zurück', true);
  if (was.projects === 'all') await cli(['share', 'note', '--projects', 'all', '--level', was.level]);

  const refuse = screen(['service', 'stop']); await refuse.until('Rückfrage', /Gerade arbeitet ein Agent[\s\S]*Trotzdem\?/); refuse.type('n'); await refuse.exit;
  ok('service stop fragt nach, solange ein Agent arbeitet, und n lässt alles laufen', /Der Dienst läuft weiter/.test(refuse.text(true)) && service.exitCode === null);
  // Aktualisieren und Entfernen rufen diesen Befehl auf und erfahren nur seinen Ausgang
  ok('… und der Ausgang sagt, dass nicht beendet wurde', refuse.code !== 0, `Ausgang ${refuse.code}`);
  const below = (pids) => new Promise((r) => execFile('pgrep', ['-P', pids.join()], (_e, o) => r(String(o).split('\n').filter(Boolean).map(Number))));
  const hosts = windows ? [] : await below([service.pid]), kids = windows ? [] : await below(hosts);
  // Gekoppelt, verbunden, mit offenem Terminal und Agent: Mehr als jetzt öffnet der Dienst nie
  if (!windows) { const ports = await new Promise((r) => execFile('lsof', ['-nP', '-a', '-p', [service.pid, ...hosts].join(), '-i'], (e, o) => r(e?.code === 'ENOENT' ? undefined : String(o)))); if (ports === undefined) console.log('                lsof gibt es hier nicht'); else ok('Auch im vollen Betrieb wartet kein Port auf Anrufe', /ESTABLISHED/.test(ports) && !/LISTEN|UDP/.test(ports), ports.split('\n').filter((l) => /LISTEN|UDP/.test(l)).join('; ')); }
  const t1 = Date.now(), stop = await cli(['service', 'stop', '--yes']);
  ok('service stop --yes beendet ihn sauber', stop.code === 0 && (await ended(service)) === 0, `${Date.now() - t1} ms`);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  ok('Danach läuft kein Terminal mehr, Token und Socket sind weg', (windows || kids.length >= 2) && !kids.some(alive) && !fs.existsSync(path.join(DATA, 'dienst.token')) && !fs.existsSync(path.join(DATA, 'dienst.sock')), `${kids.length} gesehen, ${kids.filter(alive).length} übrig`);
  await until('Hilfsprozesse der Terminals beendet', () => !hosts.some(alive), 12_000); ok('Auch ihre Hilfsprozesse räumen sich weg', true);
  await until('drüben offline', () => peerHere().status !== 'verbunden');
  await startService(); await until('nach dem Neustart verbunden', async () => (await json('peers'))[0]?.status === 'connected', 60_000);
  // Der Dienst zählt die Leitung ab dem Gruß, die andere Seite erst, wenn sein ganzer Stand da ist: Auf beide warten
  await until('auch drüben wieder verbunden', () => peerHere().status === 'verbunden'); const kept = (await json('peers'))[0];
  ok('Nach dem Neustart steht die Verbindung von selbst, mit derselben Freigabe', kept.status === 'connected' && kept.share.level === 'work', `${kept.status}, ${kept.share.level}`);

  if (!windows) {
    const lost = await k.call('newSession', [{ projectId: far('Leitstand').id, cwd: path.join(PROJECTS, 'Leitstand'), cols: 90, rows: 25 }]); await k.call('viewing', [[lost.ptyId], lost.sessionId]);
    await until('Frage nach dem Vertrauen', () => /Trust this folder\?/.test(there.out.get(lost.ptyId) ?? '')); void k.call('write', [lost.ptyId, '1']); await until('Agent arbeitet', async () => (await json('status')).agents.working === 1);
    const orphans = await below(await below([service.pid])); service.kill('SIGKILL'); await ended(service); await startService(); // ohne Pause, wie es ein Aufseher tut
    ok('Nach kill -9 mit offener Sitzung läuft er gleich wieder und zählt sie nicht als seine', orphans.length > 0 && (await json('status')).agents.open === 0, `${orphans.length} Prozesse waren offen`);
    await until('verwaister Agent beendet', () => !orphans.some(alive), 12_000); ok('… und der verwaiste Agent ist weg', true);
    await until('verbunden', async () => (await json('peers'))[0]?.status === 'connected' && peerHere().status === 'verbunden', 60_000);
    const fresh = await open(); ok('… ein neues Terminal geht von drüben auf', fresh.ok, fresh.ok ? '' : JSON.stringify(fresh.error)); void k.call('closeTerm', [fresh.ptyId]);
  }

  /* ---------------------------------------------------------------- Trennen, dann andersherum mit Zugangscode */
  const keep = screen(['unpair', 'Notebook']); await keep.until('Rückfrage', /Verbindung zu Notebook trennen\?/); keep.type('n');
  ok('Trennen, mit n beantwortet: Ausgang 1, und die Verbindung bleibt', (await keep.exit) === 1 && /Die Verbindung bleibt/.test(keep.text(true)) && (await json('peers'))[0]?.status === 'connected');
  const cut = screen(['unpair']); await cut.until('Rückfrage', /Verbindung zu Notebook trennen\?|› Notebook/); if (/› Notebook/.test(cut.text())) cut.type('\r'); await cut.until('Rückfrage', /Verbindung zu Notebook trennen\?/); cut.type('j');
  ok('Trennen nach Rückfrage', (await cut.exit) === 0 && /Getrennt\. Notebook sieht nichts mehr/.test(cut.text(true)));
  await until('drüben gemeldet', () => k.hub.state().peers[0]?.status === 'getrennt'); await until('drüben ist nichts mehr zu sehen', () => !far('Kasse'), 3000); ok('Die andere Seite erfährt es, und zu sehen ist dort nichts mehr', (await json('peers')).length === 0);

  proxy.kill(); await ended(proxy); await startProxy(CODE); line.cut(); secrets.push(CODE);
  await until('Proxy verlangt den Code', async () => /config proxy-code/.test((await cli(['status'])).out));
  ok('status sagt, dass der Proxy einen Zugangscode verlangt und wie man ihn einträgt', /verlangt einen Zugangscode/.test((await cli(['status'])).out.replace(/\s+/g, ' ')));
  const find = async (id) => (await json('doctor')).checks.find((x) => x.id === id);
  let a1 = await find('access'); ok('doctor sagt es auch', a1.state === 'bad' && /verlangt einen Zugangscode.*config proxy-code/.test(a1.text), a1.text);
  await cli(['config', 'connections', 'off']); a1 = await find('access'); ok('… und schon, bevor Verbindungen eingeschaltet sind', a1.state === 'bad' && /verlangt einen Zugangscode/.test(a1.text), a1.text);
  const first = screen(['pair', '--projects', 'all', '--level', 'view', '--no-qr']); await first.until('pair fragt nach dem Code', /verlangt einen Zugangscode[\s\S]*Zugangscode für/); first.type('falsch-falsch\r');
  await first.until('falscher Code', /nimmt diesen Zugangscode nicht an, gespeichert wurde er nicht/, 30_000); first.type(CODE + '\r'); await first.until('danach die Einladung', () => first.text().includes('/koppeln'), 30_000);
  ok('pair fragt gleich nach dem Zugangscode, sagt, wenn er falsch ist, und lädt danach ein', true); ok('Beim Link steht, dass der Zugangscode darin nicht abläuft', /Zugangscode darin läuft nicht ab/.test(flat(first))); first.type('\x1b'); await first.exit; secrets.push('falsch-falsch');
  await cli(['config', 'proxy-code', '--reset']); await until('wieder ohne Code', async () => (await json('config'))['proxy-code'] === false);
  const ask = screen(['config', 'proxy-code']); await ask.until('Frage', /Zugangscode für 127\.0\.0\.1/); ask.type(CODE); await ask.until('verdeckt', /••••/); ask.type('\r');
  ok('Zugangscode verdeckt eingegeben', (await ask.exit) === 0 && !ask.raw.includes(CODE) && (await json('config'))['proxy-code'] === true, ask.text(true).split('\n').pop());
  const typo = await cli(['config', 'proxy-code'], { input: CODE.toUpperCase() }), short = await cli(['config', 'proxy-code'], { input: 'kurz' });
  ok('Ein falscher verdrängt den richtigen nicht', typo.code === 1 && /nimmt diesen Zugangscode nicht an/.test(typo.err) && short.code === 1 && /8 bis 64/.test(short.err) && (await json('config'))['proxy-code'] === true, `${typo.err.trim()} | ${short.err.trim()}`);
  secrets.push(CODE.toUpperCase());
  await k.hub.setup({ code: CODE });
  await until('mit Code erreichbar', async () => (await json('status')).connections.proxyStatus === 'connected');
  ok('doctor ist wieder zufrieden', (await find('access')).state === 'ok');
  for (const id of k.hub.state().peers.map((p) => p.id)) k.hub.remove(id);
  const inv = await k.hub.invite({ projects: 'alle', ids: [], level: 'lesen' }); secrets.push(inv.link.split('#')[1]);
  const j = screen(['join']); await j.until('Frage nach dem Link', /Welchen Link hast du bekommen\?/);
  j.type('unsinn\r'); await j.until('Unvollständig', /nicht vollständig/); j.type('\x15');
  j.type(`\x1b[200~${inv.link}\x1b[201~`); await j.until('Link verdeckt', /•••/); j.type('\r');
  await j.until('Freigabe', /Was zeigst du von diesem Rechner\?/); j.type('3'); await j.until('Nichts', /› Nichts/); j.type('\r');
  const code2 = await until('Ziffern', () => k.hub.state().pairing?.code); secrets.push(code2, `${code2.slice(0, 3)} ${code2.slice(3)}`);
  await j.until('Ziffern im Terminal', () => j.text().includes(`${code2.slice(0, 3)} ${code2.slice(3)}`)); k.hub.confirm(true); await wait(600); j.type('j');
  ok('Beitreten im Terminal mit eingefügtem Link', (await j.exit) === 0 && /Verbunden mit Notebook/.test(j.text(true)) && !j.raw.includes(secrets.at(-3).slice(0, 40)), j.code ? j.text(true).slice(-200) : '');
  ok('Zu sehen gibt es von hier nichts', (await json('peers'))[0].share.projects === 'none' && !k.mixed().projects.some((p) => p.peer));

  if (!windows) {
    const inv2 = await k.hub.invite({ projects: 'alle', ids: [], level: 'lesen' }); secrets.push(inv2.link.split('#')[1]);
    const file = path.join(TMP, 'link.txt'); fs.writeFileSync(file, inv2.link + '\n');
    const piped = new Schirm('/bin/sh', ['-c', `"${process.execPath}" "${CLI}" join - --projects none < "${file}"`], { env });
    await until('schon verbunden', () => piped.code !== undefined); // dieselbe Gegenstelle ein zweites Mal
    ok('Link über stdin: Er kommt an, und wer schon verbunden ist, erfährt es', piped.code !== 0 && /schon verbunden|Kopplung/.test(piped.text(true)), piped.text(true).split('\n')[0]);
    k.hub.cancelPairing();
  }
  const again = screen(['pair', '--projects', 'all', '--level', 'view', '--no-qr']); await again.until('Link', /\/koppeln/); again.type('\x1b'); const left = await again.exit;
  ok('Esc zieht die Einladung zurück', left === 1 && /Abgebrochen/.test(again.text(true)) && !(await json('status')).pairing);
  for (const [what, link, want] of [['ohne Zugangscode', (l) => l.split('~')[0], /verlangt einen Zugangscode[\s\S]*config proxy-code/], ['mit veraltetem Zugangscode', (l) => l, /nimmt den Zugangscode aus dieser Einladung nicht an[\s\S]*neue Einladung/]]) {
    for (const p of await json('peers')) await cli(['unpair', p.name, '--yes']);
    for (const p of k.hub.state().peers) k.hub.remove(p.id);
    const inv3 = await k.hub.invite({ projects: 'alle', ids: [], level: 'lesen' }); secrets.push(inv3.link.split('#')[1]);
    await cli(['config', 'proxy-code', '--reset']); proxy.kill(); await ended(proxy); await startProxy(what.startsWith('ohne') ? CODE : 'Neuer-' + CODE.slice(0, 40)); line.cut();
    const no = screen(['join', '--projects', 'none']); await no.until('Frage nach dem Link', /Welchen Link hast du bekommen\?/); no.type(link(inv3.link) + '\r');
    ok(`join ${what} sagt, woran es liegt und was hilft`, (await no.exit) === 1 && want.test(flat(no)), flat(no).slice(-230)); k.hub.cancelPairing();
  }
  proxy.kill(); await ended(proxy); await startProxy(CODE); line.cut(); const back = screen(['config', 'proxy-code']); await back.until('Frage', /Zugangscode für/); back.type(CODE + '\r'); await back.exit; ok('Der richtige Zugangscode ist eingetragen', back.code === 0, flat(back).slice(-120));
  await until('wieder verbunden', async () => { await cli(['config', 'connections', 'on']); return (await json('status')).connections.proxyStatus === 'connected'; }).catch(async (e) => { console.error((await cli(['status'])).out, (await cli(['logs', '-n', '12'])).out, proxy.exitCode); throw e; });
  const hang = screen(['pair', '--projects', 'all', '--level', 'view']); await hang.until('Link', /\/koppeln/); hang.kill(); await until('Einladung verfallen', async () => !(await json('status')).pairing);
  ok('Wird das Terminal geschlossen, gilt die Einladung nicht mehr', true);
  if (!windows) {
    const cutOff = screen(['pair', '--projects', 'all', '--level', 'view', '--no-qr']), l4 = await cutOff.until('Link', () => /\/koppeln\S*#(\S+)/.exec(cutOff.text())); secrets.push(l4[1]);
    const names = (await json('peers')).map((p) => p.name).join(); service.kill('SIGTERM'); const over = await ended(service), left3 = await cutOff.exit;
    ok('SIGTERM während einer Kopplung: Der Dienst endet sauber, das Terminal sagt es und räumt den Link weg', over === 0 && left3 === 3 && /wurde beendet, während dieser Befehl lief/.test(flat(cutOff)) && !cutOff.text(true).includes('/koppeln'), `${over}, ${left3}`);
    await startService(); ok('… danach ist nichts halb gekoppelt', !(await json('status')).pairing && (await json('peers')).map((p) => p.name).join() === names);
  }
  const j2 = spawn(process.execPath, [CLI, 'pair', '--json', '--projects', 'all', '--level', 'view'], { env }); let jout = ''; j2.stdout.on('data', (d) => { jout += d; });
  ok('pair ohne Terminal lehnt ab, weil niemand Ziffern vergleichen könnte (Ausgang 2)', (await ended(j2)) === 2 && JSON.parse(jout).error.key === 'pair.noTerminal');

  /* ---------------------------------------------------------------- Zwei Dienste */
  {
  /** Ein zweiter Dienst namens Keller koppelt sich, gern auch neu aufgesetzt: neuer Datenordner, neue Kennung, derselbe Name */
  const cellar = async (dir) => {
    const env2 = { ...env, WERKBANK_DATA: path.join(TMP, dir) }, second = spawn(process.execPath, [CLI, 'run', '--supervised'], { env: env2, stdio: ['pipe', 'ignore', 'ignore'] });
    const cli2 = (args) => cli(args, { env: { WERKBANK_DATA: env2.WERKBANK_DATA } }); await until('zweiter Dienst', async () => (await cli2(['status'])).code === 0);
    await cli2(['config', 'name', 'Keller']); await cli2(['config', 'proxy', URL_]);
    const p2 = screen(['pair', '--projects', 'all', '--level', 'view', '--no-qr'], { rows: 50 }), l2 = await p2.until('Link', () => { const m = /http\S+\/koppeln\S+(\n\S{40,})*/.exec(p2.text()); return m && m[0].replace(/\n/g, ''); }); secrets.push(l2.split('#')[1]);
    const q2 = new Schirm(process.execPath, [CLI, 'join', '--projects', 'none'], { env: env2, rows: 50 }); await q2.until('Frage nach dem Link', /Welchen Link hast du bekommen\?/); q2.type(l2 + '\r');
    for (const x of [p2, q2]) secrets.push((await x.until('Ziffern', () => /(\d{3} \d{3})/.exec(x.text())))[1]); await wait(600); p2.type('j'); q2.type('j');
    const codes = [await p2.exit, await q2.exit]; second.stdin.end(); await ended(second); return { p2, q2, codes };
  };
  const { p2, q2, codes: coupled } = await cellar('dienst2');
  ok('Zwei Dienste koppeln sich, und beide sagen, warum es danach still bleibt', coupled.every((c) => c === 0) && [p2, q2].every((x) => /hat sich noch nicht gemeldet\..*Dienste lassen sich bedienen, rufen aber niemanden an/.test(flat(x))), flat(q2).slice(-160));
  ok('… und peers sagt es auch, statt nur „offline“', /Keller Hat sich noch nie gemeldet .*rufen aber niemanden an/.test((await cli(['peers'])).out.replace(/\s+/g, ' ')) && (await json('peers')).find((p) => p.name === 'Keller').lastSeen === null);
  const earlier = (await json('peers'))[0].id, renewed = await cellar('dienst2-neu'), reborn = (await json('peers')).find((p) => p.id !== earlier);
  ok('Derselbe Rechner, neu aufgesetzt: pair nennt für den nächsten Befehl gleich die Kennung, denn den Namen gibt es zweimal', renewed.codes.every((c) => c === 0) && reborn?.name === 'Keller' && flat(renewed.p2).includes(reborn.id.slice(0, 6)), flat(renewed.p2).slice(-300));
  const double = await cli(['rename', 'Keller', 'Dachboden']), ids = (await json('peers')).map((p) => p.id.slice(0, 6)), said = double.err.replace(/\s+/g, ' ');
  ok('Zwei gleiche Namen: Die Meldung nennt beide Kennungen samt Zustand, peers auch, und mit der Kennung geht es', double.code === 1 && ids.length === 2 && ids.every((x) => said.includes(x)) && (said.match(/\(Hat sich noch nie gemeldet\)/g) ?? []).length === 2 && /Nenne statt des Namens die Kennung/.test(said) && ids.every(((out) => (x) => out.includes(x))((await cli(['peers'])).out)), said);
  const choose = screen(['unpair']); await choose.until('Auswahl', /Welche Verbindung willst du trennen/); const seen = flat(choose); choose.type('\x1b'); await choose.exit;
  ok('… die Auswahl unterscheidet sie auch', ids.every((x) => seen.includes(`(${x})`)), seen);
  const back = await cli(['rename', reborn.id.slice(0, 6), 'Keller neu']); ok('… Umbenennen über die Kennung trifft den richtigen', back.code === 0 && (await json('peers')).find((p) => p.id === reborn.id).name === 'Keller neu' && (await json('peers')).find((p) => p.id !== reborn.id).name === 'Keller', back.err);
  }

  /* ---------------------------------------------------------------- Standardproxy: Er steht allen offen. Seine Adresse führt hier zum Proxy des Tests, siehe umleiten.cjs */
  {
  const OWN = 'Eigener-' + randomBytes(12).toString('hex'), DATA3 = path.join(TMP, 'dienst3'), env3 = { ...env, WERKBANK_DATA: DATA3, WB_STANDARDPROXY: String(road.address().port), NODE_OPTIONS: `${env.NODE_OPTIONS} --require "${path.join(ROOT, 'test/umleiten.cjs').replaceAll('\\', '/')}"` };
  const accept = async (codes) => { proxy.kill(); await ended(proxy); await startProxy(codes); line.cut(); }; await accept(`${PUBLIC_CODE},${OWN}`);
  const third = spawn(process.execPath, [CLI, 'run', '--supervised'], { env: env3, stdio: ['pipe', 'pipe', 'pipe'] }); let said3 = ''; for (const s of [third.stdout, third.stderr]) s.on('data', (d) => { said3 += d; });
  const cli3 = (args, o) => cli(args, { ...o, env: env3 }), json3 = async (...a) => JSON.parse((await cli3([...a, '--json'])).out), access3 = async () => (await json3('doctor')).checks.find((x) => x.id === 'access'); await until('dritter Dienst', async () => (await cli3(['status'])).code === 0);
  await cli3(['config', 'claude-path', CLAUDE]);
  const row = (await cli3(['config'])).out.split('\n').find((l) => l.startsWith('proxy-code')), a3 = await access3();
  ok('Standardproxy ohne eigenen Zugangscode: weder config noch doctor stellt es als Mangel hin', /nicht nötig/.test(row) && a3.state === 'ok' && !/kein Zugangscode/.test((await cli3(['status'])).out), `${row} | ${a3.text}`);
  const asked = /Zugangscode/, invite3 = async (what, first = async () => {}) => {
    const s = new Schirm(process.execPath, [CLI, 'pair', '--projects', 'all', '--level', 'view'], { env: env3, cols: 120, rows: 60 }); await first(s);
    const link = (await until(what, () => { const m = /http\S+\/koppeln\S+(\n\S{40,})*/.exec(s.text()); return m && m[0].replace(/\n/g, ''); })), code = qrOn(s), shown = flat(s); s.type('\x1b'); await s.exit; secrets.push(link.split('#')[1]);
    return { link, code, shown, raw: s.raw, inside: Buffer.from(link.split('~')[1] ?? '', 'base64url').toString('latin1') };
  };
  const plain = await invite3('Link ohne Frage'); ok('pair fragt dort nicht nach einem Zugangscode und warnt auch nicht vor dem im Link', !asked.test(plain.shown) && plain.code === plain.link, plain.shown.slice(0, 200).replace(/http\S+/g, '…'));
  const kept = await cli3(['config', 'proxy-code'], { input: OWN }); await until('mit eigenem Code verbunden', async () => (await json3('status')).connections.proxyStatus === 'connected');
  const mine = await invite3('Link trotz eigenem Code'), log3 = () => fs.readdirSync(DATA3).filter((f) => f.startsWith('protokoll')).map((f) => fs.readFileSync(path.join(DATA3, f), 'latin1')).join('') + said3;
  const forms = [OWN, ...[0, 1, 2].map((n) => Buffer.from('x'.repeat(n) + OWN).toString('base64url').slice(n ? 4 : 0, -4))], leaks = (s) => forms.some((f) => s.includes(f));
  ok('Eigener Zugangscode am Standardproxy: Er ist gespeichert, steht aber weder im Link noch im QR-Code, in der Ausgabe oder im Protokoll', kept.code === 0 && (await json3('config'))['proxy-code'] === true && mine.code === mine.link && !asked.test(mine.shown) && !mine.inside.includes(OWN) && ![mine.link, mine.raw, kept.out, kept.err, (await cli3(['status'])).out, log3()].some(leaks));
  ok('… im Link steckt der öffentliche', mine.inside.includes(PUBLIC_CODE) && plain.inside.includes(PUBLIC_CODE));
  await accept(PUBLIC_CODE); await until('eigener abgelehnt', async () => /nimmt den gespeicherten Zugangscode nicht an/.test((await json3('status')).connections.problem ?? ''));
  const freed = await invite3('Link, nachdem der eigene weg ist', async (s) => { await s.until('Frage', /Dieser Proxy braucht keinen eigenen/); s.type('\r'); });
  ok('Nimmt er den eigenen nicht mehr an, genügt eine leere Eingabe: Er wird entfernt, und die Einladung steht da', freed.link.includes('/koppeln') && (await json3('config'))['proxy-code'] === false);
  await accept(OWN); await until('Fassung abgelehnt', async () => /nimmt diese Fassung von Werkbank nicht mehr an/.test((await json3('status')).connections.problem ?? ''));
  const old = new Schirm(process.execPath, [CLI, 'pair', '--projects', 'all', '--level', 'view'], { env: env3 }), oldExit = await old.exit, a4 = await access3();
  ok('Lehnt er den öffentlichen ab, raten pair und doctor zur neuesten Fassung und nennen config proxy-code, ohne zu fragen', oldExit === 1 && /neueste.*config proxy-code/.test(flat(old)) && !/Zugangscode für/.test(flat(old)) && a4.state === 'bad' && /neueste/.test(a4.text), `${oldExit}: ${flat(old).slice(-260)}`);
  third.stdin.end(); await ended(third); await accept(CODE);
  }

  /* ---------------------------------------------------------------- Vordergrund, Ende, Geheimnisse */
  if (!windows) { service.kill('SIGTERM'); ok('SIGTERM beendet sauber', (await ended(service)) === 0); } else { service.stdin.end(); ok('Ende von stdin beendet sauber', (await ended(service)) === 0); }
  // Der Schlüssel ist weg: unter Windows ein Block, den DPAPI nicht aufbekommt, sonst fehlt die Datei
  const remoteFile = path.join(DATA, 'remote.json'), keyFile = path.join(DATA, 'schluessel'), saved = JSON.parse(fs.readFileSync(remoteFile, 'utf8')), before2 = saved.identity.id;
  if (windows) fs.writeFileSync(remoteFile, JSON.stringify({ ...saved, identity: { ...saved.identity, key: 'w1:AAAA' } })); else fs.renameSync(keyFile, keyFile + '.weg');
  await startService(); const lost = (await cli(['status'])).out.replace(/\s+/g, ' ');
  ok('Fehlt der Schlüssel, sagt status warum und was hilft', (windows ? /Windows kann den gespeicherten Schlüssel/ : /Die Datei „schluessel“ im Datenordner fehlt/).test(lost) && /connections off.*connections on/.test(lost) && (windows || !/Windows/.test(lost)), lost.slice(-420));
  const silent = screen(['pair', '--projects', 'all', '--level', 'view', '--no-qr']), on1 = await cli(['config', 'connections', 'on']);
  ok('Weder pair noch ein bloßes „on“ macht still einen neuen, der alle Kopplungen löst', (await silent.exit) === 1 && /entschlüsseln/.test(flat(silent)) && on1.code === 1 && (await json('status')).id === before2, flat(silent).slice(-160));
  const online = async (what) => { await until(what, async () => (await json('status')).connections.proxyStatus === 'connected'); return json('status'); };
  if (!windows) {
    service.kill('SIGTERM'); await ended(service); fs.renameSync(keyFile + '.weg', keyFile); await startService(); const s = await online('mit der alten Datei verbunden');
    ok('Liegt die alte Datei wieder da, ist nach einem Neustart alles beim Alten', s.id === before2 && s.peers.some((p) => p.name === 'Keller' && p.status !== 'removed'), s.peers.map((p) => p.status).join());
    service.kill('SIGTERM'); await ended(service); fs.rmSync(keyFile); await startService();
  }
  for (const v of ['off', 'on']) await cli(['config', 'connections', v]);
  if (!windows) { await until('Zugangscode verlangt', async () => /verlangt einen Zugangscode/.test((await json('status')).connections.problem ?? '')); await cli(['config', 'proxy-code'], { input: CODE }); }
  const renewed = await online('mit neuem Schlüssel verbunden'); ok('Ohne sie entsteht mit off und on ein neuer Schlüssel, und peers zeigt die alten Kopplungen als getrennt', renewed.id !== before2 && renewed.peers.length > 0 && renewed.peers.every((p) => p.status === 'removed'), renewed.peers.map((p) => p.status).join());
  if (!windows) { service.kill('SIGTERM'); await ended(service); } else { service.stdin.end(); await ended(service); }
  const front = screen(['run']); await front.until('läuft', /Werkbank läuft in diesem Terminal/); await until('antwortet', async () => (await cli(['status'])).code === 0);
  await until('verbunden', async () => (await json('status')).connections.proxyStatus === 'connected');
  front.type('\x03'); ok('Im Vordergrund beendet Strg+C', (await front.exit) === 0 && /Beendet/.test(front.text(true)));

  const log = fs.readdirSync(DATA).filter((f) => f.startsWith('protokoll')).map((f) => fs.readFileSync(path.join(DATA, f), 'utf8')).join('');
  const words = [...secrets, 'Notebook', 'Keller', 'Büro-Server', 'Kasse', 'Leitstand', PROJECTS, HOME, '/koppeln'];
  ok('Im Protokoll steht nichts davon: Link, Ziffern, Zugangscode, Namen, Ordner', !words.some((w) => log.includes(w)), `${log.split('\n').length} Zeilen, geprüft auf ${words.length} Wörter; gefunden: ${words.map((w, i) => (log.includes(w) ? i : -1)).filter((i) => i >= 0)}`);
  ok('Dass der Zugangscode fehlt, steht im Protokoll, statt nach einem Ausfall auszusehen', /verlangt einen Zugangscode/.test(log) && /antwortet nicht/.test(log));
  ok('Auch auf stdout und stderr des Dienstes nicht', !words.some((w) => service.said.includes(w)));
  const files = fs.readdirSync(DATA).filter((f) => fs.statSync(path.join(DATA, f)).isFile() && f !== 'schluessel').map((f) => fs.readFileSync(path.join(DATA, f), 'latin1')).join('');
  ok('Der Zugangscode liegt nur verschlüsselt auf der Platte', !files.includes(CODE)); ok('Keine unerwarteten Fehler im Protokoll', !/ ! /.test(log), log.split('\n').filter((l) => / ! /.test(l)).slice(0, 5).join(' | '));
} catch (e) { ok(`Abbruch: ${e.message}`, false); if (process.env.WB_LAUT) { const x = e.cause?.text?.(true) ?? ''; console.error(e.stack, /koppeln|\d{3} \d{3}/.test(x) ? '(Der Schirm zeigt eine Einladung oder Ziffern und steht darum nicht hier.)' : x);
  // Beide Seiten der Leitung, wie sie im Augenblick des Abbruchs stehen. Im Protokoll stehen weder Namen noch Geheimnisse
  const h = there?.kern.hub.state(), log = path.join(DATA, 'protokoll.log'), c = await json('status').then((s) => s.connections, (e) => e.message), p = await json('peers').then((l) => l.map((q) => q.status), () => []);
  console.error('Dienst:', JSON.stringify(c), JSON.stringify(p), '\ndrüben:', h && JSON.stringify([h.proxyStatus, h.peers.map((q) => q.status)]), fs.existsSync(log) ? `\n${fs.readFileSync(log, 'utf8').split('\n').slice(-20).join('\n')}` : ''); } } finally {
  service?.kill(); proxy?.kill(); road.close(); line.cut();
  await there?.kern.stop().catch(() => {});
  await wait(300);
  if (process.env.WB_BEHALTEN) console.log(TMP); else fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`\n${count - bad} von ${count} in Ordnung`);
process.exit(bad ? 1 : 0);

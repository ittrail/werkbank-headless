// Aktualisieren und Entfernen, während ein Agent arbeitet. macOS: node test/einbau/rueckfrage.mjs <Paket.tar.gz>; Windows: windows.ps1 -Echt <Paket.zip>
// Echtes Paket, echter Dienst (LaunchAgent, Aufgabe bei der Anmeldung) mit eigenem Namen, örtlicher Proxy (../werkbank-proxy, gebaut) und ein zweiter Kern,
// der den Agent öffnet. Wer auf „Trotzdem?“ mit n antwortet, muss danach alles so vorfinden, wie es war. Vorher: node scripts/build.mjs --tests
// Unter Windows folgt, was dort anders ist: ein zweites offenes Terminal, ein Dienst von Hand daneben, Zugriffslisten, Exitcodes in beiden Shells.
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { Schirm, wait } from '../schirm.mjs';
import { readFrom, writtenSession } from '../verlauf.mjs';
import { endIn } from './beenden.mjs';

const windows = process.platform === 'win32';
if (process.platform === 'linux') { console.error('Nur auf macOS und Windows. Den Ablauf teilen sich alle Systeme (einbau/installieren.ts).'); process.exit(2); }
// install.ps1 trägt den Programmordner in den PATH des Benutzers ein. Gesichert und verglichen wird er in windows.ps1
if (windows && !process.env.WERKBANK_HAND) { console.error('Unter Windows über windows.ps1 -Echt <Paket.zip> aufrufen.'); process.exit(2); }
const ROOT = path.resolve(import.meta.dirname, '../..'), PROXY = path.join(path.resolve(process.env.WERKBANK_PROXY ?? path.join(ROOT, '../werkbank-proxy')), 'paket/app/start.cjs'), LABEL = windows ? process.env.WERKBANK_DIENST : 'at.ittrail.werkbank.rueckfrage';
fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
const TMP = windows ? process.env.WERKBANK_HAND : fs.realpathSync(fs.mkdtempSync(path.join(ROOT, 'build', 'frage-'))), HOME = path.join(TMP, 'heim'), DATA = path.join(TMP, 'daten'), CLAUDE_DIR = path.join(TMP, 'claude'), WORK = path.join(TMP, 'Projekte', 'Kasse'), BIN = path.join(HOME, '.local/bin');
for (const d of [BIN, DATA, path.join(CLAUDE_DIR, 'sessions'), path.join(CLAUDE_DIR, 'projects'), WORK]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
// Ein Claude, das nur da ist und arbeitet
const fake = path.join(TMP, windows ? 'claude-probe.cmd' : 'claude-probe');
fs.writeFileSync(fake, windows ? `@"${process.execPath}" "%~f0.cjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${fake}.cjs" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(`${fake}.cjs`, `const a=process.argv.slice(2);if(a[0]==='--version')console.log('2.1.352 (Claude Code)');else if(a[0]==='auth')console.log('{"loggedIn":true}');else{require('fs').writeFileSync(${JSON.stringify(path.join(CLAUDE_DIR, 'sessions'))}+'/'+process.pid+'.json',JSON.stringify({pid:process.pid,sessionId:a[a.indexOf('--session-id')+1],cwd:process.cwd(),startedAt:Date.now(),status:'busy',statusUpdatedAt:Date.now(),updatedAt:Date.now()}));setInterval(()=>{},1000)}`);
const env = { ...process.env, HOME, LANG: 'de_AT.UTF-8', LC_ALL: '', TERM: 'xterm-256color', SHELL: '/bin/zsh', CLAUDE_CONFIG_DIR: CLAUDE_DIR, WERKBANK_DATA: DATA, WERKBANK_DIENST: LABEL };
process.env.CLAUDE_CONFIG_DIR = path.join(TMP, 'claude-notebook'); // für den zweiten Kern in diesem Prozess: Die Claude-Ordner dieses Kontos gehen die Prüfung nichts an
if (windows) process.env.USERPROFILE = HOME; // und sein Claude auch nicht, das dort unter .local\bin liegen kann
const target = windows ? process.env.WERKBANK_ZIEL : path.join(HOME, '.local/lib/werkbank-dienst'), wb = windows ? path.join(target, 'bin/werkbank.cmd') : path.join(BIN, 'werkbank'), agent = path.join(HOME, 'Library/LaunchAgents', `${LABEL}.plist`);
let bad = 0, count = 0;
const ok = (name, v, extra = '') => { count++; if (!v) bad++; console.log(`${v ? '  ok  ' : 'FEHLER'} ${name}${extra ? `  (${extra})` : ''}`); return v; };
const until = async (what, f, ms = 30_000) => { for (const end = Date.now() + ms; ; await wait(100)) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`Nicht eingetreten: ${what}`); } };
// An werkbank.cmd vorbei: Node startet Stapeldateien nicht unmittelbar. Den Befehl selbst prüfen unten beide Shells
const laufzeit = path.join(target, windows ? 'node/node.exe' : 'node/bin/node'), direct = (args) => (windows ? [laufzeit, [path.join(target, 'dist/werkbank.js'), ...args]] : [wb, args]);
const skript = (dir, name, ...args) => { const f = path.join(dir, `${name}.${windows ? 'ps1' : 'sh'}`); return windows ? ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, ...args]] : [f, args]; };
const still = ([file, args]) => { const r = spawnSync(file, args, { env, encoding: 'utf8', windowsHide: true }); return { code: r.status, all: (r.stdout + r.stderr).replace(/\s+/g, ' ') }; };
const cli = (...args) => new Promise((r) => { execFile(...direct(args), { env, windowsHide: true }, (e, out, err) => r({ code: e ? e.code : 0, out, all: out + err })).stdin.end(); });
const status = async () => { try { const s = JSON.parse((await cli('status', '--json')).out); return s.pid ? s : undefined; } catch { return undefined; } };
const flat = (x) => x.text(true).replace(/\s+/g, ' '), loaded = () => !(windows ? spawnSync('schtasks.exe', ['/query', '/tn', LABEL], { windowsHide: true }) : spawnSync('/bin/launchctl', ['print', `gui/${process.getuid()}/${LABEL}`])).status;

const side = [];
/** Ein zweites Terminal, in dem ein Befehl offen bleibt */
const beside = (...args) => { const [file, a] = direct(args), p = spawn(file, a, { env, stdio: 'ignore', windowsHide: true }); side.push(p); return p; };
const ps = (command) => still(['powershell.exe', ['-NoProfile', '-Command', command]]);
async function nurWindows(pack, install, before) {
  // Im PATH des Benutzers genau einmal, auch nach zwei Aufrufen
  const paths = () => ps(`@(([Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path')) -split ';' | Where-Object { $_ -eq '${path.join(target, 'bin')}' }).Count`).all.trim();
  ok('install.ps1 hat den Programmordner einmal in den PATH eingetragen', paths() === '1', paths());

  // Exitcodes und Strg+C so, wie sie in einem offenen Fenster ankommen
  const cmd = new Schirm('cmd.exe', ['/d'], { env, cols: 160 }); await cmd.until('Eingabeaufforderung', />/);
  cmd.type(`"${wb}" gibtsnicht\r`); await wait(3000); cmd.type('echo [%errorlevel%]\r');
  ok('Eingabeaufforderung: ein unbekannter Befehl endet mit 2', !!await cmd.until('Exitcode', /^\[(\d+)\]/m).then((m) => m[1] === '2', () => false), flat(cmd).slice(-200));
  // Erst wenn das Protokoll dasteht: Trifft Strg+C ein Node, das noch lädt, geht es verloren
  cmd.type(`"${wb}" logs -f\r`); await cmd.until('Protokoll', /gestartet \(win32/, 60_000).catch(() => {}); await wait(1000); cmd.type('\x03'); await wait(1500); cmd.type('echo [wieder da]\r');
  ok('… Strg+C beendet logs -f, ohne nach dem Batchvorgang zu fragen', !!await cmd.until('Eingabe', /^\[wieder da\]/m).catch(() => false) && !/Batchvorgang|batch job/i.test(flat(cmd)), flat(cmd).slice(-200)); cmd.kill();
  const shell = new Schirm('powershell.exe', ['-NoLogo', '-NoProfile'], { env, cols: 160 }); await shell.until('PowerShell', />/, 30_000);
  shell.type(`& '${wb}' gibtsnicht\r`); await wait(3000); shell.type('"[$LASTEXITCODE]"\r');
  ok('PowerShell: ebenso', !!await shell.until('Exitcode', /^\[(\d+)\]/m).then((m) => m[1] === '2', () => false), flat(shell).slice(-200)); shell.kill();

  // Ein zweites Terminal benutzt die Laufzeit aus dem Programmordner, der ausgetauscht werden soll
  const logs = beside('logs', '-f'); await wait(2000);
  if (!ok('ein zweites Terminal zeigt das Protokoll', logs.exitCode === null)) throw new Error('Abbruch');
  let r = still(skript(pack, 'install', '--yes')), up = await until('der Dienst antwortet', status, 60_000).catch(() => undefined);
  ok('Aktualisieren bei offenem Terminal: Der Dienst läuft danach', !!up && up.pid !== before && !(await cli('service', 'status')).code, r.all);
  ok('… und wenn es daran scheitert, steht da, warum', r.code === 0 || /noch in Benutzung/.test(r.all), `Ausgang ${r.code}: ${r.all}`);
  logs.kill(); await wait(1000);
  r = still(skript(pack, 'install', '--yes')); up = await until('der Dienst antwortet', status, 60_000).catch(() => undefined);
  ok('Terminal zu, noch einmal: Jetzt gelingt es', !r.code && !!up && !fs.existsSync(`${target}.alt`) && !fs.existsSync(`${target}.neu`), r.all);
  ok('… der PATH hat keinen zweiten Eintrag', paths() === '1', paths());

  // Eine Datei mit zu weiten Rechten, während er läuft: doctor findet sie, und sein Rat hilft auch in PowerShell
  const doctor = async () => JSON.parse((await cli('doctor', '--json')).out).checks.filter((c) => c.state === 'bad' && /icacls/.test(c.hint ?? ''));
  // Die Kopie einer remote.json, wie sie nach einem Schaden liegen bleibt. Die echte schreibt der laufende Dienst bei jeder Meldung der Gegenstelle neu, und zwar eng
  const settings = path.join(DATA, 'remote.json'), copy = 'remote.json.defekt-1'; fs.copyFileSync(settings, path.join(DATA, copy));
  for (const name of ['dienst.token', copy]) {
    spawnSync('icacls.exe', [path.join(DATA, name), '/grant', '*S-1-5-32-545:R'], { windowsHide: true });
    const [found] = await doctor(), advice = /icacls .+/.exec(found?.hint ?? '')?.[0];
    if (ok(`doctor bemerkt, dass andere Konten ${name} lesen können`, !!advice && found.hint.includes(name), JSON.stringify(found))) { r = ps(advice); ok('… und sein Rat, in PowerShell ausgeführt, behebt es', !(await doctor()).length, `${advice}\n${r.all}`); }
  }
  fs.rmSync(path.join(DATA, copy));

  r = await cli('service', 'uninstall', '--yes'); ok('service uninstall: Aufgabe und Dienst sind weg', !r.code && !loaded() && !await status(), r.all);
  // Vor dem Start für alle Benutzer lesbar: Danach darf es nichts mehr sein
  spawnSync('icacls.exe', [DATA, '/grant', '*S-1-5-32-545:(OI)(CI)R'], { windowsHide: true });
  const hand = beside('run'), first = await until('der Dienst von Hand antwortet', status, 60_000);
  const open = () => ps(`Get-ChildItem -LiteralPath '${DATA}' -Force -Recurse | Where-Object { (Get-Acl -LiteralPath $_.FullName).Sddl -match ';BU\\)' } | ForEach-Object Name`).all.trim();
  ok('offener Datenordner: Nach dem Start kommt kein anderes Konto mehr an eine Datei', !open(), open());

  // Von Hand gestartet und noch offen: Ohne jemanden, der antworten kann, bleibt es dabei. Mit --yes löst der eingerichtete ihn ab
  r = await cli(...install); ok('service install neben werkbank run: lehnt ab und richtet nichts ein', !!r.code && !loaded() && (await status())?.pid === first.pid, `Ausgang ${r.code}: ${r.all}`);
  r = await cli(...install, '--yes'); up = await status(); ok('… mit --yes löst der eingerichtete Dienst ihn ab', !r.code && loaded() && !!up && up.pid !== first.pid && hand.exitCode !== null, `Ausgang ${r.code}: ${r.all}`);

  r = still(skript(target, 'uninstall', '--yes'));
  ok('uninstall.ps1: Programm, Aufgabe und PATH-Eintrag sind weg, die Daten bleiben', !r.code && !fs.existsSync(target) && !loaded() && paths() === '0' && fs.existsSync(settings), `Ausgang ${r.code}: ${r.all}`);
}

let there, proxy;
try {
  const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => r(p)); }); }), url = `http://127.0.0.1:${port}`;
  // Am Titel in der Befehlszeile erkennt ihn windows.ps1 beim Aufräumen, wenn dieser Lauf abbricht
  proxy = spawn(process.execPath, [`--title=${path.join(TMP, 'proxy')}`, PROXY], { env: { ...process.env, PORT: String(port), DATEN_ORDNER: path.join(TMP, 'proxy'), ZUGANGSCODE: '' }, stdio: 'ignore' });
  await until('Proxy', () => fetch(`${url}/gesund`).then((r) => r.ok, () => false));
  fs.writeFileSync(path.join(DATA, 'remote.json'), JSON.stringify({ enabled: false, deviceName: 'Server', proxy: url }), { mode: 0o600 });
  spawnSync(windows ? path.join(process.env.SystemRoot, 'System32/tar.exe') : '/usr/bin/tar', ['-xf', path.resolve(process.argv[2])], { cwd: TMP });
  const pack = path.join(TMP, fs.readdirSync(TMP).find((f) => f.startsWith('werkbank-dienst-'))), entry = path.join(pack, 'dist/werkbank.js');
  // Der Aufseher gibt dem Dienst nicht jede Variable weiter, die Aufgabe unter Windows gar keine. Darum steht im Programm selbst, was für jeden Start gilt:
  // eigene Claude-Ordner, und wer etwas anderes als diesen Rechner anwählt, endet
  const kopf = `"use strict";process.env.CLAUDE_CONFIG_DIR=${JSON.stringify(CLAUDE_DIR)};process.env.USERPROFILE&&(process.env.USERPROFILE=${JSON.stringify(HOME)});require(${JSON.stringify(path.join(ROOT, 'test/nur-lokal.cjs'))});\n`;
  fs.writeFileSync(entry, fs.readFileSync(entry, 'utf8').replace(/^(#!.*\n)?/, (m) => m + kopf));
  const first = still(skript(pack, 'install'));
  if (!ok('Installieren', !first.code, first.code ? first.all : '')) throw new Error('Abbruch');
  const install = ['service', 'install', ...(windows ? ['--at-logon'] : [])], inst = await cli(...install); if (!ok('service install', !inst.code, inst.code ? inst.all : '')) throw new Error('Abbruch');
  await cli('config', 'claude-path', fake); await cli('project', 'add', WORK);

  const { gegenstelle } = createRequire(import.meta.url)(path.join(ROOT, 'dist-test/gegenstelle.cjs'));
  there = gegenstelle(path.join(TMP, 'notebook')); const k = there.kern;
  await k.hub.setup({ deviceName: 'Notebook', proxy: url });
  const p = new Schirm(...direct(['pair', '--projects', 'Kasse', '--level', 'work', '--no-qr']), { env, rows: 50 }), link = (await p.until('Link', () => { const m = /http\S+\/koppeln\S+(\n\S{40,})*/.exec(p.text()); return m && m[0].replace(/\n/g, ''); }));
  await k.hub.join(link, { projects: 'keine', ids: [], level: 'lesen' });
  await p.until('Ziffern', /\d{3} \d{3}/); await wait(700); k.hub.confirm(true); p.type('j'); await p.exit;
  const far = await until('Projekt drüben', () => k.mixed().projects.find((x) => x.peer && x.name === 'Kasse') && k.hub.state().peers.some((x) => x.status === 'verbunden') && k.mixed().projects.find((x) => x.peer && x.name === 'Kasse'));
  const s = await k.call('newSession', [{ projectId: far.id, cwd: WORK, cols: 90, rows: 25 }]); if (!s.ok) throw new Error(JSON.stringify(s.error));
  const before = await until('Agent arbeitet', async () => { const x = await status(); return x?.agents.working === 1 && x; });
  ok('ein Agent arbeitet', true);
  // Unter Windows liegt der Testordner im Temp-Ordner, und Sitzungen dort führt der Kern nicht. Dort prüft es praxis.mjs
  if (!windows) { const w = writtenSession(CLAUDE_DIR, WORK), read = await readFrom(k, w.id, until).catch((e) => [e.message]); ok('Was man mitten in der Arbeit schickt, steht von drüben gelesen im Verlauf', read.join('|') === w.turns.join('|'), read.join('|')); }

  const ask = async (name) => { const x = new Schirm(...skript(name === 'install' ? pack : target, name), { env }); await x.until('Rückfrage', /Gerade arbeitet ein Agent[\s\S]*Trotzdem\?/, 120_000); x.type('n'); return { code: await x.exit, said: flat(x) }; };
  const node = fs.statSync(laufzeit, { bigint: true }).ino, update = await ask('install');
  ok('Aktualisieren, mit n beantwortet: Der Dienst läuft weiter', (await status())?.pid === before.pid);
  ok('… das Programm unter ihm ist noch dasselbe', fs.existsSync(target) && fs.statSync(laufzeit, { bigint: true }).ino === node, 'der Ordner wurde ausgetauscht oder nicht, Kennung der Laufzeit verglichen');
  ok('… und die Installation sagt es, mit einem Ausgang, der nicht gut heißt', update.code !== 0 && /nicht angehalten/.test(update.said), `Ausgang ${update.code}: ${update.said.slice(-160)}`);

  const gone = await ask('uninstall');
  ok('Entfernen, mit n beantwortet: Das Programm bleibt da', gone.code !== 0 && fs.existsSync(path.join(target, 'dist/werkbank.js')) && fs.existsSync(wb), `Ausgang ${gone.code}: ${gone.said.slice(-120)}`);
  ok('… kein eingerichteter Dienst zeigt ins Leere', !(windows ? loaded() : fs.existsSync(agent)) || fs.existsSync(target), fs.existsSync(target) ? '' : `geladen: ${loaded()}`);
  const kept = await cli('service', 'status'); ok('… service status: eingerichtet, läuft, Ausgang 0', !kept.code && (await status())?.pid === before.pid, `Ausgang ${kept.code}`);

  // Vom Handy aus: dieselben Befehle in einem Terminal, das im Dienst läuft und mit ihm endet. Dort siebt der Kern alle WERKBANK_* aus, darum setzt sie ein Skript wieder
  const sh = await k.call('openShell', [{ projectId: far.id, cwd: WORK, cols: 90, rows: 25 }]); if (!sh.ok) throw new Error(JSON.stringify(sh.error));
  await k.call('viewing', [[sh.ptyId], '']); await until('Eingabe im Terminal drüben', () => /[>$%#]/.test(there.out.get(sh.ptyId) ?? '')); await wait(1500);
  const innen = (name, [file, args]) => {
    const f = path.join(TMP, `innen-${name}.${windows ? 'cmd' : 'sh'}`), log = `${f}.log`, code = `${f}.code`, own = { WERKBANK_DATA: DATA, WERKBANK_DIENST: LABEL, CLAUDE_CONFIG_DIR: CLAUDE_DIR, HOME, ...(windows ? { WERKBANK_ZIEL: target } : { LANG: 'de_AT.UTF-8' }) };
    const line = [file, ...args].map((x) => `"${x}"`).join(' ');
    fs.writeFileSync(f, windows ? `@chcp 65001 >nul\r\n${Object.entries(own).map(([a, b]) => `@set "${a}=${b}"\r\n`).join('')}@${line} > "${log}" 2>&1\r\n@echo %errorlevel% > "${code}"\r\n` : `#!/bin/sh\n${Object.entries(own).map(([a, b]) => `export ${a}="${b}"\n`).join('')}${line} > "${log}" 2>&1\necho $? > "${code}"\n`, { mode: 0o755 });
    void k.call('write', [sh.ptyId, `${windows ? '& ' : ''}'${f}'\r`]);
    const read = (x) => { try { return fs.readFileSync(x, 'utf8').replace(/\s+/g, ' ').trim(); } catch { return ''; } };
    return { said: () => read(log), done: () => until(`Ausgang von ${name}`, () => read(code), 90_000).catch(() => '') };
  };
  for (const [name, call] of [['service stop', direct(['service', 'stop', '--yes'])], ['service uninstall', direct(['service', 'uninstall', '--yes'])], ['Aktualisieren', skript(pack, 'install', '--yes')], ['Entfernen', skript(target, 'uninstall', '--yes')]]) {
    const x = innen(name.replace(' ', '-'), call), code = await x.done();
    ok(`${name} in einem Terminal des Dienstes: lehnt ab, sagt warum, und er läuft weiter`, code === '1' && /Terminal läuft im Dienst/.test(x.said()) && (await status())?.pid === before.pid && fs.statSync(laufzeit, { bigint: true }).ino === node, `Ausgang ${code}: ${x.said()}`);
  }
  const x = innen('service-restart', direct(['service', 'restart', '--yes'])), anew = await until('der Dienst antwortet neu', async () => { const s = await status(); return s && s.pid !== before.pid && s; }, 90_000).catch(() => undefined);
  ok('service restart in einem Terminal des Dienstes: Er kommt von selbst wieder', !!anew, x.said());
  ok('… vorher sagt es, dass dieses Terminal endet', /Dieses Terminal endet dabei/.test(x.said()), x.said());
  if (windows) { const f = path.join(DATA, 'dienst-fehler.log'); ok('… und es gilt nicht als Absturz', !fs.existsSync(f) || !/unerwartet/.test(fs.readFileSync(f, 'utf8'))); }
  await until('die Verbindung steht wieder', () => k.hub.state().peers.some((p) => p.status === 'verbunden'), 90_000).then(() => ok('… und von drüben ist er wieder erreichbar', true), () => ok('… und von drüben ist er wieder erreichbar', false));
  if (windows) await nurWindows(pack, install, (await status())?.pid);
} catch (e) { if (e.message !== 'Abbruch') ok(`Abbruch: ${e.message}`, false); } finally {
  await there?.kern.stop().catch(() => {});
  for (const p of side) p.kill();
  if (fs.existsSync(path.join(target, 'INHALT'))) still(skript(target, 'uninstall', '--yes'));
  if (!windows) spawnSync('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${LABEL}`]);
  for (let i = 0; i < 60 && loaded(); i++) await wait(250);
  proxy?.kill(); await wait(6500); // so lange räumt ein Terminalprozess nach
  // Unter Windows räumt windows.ps1 auf, auch wenn es bis hierher nicht kommt
  if (!windows) endIn(TMP);
  if (!windows) fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`${count - bad} gut, ${bad} Fehler`);
process.exit(bad ? 1 : 0);

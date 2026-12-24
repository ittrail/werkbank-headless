// Prüft ein fertiges Paket mit dem echten Programm, im Konto, in dem es läuft: <Paket>/node/bin/node echt.mjs <Paket> [--system] [--deb=<Datei>]
// Mit --deb kommt das Programm aus dieser Datei, von apt nach /usr/lib gelegt. Das entpackte Paket liefert dann nur die Laufzeit für die Prüfung.
// linux.mjs und macos.mjs zeigen mit dem Ersatzprogramm jeden Handgriff des Einbaus. Hier geht es darum, dass Dienst, Befehlszeile und Paket zusammenpassen.
// Kein Netz: Der Proxy steht schon vor dem ersten Start auf diesem Rechner, gekoppelt wird nichts, und test/nur-lokal.cjs beendet jeden Befehl, der hinaus will. Claude ist eine Attrappe, seine Ordner sind eigene.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const pack = fs.realpathSync(process.argv[2]), system = process.argv.includes('--system'), mac = process.platform === 'darwin';
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.werkbank-echt-'))), home = mac ? path.join(work, 'heim') : os.homedir();
const data = path.join(work, 'daten'), claude = path.join(work, 'claude'), tools = path.join(home, '.local/bin'), fake = path.join(tools, 'claude');
for (const d of [home, claude, tools]) fs.mkdirSync(d, { recursive: true });
// Dort sucht jeder Dienst, auch der des Systems. Liegt schon ein echtes Claude da, bricht es hier ab, statt es zu überschreiben
fs.writeFileSync(fake, `#!/bin/sh\ncase "$1" in --version) echo "2.1.352 (Claude Code)";; auth) echo '{"loggedIn":true}';; *) sleep 100000;; esac\n`, { mode: 0o755, flag: 'wx' });
const env = { ...process.env, HOME: home, LANG: 'de_AT.UTF-8', PATH: `${tools}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: claude, WERKBANK_DATA: data, ...(mac ? { WERKBANK_DIENST: process.env.WERKBANK_DIENST ?? 'at.ittrail.werkbank.test' } : {}) };
fs.mkdirSync(data, { mode: 0o700 });
fs.writeFileSync(path.join(data, 'remote.json'), JSON.stringify({ enabled: false, proxy: 'http://127.0.0.1:9' }), { mode: 0o600 });
const guard = path.join(import.meta.dirname, '..', 'nur-lokal.cjs');
if (fs.existsSync(guard)) env.NODE_OPTIONS = `--require "${guard}"`;
const pass = ['WERKBANK_DATA', 'WERKBANK_DIENST'].filter((k) => env[k]).map((k) => `${k}=${env[k]}`);
const deb = process.argv.find((a) => a.startsWith('--deb='))?.slice(6), lib = deb ? '/usr/lib/werkbank-dienst' : path.join(home, '.local/lib/werkbank-dienst'), bin = deb ? '/usr/bin/werkbank' : path.join(home, '.local/bin/werkbank'), wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sh = (file, args) => { const r = spawnSync(file, args, { encoding: 'utf8', env, cwd: '/' }); return { code: r.status, out: r.stdout ?? '', all: (r.stdout ?? '') + (r.stderr ?? '') }; };
const wb = (...a) => sh(bin, a), root = (...a) => (system ? sh('sudo', ['-n', 'env', ...pass, bin, ...a]) : wb(...a));
const apt = (...a) => sh('sudo', ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive', 'LANG=de_AT.UTF-8', 'apt-get', '-y', ...a]);
const install = (...a) => (deb ? apt('install', '--reinstall', deb) : sh(path.join(pack, 'install.sh'), a)), uninstall = () => (deb ? apt('remove', 'werkbank-dienst') : sh(path.join(lib, 'uninstall.sh'), ['--yes']));
let failed = 0, passed = 0;
const check = (what, ok, more = '') => { if (ok) passed++; else failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${what}${ok || !more ? '' : `\n${String(more).trim().split('\n').map((l) => `         ${l}`).join('\n')}`}`); return ok; };
// Auch ohne Dienst antwortet status mit JSON, dann aber ohne Prozessnummer
const status = () => { try { const s = JSON.parse(wb('status', '--json').out); return s.pid ? s : undefined; } catch { return undefined; } };
const other = async (pid) => { for (let i = 0; i < 100; i++) { const s = status(); if (s && s.pid !== pid) return s.pid; await wait(300); } return undefined; };

try {
  let r = install();
  if (!check(deb ? 'apt install' : 'install.sh', !r.code, r.all)) throw new Error('Abbruch');
  check('werkbank version', wb('version').out.includes(fs.readFileSync(path.join(pack, 'VERSION'), 'utf8').trim()), wb('version').all);
  check('ohne Dienst: service status endet mit 3', wb('service', 'status').code === 3, wb('service', 'status').all);
  // sudo behält auf dem Mac den Heimordner des Menschen. Ein doctor als root darf dort nichts anlegen, womit der Dienst danach nicht umgehen kann
  if (mac && !system) {
    const usual = path.join(home, '.local/share/werkbank'), { WERKBANK_DATA: _d, ...plain } = env; fs.mkdirSync(usual, { recursive: true, mode: 0o700 }); fs.copyFileSync(path.join(data, 'remote.json'), path.join(usual, 'remote.json'));
    const as = (file, args) => { const x = spawnSync(file, args, { encoding: 'utf8', env: plain, cwd: '/' }); return x.stdout + x.stderr; };
    as('sudo', ['-n', 'env', ...(env.NODE_OPTIONS ? [`NODE_OPTIONS=${env.NODE_OPTIONS}`] : []), `CLAUDE_CONFIG_DIR=${claude}`, bin, 'doctor']);
    const alien = fs.readdirSync(usual, { recursive: true }).filter((f) => fs.lstatSync(path.join(usual, f)).uid === 0), after = JSON.parse(as(bin, ['doctor', '--json'])).checks.filter((c) => /vault|files/.test(c.id) && c.state === 'bad');
    check('sudo werkbank doctor hinterlässt im Datenordner nichts, was root gehört', !alien.length, `${alien.join(', ')}\ndanach ohne sudo: ${after.map((c) => `${c.text}${c.hint ? ` | ${c.hint}` : ''}`).join('\n')}`);
  }
  // Ein Ordner statt der Einstellungen: Werkbank kommt nicht hoch, und die erste Einrichtung darf dann nichts zurücklassen
  const settings = path.join(data, 'remote.json'), aside = path.join(work, 'remote.json');
  fs.renameSync(settings, aside); fs.mkdirSync(settings);
  r = root('service', 'install', ...(system ? ['--system'] : []));
  check('erstes service install, und Werkbank kommt nicht hoch: Fehler, und nichts bleibt eingerichtet', r.code === 1 && !JSON.parse(wb('service', 'status', '--json').out).installed, `Ausgang ${r.code}: ${r.all}`);
  check('… und der Rat nennt keine Datei, die schon wieder weg ist', /werkbank run/.test(r.all.replace(/\s+/g, ' ')) && !/Library\/Logs|journalctl/.test(r.all), r.all);
  fs.rmdirSync(settings); fs.renameSync(aside, settings);
  r = root('service', 'install', ...(system ? ['--system'] : []));
  if (!check(`service install${system ? ' --system' : ''}`, !r.code, r.all)) throw new Error('Abbruch');
  let pid = status()?.pid;
  check('der Dienst antwortet', !!pid && wb('service', 'status').code === 0, wb('service', 'status').all + wb('logs', '-n', '30').all);

  // Im PATH des Rechners kann ein echtes Claude stehen, und das geht diese Prüfung nichts an
  r = wb('config', 'claude-path', fake);
  check('config claude-path', !r.code, r.all);
  r = wb('config', '--json');
  if (check('der Dienst kennt nur den eigenen Proxy, Verbindungen sind aus', !r.code && JSON.parse(r.out).proxy.startsWith('http://127.0.0.1:9') && JSON.parse(r.out).connections === false, r.all)) {
    const list = JSON.parse(wb('doctor', '--json').out || '[]'), checks = Array.isArray(list) ? list : list.checks ?? Object.values(list)[0];
    const bad = checks.filter((c) => c.state === 'bad' && !/proxy/i.test(c.id));
    check('doctor findet Terminal, Claude und Tresor in Ordnung', checks.length > 3 && !bad.length, JSON.stringify(checks, null, 1));
    console.log(`       ${checks.map((c) => `${c.id}: ${c.state}`).join(', ')}`);
  }
  check('Datenordner nur für dieses Konto', (fs.statSync(data).mode & 0o77) === 0 && (fs.statSync(path.join(data, 'dienst.token')).mode & 0o77) === 0);

  process.kill(pid, 'SIGKILL');
  let next = await other(pid);
  check('nach kill -9 antwortet er wieder', !!next, wb('logs', '-n', '30').all); pid = next;
  r = root('service', 'restart', '--yes'); next = await other(pid);
  check('service restart', !r.code && !!next, r.all); pid = next;
  // Den Systemdienst hält nur root an: apt läuft als root, install.sh hier nicht
  if (!system || deb) { r = install('--yes'); next = await other(pid); check('dasselbe Paket noch einmal über den laufenden Dienst', !r.code && !!next, r.all); pid = next; }
  r = root('service', 'stop', '--yes');
  check('service stop', !r.code && !status(), r.all);
  r = root('service', 'start');
  check('service start', !r.code && !!status(), r.all);
  // launchd öffnet die Fehlerdatei des LaunchDaemons als root, sie liegt aber in einem Ordner, in dem jedes Programm des Benutzers schreiben darf
  if (mac && system) {
    const log = path.join(os.userInfo().homedir, 'Library/Logs', `${env.WERKBANK_DIENST}.log`), closed = path.join(work, 'nur-root'), goal = path.join(closed, 'ziel'); sh('sudo', ['-n', 'mkdir', '-m', '700', closed]);
    fs.rmSync(log, { force: true }); fs.symlinkSync(goal, log); pid = status()?.pid; process.kill(pid, 'SIGKILL'); const again = await other(pid);
    const there = sh('sudo', ['-n', 'ls', '-ln', goal]); fs.rmSync(log, { force: true }); sh('sudo', ['-n', 'rm', '-rf', closed]);
    check('launchd schreibt nicht als root dorthin, wohin ein Benutzer die Fehlerdatei umlenkt', !!again && !!there.code, there.out);
  }
  // Stürzt er bei jedem Start ab, antwortet gerade keiner. Der Aufseher versucht es aber weiter, und „stop“ muss ihn anhalten
  const main = path.join(lib, 'dist/dienst.js'), put = (text) => (deb ? spawnSync('sudo', ['-n', 'tee', main], { input: text }) : fs.writeFileSync(main, text)), whole = fs.readFileSync(main), mark = path.join(work, 'versuche'), tries = () => { try { return fs.readFileSync(mark, 'utf8').length; } catch { return 0; } };
  put(`if(process.argv[2]==='run'){require('fs').appendFileSync(${JSON.stringify(mark)},'.');process.exit(1)}\n`); process.kill(status().pid, 'SIGKILL');
  for (let i = 0; i < 200 && tries() < 2; i++) await wait(200);
  r = root('service', 'stop', '--yes'); const then = tries(); await wait(15_000);
  check('service stop hält auch einen an, der nur immer wieder abstürzt', then >= 2 && !r.code && tries() === then, `Ausgang ${r.code}: ${r.all}\nVersuche vorher ${then}, danach ${tries()}`);
  put(whole); r = root('service', 'start'); check('… und danach startet er wieder', !r.code && !!status(), r.all);
  r = root('service', 'uninstall', '--yes');
  check('service uninstall', !r.code && !status() && wb('service', 'status').code === 3, r.all);
  // Erst von Hand ausprobiert, dann eingerichtet, das Terminal noch offen
  if (!system) {
    const hand = spawn(bin, ['run'], { env, cwd: '/', stdio: 'ignore' }); for (let i = 0; i < 100 && !status(); i++) await wait(200);
    r = wb('service', 'install'); const set = () => JSON.parse(wb('service', 'status', '--json').out);
    check('service install neben einem werkbank run: sagt, dass schon einer läuft', !!r.code && /läuft schon|werkbank run/.test(r.all.replace(/\s+/g, ' ')), `Ausgang ${r.code}: ${r.all}`);
    check('… und lässt nichts Halbes eingerichtet zurück', !set().installed, JSON.stringify(set()));
    r = wb('service', 'stop', '--yes'); await wait(500);
    check('service stop: Meldet er Erfolg, läuft danach auch keiner mehr', !!r.code || !status(), `Ausgang ${r.code}: ${r.all}`);
    hand.kill('SIGTERM'); await wait(1500); wb('service', 'uninstall', '--yes');
  }
  r = uninstall();
  check(deb ? 'apt remove' : 'uninstall.sh', !r.code && !fs.existsSync(bin) && !fs.existsSync(lib), r.all);
  await wait(6500); // so lange räumt ein Terminalprozess nach
  let left = ''; try { left = execFileSync('pgrep', ['-fl', work], { encoding: 'utf8' }); } catch { /* keiner */ }
  check('kein Prozess bleibt', !left.trim(), left);
} catch (e) { if (e.message !== 'Abbruch') { failed++; console.log(e); } } finally {
  if (fs.existsSync(bin)) { root('service', 'uninstall', '--yes'); uninstall(); }
  fs.rmSync(fake, { force: true });
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`${passed} gut, ${failed} Fehler`);
process.exitCode = failed ? 1 : 0;

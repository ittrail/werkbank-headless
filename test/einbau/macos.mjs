// Prüft die Pakete auf diesem Mac: node test/einbau/macos.mjs <Ordner mit den Fassungen 1.0.1, 1.0.2, 1.0.3> [--daemon]
// Alles mit eigenem Namen (at.ittrail.werkbank.test), eigenem Heimordner und eigenem Datenordner; am Ende ist nichts davon übrig.
// Mit der Laufzeit aus einem mac-x64-Paket gestartet, prüft es unter Rosetta die Pakete für Intel.
// --daemon prüft zusätzlich den LaunchDaemon und braucht dafür sudo ohne Kennwort.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { endIn } from './beenden.mjs';

const release = path.resolve(process.argv[2]), cpu = process.arch, LABEL = process.env.WERKBANK_DIENST ?? 'at.ittrail.werkbank.test', uid = process.getuid();
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.werkbank-einbau-'))), home = path.join(work, 'heim mit leer'), data = path.join(work, 'daten');
fs.mkdirSync(home);
const shared = path.join(work, 'für alle'), COMMAND = '/usr/local/bin/werkbank', HOMELY = path.join(os.homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
const env = { ...process.env, HOME: home, WERKBANK_DIENST: LABEL, WERKBANK_DATA: data, SHELL: '/bin/zsh' };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sh = (file, args, e = env) => { const r = spawnSync(file, args, { encoding: 'utf8', env: e, cwd: '/' }); return { code: r.status, out: r.stdout ?? '', all: (r.stdout ?? '') + (r.stderr ?? '') }; };
let failed = 0, passed = 0;
const check = (what, ok, more = '') => { if (ok) passed++; else failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} ${what}${ok || !more ? '' : `\n${String(more).trim().split('\n').map((l) => `         ${l}`).join('\n')}`}`); return ok; };
const runs = () => { try { return fs.readFileSync(path.join(data, 'lauf.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } }, starts = () => runs().filter((l) => l.e === 'start');
const next = async (n) => { for (let i = 0; i < 80; i++) { if (starts().length >= n) return starts().at(-1); await wait(250); } return undefined; };
const agentOf = async (pid) => { for (let i = 0; i < 40; i++) { const a = runs().find((l) => l.e === 'agent' && l.pid === pid); if (a) return a.agent; await wait(250); } return undefined; };
// Der Terminalprozess bittet erst und beendet den Agent nach vier Sekunden hart
const gone = async (pid) => { for (let i = 0; i < 40; i++) { if (pid && !alive(pid)) return true; await wait(250); } return false; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const bin = path.join(home, '.local/bin/werkbank'), wb = (...a) => sh(bin, a), agent = path.join(home, 'Library/LaunchAgents', `${LABEL}.plist`), target = `gui/${uid}/${LABEL}`;
const loaded = (t = target) => !sh('/bin/launchctl', ['print', t]).code;
const install = (v) => { sh('/usr/bin/tar', ['-xzf', path.join(release, v, `werkbank-dienst-${v}-mac-${cpu}.tar.gz`), '-C', work]); return sh(path.join(work, `werkbank-dienst-${v}-mac-${cpu}`, 'install.sh'), []); };

try {
  let r = install('1.0.1');
  if (!check('install.sh', !r.code && wb('version').out.trim() === '1.0.1', r.all)) throw new Error('Abbruch');
  // WERKBANK_ZIEL auf einen Ordner, in dem schon etwas anderes liegt: Das gehört nicht zum Programm
  const foreign = path.join(work, 'fremd'), letter = path.join(foreign, 'brief.txt');
  for (const file of ['install.sh', 'uninstall.sh']) {
    fs.rmSync(foreign, { recursive: true, force: true }); fs.mkdirSync(foreign); fs.writeFileSync(letter, 'wichtig');
    r = sh(path.join(work, `werkbank-dienst-1.0.1-mac-${cpu}`, file), [], { ...env, HOME: path.join(work, 'anderes Heim'), WERKBANK_ZIEL: foreign });
    check(`${file} löscht in einem fremden Zielordner nichts`, fs.existsSync(letter), `Ausgang ${r.code}\n${r.all}`);
  }
  // Wie aus dem Browser geladen: Die Kennzeichnung darf die mitgelieferten Module nicht sperren
  sh('/usr/bin/xattr', ['-w', '-r', 'com.apple.quarantine', '0081;00000000;Safari;', path.join(work, `werkbank-dienst-1.0.1-mac-${cpu}`)]);
  r = sh(path.join(work, `werkbank-dienst-1.0.1-mac-${cpu}`, 'install.sh'), []);
  check('install.sh aus einem geladenen Paket', !r.code && !sh('/usr/bin/xattr', ['-lr', path.join(home, '.local/lib/werkbank-dienst')]).out.includes('com.apple.quarantine'), r.all);

  r = wb('service', 'install');
  if (!check('service install', !r.code, r.all)) throw new Error('Abbruch');
  const s = JSON.parse(wb('service', 'status').out), first = await next(1);
  check('läuft als LaunchAgent', s.running && s.kind === 'launch-agent' && !s.boot, JSON.stringify(s));
  check('koffi lädt', first?.koffi === 'function', JSON.stringify(first)); await wait(800);
  check('ein Terminal geht auf (node-pty)', runs().some((l) => l.e === 'terminal' && l.ok), JSON.stringify(runs().filter((l) => l.e === 'terminal')));
  check('PATH der Shell', first?.env.PATH.includes('/opt/homebrew/bin') && first.env.PATH.includes('/.local/bin'), first?.env.PATH);
  check('gültige Datei', !sh('/usr/bin/plutil', ['-lint', agent]).code);

  const agent1 = await agentOf(first.pid);
  process.kill(first.pid, 'SIGKILL');
  const second = await next(2);
  check('nach kill -9 läuft er wieder', !!second && alive(second.pid) && second.pid !== first.pid);
  check('der alte Agent ist weg, auch wenn er nicht hören will', await gone(agent1), String(agent1));
  const agent2 = await agentOf(second.pid);
  r = wb('service', 'stop');
  check('service stop endet sauber, ohne Reste', !r.code && !loaded() && runs().at(-1).why === 'SIGTERM' && !alive(second.pid) && await gone(agent2), r.all + JSON.stringify(runs().at(-1)));
  r = wb('service', 'start'); const third = await next(3);
  check('service start', !r.code && alive(third?.pid), r.all);
  r = wb('service', 'restart'); const fourth = await next(4);
  check('service restart', !r.code && alive(fourth?.pid) && !alive(third.pid), r.all);
  // Was bei der nächsten Anmeldung geschieht: launchd lädt die Datei neu
  sh('/bin/launchctl', ['bootout', target]); for (let i = 0; i < 60 && loaded(); i++) await wait(250);
  sh('/bin/launchctl', ['bootstrap', `gui/${uid}`, agent]); const fifth = await next(5);
  check('startet bei der Anmeldung', alive(fifth?.pid));

  r = install('1.0.2'); const updated = await next(6);
  check('Aktualisieren bei laufendem Dienst', !r.code && updated?.fassung === '1.0.2' && alive(updated.pid) && !alive(fifth.pid), r.all + JSON.stringify(updated));
  r = install('1.0.3'); const back = starts().at(-1);
  check('eine kaputte Fassung: zurück zur bisherigen', !!r.code && back.fassung === '1.0.2' && alive(back.pid) && wb('version').out.trim() === '1.0.2', r.all + JSON.stringify(back));

  // Unter Windows hält schon ein zweites Terminal den Ordner fest; hier tut es ein Schreibschutz
  const lib = path.join(home, '.local/lib/werkbank-dienst'); sh('/usr/bin/chflags', ['uchg', lib]); r = install('1.0.2'); sh('/usr/bin/chflags', ['nouchg', lib]); await wait(1500);
  check('lässt sich die bisherige Fassung nicht wegschieben: ein Satz, und der Dienst läuft wieder', !!r.code && /noch in Benutzung/.test(r.all.replace(/\s+/g, ' ')) && alive(starts().at(-1).pid), `${r.all}\nläuft: ${alive(starts().at(-1).pid)}`);
  if (!alive(starts().at(-1).pid)) { wb('service', 'start'); await next(starts().length + 1); }

  // Die Befehlszeile meldet Erfolg, aber der Dienst läuft noch: Verlassen darf sich die Installation nur auf das, was ist
  for (const file of [path.join(work, `werkbank-dienst-1.0.1-mac-${cpu}`, 'install.sh'), path.join(lib, 'uninstall.sh')]) {
    const p = starts().at(-1).pid; r = sh(file, [], { ...env, WERKBANK_NEIN: '1' });
    check(`${path.basename(file)}: Der Dienst ist trotz Erfolgsmeldung nicht angehalten, also bleibt alles`, !!r.code && alive(p) && starts().at(-1).pid === p && wb('version').out.trim() === '1.0.2' && fs.existsSync(agent), r.all);
  }
  // Aus einem Terminal des Dienstes endete die Installation mit ihm, und niemand startete ihn wieder. Also ablehnen, bevor sich etwas ändert
  for (const file of [path.join(work, `werkbank-dienst-1.0.1-mac-${cpu}`, 'install.sh'), path.join(lib, 'uninstall.sh')]) {
    const p = starts().at(-1).pid; r = sh(file, [], { ...env, WERKBANK_SERVICE_PID: String(p) });
    check(`${path.basename(file)} aus einem Terminal des Dienstes: lehnt ab, sagt warum, und er läuft weiter`, !!r.code && /Terminal läuft im Dienst/.test(r.all.replace(/\s+/g, ' ')) && alive(p) && starts().at(-1).pid === p && wb('version').out.trim() === '1.0.2' && fs.existsSync(agent), r.all);
  }
  // Umgekehrt meldet sie einen Fehler, weil der Dienst inzwischen schon weg ist: Dann darf auch das Programm gehen
  r = sh(path.join(lib, 'uninstall.sh'), [], { ...env, WERKBANK_SCHON_WEG: '1' });
  check('Entfernen, und der Dienst verschwindet währenddessen: Das Programm geht trotzdem', !r.code && !fs.existsSync(lib) && !fs.existsSync(agent), r.all);
  { const n = starts().length; install('1.0.2'); wb('service', 'install'); await next(n + 1); }

  if (process.argv.includes('--daemon')) {
    r = sh('/usr/bin/sudo', ['-n', 'env', `WERKBANK_DIENST=${LABEL}`, `WERKBANK_DATA=${data}`, bin, 'service', 'install', '--system']);
    check('neben dem LaunchAgent kein LaunchDaemon', !!r.code || !fs.existsSync(`/Library/LaunchDaemons/${LABEL}.plist`), r.all);
    wb('service', 'uninstall'); const n = starts().length;
    const root = (...a) => sh('/usr/bin/sudo', ['-n', 'env', `WERKBANK_DIENST=${LABEL}`, `WERKBANK_DATA=${data}`, bin, 'service', ...a]);
    r = root('install', '--system'); const d = await next(n + 1), log = `/Library/Logs/${LABEL}.log`;
    check('LaunchDaemon läuft im Konto des Menschen', !r.code && d?.uid === uid && alive(d.pid) && d.env.PATH.includes('/opt/homebrew/bin'), r.all + JSON.stringify([d?.uid, d?.env.PATH]));
    const t = JSON.parse(wb('service', 'status').out);
    const agentD = await agentOf(d?.pid);
    check('sein Status, ohne sudo gelesen', t.kind === 'launch-daemon' && t.running && t.boot, JSON.stringify(t));
    check('sein Fehlerprotokoll gehört dem Menschen', fs.statSync(log).uid === uid);
    r = wb('service', 'stop');
    check('ohne sudo: sagt, wie es geht', !!r.code && /sudo/.test(r.all) && alive(d.pid), r.all);
    r = root('uninstall'); await wait(500);
    check('LaunchDaemon ist ganz weg', !r.code && !loaded(`system/${LABEL}`) && !fs.existsSync(`/Library/LaunchDaemons/${LABEL}.plist`) && !fs.existsSync(log) && !alive(d.pid) && await gone(agentD), r.all);

    // Als root installiert, eingerichtet vom Menschen: Beim Aktualisieren und Entfernen ist wieder root am Zug. Der Befehl liegt dabei in /usr/local/bin
    if (fs.existsSync(COMMAND)) throw new Error(`${COMMAND} gibt es schon, hier wird nichts überschrieben`);
    const asRoot = (v, file) => sh('/usr/bin/sudo', ['-n', 'env', `WERKBANK_DIENST=${LABEL}`, `WERKBANK_ZIEL=${shared}`, path.join(work, `werkbank-dienst-${v}-mac-${cpu}`, file)]);
    r = asRoot('1.0.1', 'install.sh'); const m = starts().length, r2 = sh(COMMAND, ['service', 'install'], { ...env, HOME: os.homedir() }), before = await next(m + 1);
    check('für alle Konten installiert, vom Menschen eingerichtet', !r.code && !r2.code && before?.fassung === '1.0.1' && before.uid === uid, r.all + r2.all);
    r = asRoot('1.0.2', 'install.sh'); const renewed = starts().at(-1);
    check('sudo install.sh aktualisiert auch diesen Dienst', !r.code && renewed.fassung === '1.0.2' && renewed.uid === uid && alive(renewed.pid) && !alive(before.pid), r.all + JSON.stringify(renewed));
    r = asRoot('1.0.2', 'uninstall.sh');
    check('sudo uninstall.sh entfernt ihn mit', !r.code && !loaded() && !alive(renewed.pid) && ![shared, COMMAND, HOMELY].some((f) => fs.existsSync(f)), r.all);
  }
  r = sh(path.join(home, '.local/lib/werkbank-dienst/uninstall.sh'), []);
  check('uninstall.sh', !r.code, r.all);
  // Ein Unterordner, der woandershin zeigt, und dort liegen Dateien, die so heißen wie unsere
  const far = path.join(work, 'woanders'), beyond = () => fs.readdirSync(far, { recursive: true }).sort().join('\n');
  install('1.0.1'); fs.renameSync(path.join(lib, 'node_modules'), far); fs.symlinkSync(far, path.join(lib, 'node_modules')); const full = beyond(); r = install('1.0.2');
  check('ein Unterordner als Verknüpfung nach außen: Aktualisieren lehnt ab, dort fehlt nichts', !!r.code && full.includes('koffi') && beyond() === full, r.all);
  r = sh(path.join(lib, 'uninstall.sh'), []);
  check('… Entfernen nimmt das Programm mit, dort fehlt nichts', !r.code && beyond() === full && fs.readdirSync(lib).join() === 'node_modules', r.all); fs.unlinkSync(path.join(lib, 'node_modules')); fs.rmdirSync(lib);
  const left = [agent, bin, path.join(home, '.local/lib/werkbank-dienst'), path.join(home, 'Library/Logs', `${LABEL}.log`)].filter((f) => fs.existsSync(f)), numbers = runs().flatMap((l) => [l.pid, l.agent].filter(Boolean));
  // Ein Agent, der jedes Bitten überhört, endet erst nach vier Sekunden, und danach räumt sein Terminalprozess noch sechs lang auf
  for (const n of new Set(numbers)) await gone(n);
  await wait(6500);
  const procs = sh('/usr/bin/pgrep', ['-fl', work]).out + [...new Set(numbers)].filter(alive).join(' ');
  check('nichts bleibt liegen', !left.length && !loaded() && !procs.trim(), left.join('\n') + procs);
  check('der Datenordner bleibt', starts().length > 0);
} catch (e) { if (e.message !== 'Abbruch') { failed++; console.log(e); } } finally {
  sh('/bin/launchctl', ['bootout', target]);
  for (const l of runs()) if (l.e === 'agent' && alive(l.agent) && sh('/bin/ps', ['-o', 'command=', '-p', String(l.agent)]).out.includes('while :')) process.kill(l.agent, 'SIGKILL');
  endIn(work);
  if (process.argv.includes('--daemon')) {
    for (const f of [HOMELY, path.join(os.homedir(), 'Library/Logs', `${LABEL}.log`)]) fs.rmSync(f, { force: true });
    if (fs.lstatSync(COMMAND, { throwIfNoEntry: false })?.isSymbolicLink() && fs.readlinkSync(COMMAND).startsWith(work)) spawnSync('/usr/bin/sudo', ['-n', 'rm', COMMAND]);
    spawnSync('/usr/bin/sudo', ['-n', 'rm', '-rf', shared]);
  }
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(`${passed} gut, ${failed} Fehler`);
process.exitCode = failed ? 1 : 0;

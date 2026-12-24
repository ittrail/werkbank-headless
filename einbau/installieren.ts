/**
 * Legt das entpackte Paket an seinen Platz, tauscht eine ältere Fassung aus und entfernt sie wieder. Läuft mit der Node-Laufzeit aus dem Paket,
 * aufgerufen von install.sh und install.ps1. Der Datenordner wird dabei nie angefasst.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fail, say } from '../src/cli/ausgabe';
import { Fehler } from '../src/fehler';
import { dataDir } from '../src/pfade';
import { sag, t } from '../src/texte';
import { setupIo } from '../src/cli/term';
import { chosenLanguage, useLanguage } from '../src/sprache';
import { einbau } from './index';
import { command, inside, until, wait, type Eingerichtet } from './gemeinsam';
import { copy, discard, listOf, look } from './ordner';

const windows = process.platform === 'win32', yes = process.argv.includes('--yes') ? ['--yes'] : [];
/** Der wirkliche Ort, auch wenn es ihn noch nicht gibt: So steht er auch in den Einrichtungen, ohne Verknüpfungen auf dem Weg dorthin */
const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(real(up), path.basename(p)); } };
const same = (a: string, b: string): boolean => real(a) === real(b);

const from = path.dirname(path.dirname(fs.realpathSync(process.argv[1])));
/** Mit root für alle Konten dieses Rechners, sonst nur für das eigene */
const prefix = windows ? '' : process.getuid!() ? path.join(os.homedir(), '.local') : '/usr/local';
const wanted = process.env.WERKBANK_ZIEL ? path.resolve(process.env.WERKBANK_ZIEL)
  : windows ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'werkbank-dienst') : path.join(prefix, 'lib', 'werkbank-dienst');
const target = windows ? wanted : real(wanted), link = windows ? '' : path.join(prefix, 'bin', 'werkbank');
const NEW = `${target}.neu`, OLD = `${target}.alt`;
/** install.ps1 trägt den Ordner nur bei 0 in den PATH ein */
const WITHOUT_PATH = 3;

const launcher = (root: string): string => path.join(root, 'bin', windows ? 'werkbank.cmd' : 'werkbank');
const versionOf = (root: string): string => fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();

/** Ruft die Befehlszeile einer Installation auf, bei einem Dienst so, dass sie ihn und seinen Datenordner findet: im Konto, in dem er läuft */
function cli(root: string, args: string[], o: { of?: Eingerichtet; quiet?: boolean } = {}): ReturnType<typeof spawnSync> {
  const { who, env = {}, user } = o.of ?? {}, { LANG, TERM, PATH, WERKBANK_DIENST } = process.env;
  const base: NodeJS.ProcessEnv = who ? { LANG, TERM, PATH, WERKBANK_DIENST, HOME: who.home, USER: who.name, LOGNAME: who.name, SHELL: who.shell } : { ...process.env, ...(user ? { SUDO_USER: user } : {}) };
  for (const k of ['WERKBANK_DATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_RUNTIME_DIR']) if (env[k]) base[k] = env[k];
  return spawnSync(path.join(root, 'node', windows ? 'node.exe' : 'bin/node'), [path.join(root, 'dist', 'werkbank.js'), ...args], { stdio: o.quiet ? 'pipe' : 'inherit', encoding: 'utf8', windowsHide: true, env: base, ...(who ? { uid: who.uid, gid: who.gid, cwd: '/' } : {}) });
}
/** Alle eingerichteten Dienste; hier geht es nur um die, die aus diesem Programmordner starten */
const services = async (): Promise<Eingerichtet[]> => (await einbau()?.services()) ?? [];
const here = async (): Promise<Eingerichtet[]> => (await services()).filter((s) => same(s.root, target));
const now = async (s: Eingerichtet): Promise<Eingerichtet | undefined> => (await here()).find((x) => x.where === s.where);
/** Aus einem Terminal des Dienstes endete auch dieser Aufruf, sobald er ihn anhält: das Programm halb getauscht oder halb entfernt, und niemand startete ihn wieder. Also gleich zu Beginn, bevor sich etwas ändert */
async function fromOutside(all: Eingerichtet[]): Promise<void> {
  for (const s of all) {
    if (s.asleep || s.state === 'down') continue;
    let pid: number | undefined;
    try { pid = JSON.parse(String(cli(target, ['service', 'status', '--json'], { of: s, quiet: true }).stdout)).pid ?? undefined; } catch { /* er antwortet nicht */ }
    if (await inside(pid)) throw new Fehler(sag('service.inside'), sag('service.insideFix'));
  }
}

const alien = (dir: string, strange: string): Fehler => new Fehler(sag('einbau.paket.fremderOrdner', { ordner: dir, datei: strange }), sag('einbau.paket.fremderOrdnerHilfe'));
/** Umbenennen scheitert unter Windows, solange noch ein Terminal die alte Laufzeit benutzt oder der Virenschutz hineinsieht */
async function move(a: string, b: string): Promise<void> {
  let why = '';
  if (!await until(() => { try { fs.renameSync(a, b); return true; } catch (e) { why = (e as Error).message; return false; } }, windows ? 20_000 : 0)) throw new Fehler(sag('einbau.paket.belegt', { why }), sag('einbau.paket.belegtHilfe'));
}

async function install(): Promise<number> {
  if (same(from, target)) throw new Fehler(sag('einbau.paket.selbst'));
  const missing = listOf(from)?.find((f) => !fs.existsSync(path.join(from, f))) ?? (listOf(from)?.length ? undefined : 'INHALT');
  if (missing) throw new Fehler(sag('einbau.paket.unvollstaendig', { datei: missing }));
  // Ein Abbruch genau zwischen den beiden Umbenennungen: Die bisherige Fassung liegt noch ganz daneben
  if (look(target).is === 'frei' && look(OLD).is === 'unser') { discard(target); fs.renameSync(OLD, target); }
  for (const d of [target, NEW, OLD]) { const at = look(d); if (at.is !== 'frei' && at.strange) throw alien(d, at.strange); }
  const version = versionOf(from), update = look(target).is === 'unser';
  if (update) await fromOutside(await here());
  for (const d of [NEW, OLD]) discard(d);
  try {
    copy(from, NEW);
    if (process.platform === 'darwin') spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', NEW]); // aus dem Browser geladen, vom Menschen selbst installiert
    const probe = cli(NEW, ['version'], { quiet: true });
    if (probe.status !== 0) {
      const why = (probe.error?.message || String(probe.stderr ?? '')).trim().split('\n').find(Boolean) ?? String(probe.status);
      throw new Fehler(sag('einbau.paket.laeuftNicht'), sag(process.platform === 'linux' ? 'einbau.paket.laeuftNichtLinux' : 'einbau.paket.laeuftNichtHilfe', { why }));
    }
    await exchange(update);
  } finally { try { discard(NEW); } catch { /* die nächste Installation räumt es weg */ } }
  try { discard(OLD); } catch { /* unter Windows noch offen; die nächste Installation räumt es weg */ }

  say(update ? t('einbau.paket.aktualisiert', { version }) : t('einbau.paket.kopiert', { version, ordner: target }));
  const reachable = connect(), all = await services(), ours = all.filter((s) => same(s.root, target)), other = all.find((s) => !s.who && !ours.includes(s)), idle = ours.find((s) => !s.who && s.state === 'down');
  const call = (args: string, sudo = false): string => (windows ? `werkbank ${args}` : command(args, { root: target, sudo }));
  if (idle) say(t('einbau.paket.dienstAus', { befehl: call('service start', !!idle.user) }));
  else if (!ours.length && other) say(t('einbau.paket.andererDienst', { ordner: other.root, befehl: call(`service install${other.user ? ' --system' : ''}`, !!other.user) }));
  else if (!ours.length) say(t('einbau.paket.weiter', { einrichten: call('service install'), koppeln: call('pair') }));
  return windows && !reachable ? WITHOUT_PATH : 0;
}

/** Wer bei jedem Start gleich wieder abstürzt, ist zwischendurch immer wieder kurz da. Als laufend gilt darum erst, wer zehn Sekunden überstanden hat. */
async function steady(s: Eingerichtet): Promise<boolean> {
  // Unter Windows läuft das Dienstprogramm durch, während Werkbank darunter immer wieder neu startet. Dort zählt, ob Werkbank antwortet: 3 heißt nein
  if (windows) return s.state === 'up' && until(() => cli(target, ['service', 'status'], { of: s, quiet: true }).status !== 3, 10_000, 1000);
  let x: Eingerichtet | undefined = s;
  while (x?.state === 'up' && x.age !== undefined && x.age < 10) { await wait(300); x = await now(s); }
  return x?.state === 'up';
}

/** Hält an, was aus dem Ordner läuft, tauscht ihn aus und startet wieder. Geht etwas schief, läuft danach die bisherige Fassung weiter. */
async function exchange(update: boolean): Promise<void> {
  const e = einbau(), stopped: Eingerichtet[] = [], ill = new Set<Eingerichtet>(), start = (s: Eingerichtet): boolean => cli(target, ['service', 'start'], { of: s }).status === 0;
  try {
    for (const s of update ? await here() : []) {
      if (s.state === 'down') continue;
      say(s.who ? t('einbau.paket.stopptVon', { user: s.who.name }) : t('einbau.paket.stoppt'));
      // Die bisherige Fassung hält ihn an: Sie fragt nach, wenn gerade Agents arbeiten. Einer, der nur immer wieder zu starten versucht, hat keine
      let refused = false;
      if (await steady(s)) refused = cli(target, ['service', 'stop', ...yes], { of: s }).status !== 0; else { ill.add(s); await e!.halt(s); }
      // Ihrem Ausgang allein ist nicht zu trauen: Frühere Fassungen meldeten auch nach einem Nein Erfolg
      const left = (await now(s))?.state ?? 'down';
      if (left === 'down') stopped.push(s);
      if (refused || left !== 'down') throw new Fehler(sag('einbau.paket.nichtAngehalten'));
    }
    if (update) await move(target, OLD); else discard(target);
    try { await move(NEW, target); } catch (x) { if (update) fs.renameSync(OLD, target); throw x; }
  } catch (x) { stopped.forEach(start); throw x; }
  // Lief er vorher schon nicht richtig, soll das keine Aktualisierung verhindern, die es vielleicht behebt
  if (stopped.map((s) => [s, start(s)] as const).every(([s, ok]) => ok || ill.has(s))) return;
  for (const s of stopped) await e!.halt(s);
  await move(target, NEW); await move(OLD, target);
  stopped.forEach(start);
  throw new Fehler(sag('einbau.paket.zurueck'));
}

/** Macht `werkbank` aufrufbar, ohne einen fremden Befehl gleichen Namens zu überschreiben. */
function connect(): boolean {
  const programm = launcher(target), names = windows ? ['werkbank.exe', 'werkbank.cmd', 'werkbank.bat'] : ['werkbank'];
  if (!windows) {
    let there: fs.Stats | undefined;
    try { there = fs.lstatSync(link); } catch { /* noch frei */ }
    if (there && !linked()) { say(t('einbau.paket.befehlBelegt', { file: link, programm })); return false; }
    if (!there) { fs.mkdirSync(path.dirname(link), { recursive: true }); fs.symlinkSync(programm, link); }
  }
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean), first = dirs.flatMap((d) => names.map((n) => path.join(d, n))).find((f) => fs.existsSync(f));
  if (first && !same(first, programm)) { say(t('einbau.paket.befehlVerdeckt', { file: first, programm: windows ? programm : link })); return !windows; }
  if (windows) say(t('einbau.paket.pfadWindows'));
  else if (!first) {
    const shell = path.basename(process.env.SHELL ?? ''), datei = shell === 'zsh' ? '~/.zshrc' : shell === 'fish' ? '~/.config/fish/config.fish' : process.platform === 'darwin' ? '~/.bash_profile' : '~/.bashrc';
    say(t('einbau.paket.pfad', { ordner: path.dirname(link), datei, zeile: shell === 'fish' ? `fish_add_path ${path.dirname(link)}` : `export PATH="${path.dirname(link)}:$PATH"` }));
  }
  return true;
}
/** Zeigt der Befehl auf dieses Programm? */
const linked = (): boolean => { try { return fs.lstatSync(link).isSymbolicLink() && same(path.resolve(path.dirname(link), fs.readlinkSync(link)), launcher(target)); } catch { return false; } };

/** Unter Windows löscht danach uninstall.ps1 den Ordner: Die eigene Laufzeit kann sich nicht selbst entfernen. */
async function remove(): Promise<number> {
  const at = look(target);
  if (at.is === 'frei') throw new Fehler(sag('einbau.paket.nichtDa', { ordner: target }));
  if (at.is === 'fremd') throw new Fehler(sag('einbau.paket.nichtUnser', { ordner: target }));
  const all = await here();
  await fromOutside(all);
  for (const s of all) {
    if (s.who) say(t('einbau.paket.entferntVon', { user: s.who.name }));
    if (s.asleep) await einbau()!.forget!(s); else cli(target, ['service', 'uninstall', ...yes], { of: s });
    // Es zählt nur, ob er noch da ist, nicht der Ausgang: Entfernt ihn gerade jemand von Hand, findet die Befehlszeile nichts mehr vor, und das Programm muss trotzdem gehen
    if (await now(s)) throw new Fehler(sag('einbau.paket.erstDienst'));
  }
  if (!windows && linked()) fs.rmSync(link);
  for (const d of [NEW, OLD]) try { discard(d); } catch { /* darf den Rest nicht aufhalten */ }
  if (!windows) discard(target);
  if (at.strange) say(t('einbau.paket.fremdesBleibt', { ordner: target }));
  const data = dataDir();
  say(fs.existsSync(data) && process.getuid?.() !== 0 ? t('einbau.paket.entfernt', { ordner: data }) : t('einbau.paket.entferntLeer'));
  return 0;
}

/** Was das Dateisystem ablehnt, ist kein Programmfehler und bekommt einen Satz */
function plainly(e: unknown): Fehler | undefined {
  if (e instanceof Fehler) return e;
  const { code = '', message } = e as NodeJS.ErrnoException, ordner = path.dirname(target);
  if (/^(ENOSPC|EDQUOT)$/.test(code)) return new Fehler(sag('einbau.paket.voll', { ordner }), sag('einbau.paket.vollHilfe'));
  if (/^(EACCES|EPERM|EROFS)$/.test(code)) return new Fehler(sag('einbau.paket.keinZugriff', { ordner }), sag('einbau.paket.laeuftNichtHilfe', { why: message }));
  return /^E[A-Z]+$/.test(code) ? new Fehler(sag('einbau.paket.dateien', { why: message })) : undefined;
}

setupIo();
useLanguage(chosenLanguage(dataDir()));
einbau();
// Strg+C oder eine abgerissene SSH-Verbindung mitten im Tausch ließen den Dienst stehen. Abbrechen lässt es sich an den Rückfragen
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => {});
for (const s of [process.stdout, process.stderr]) s.on('error', () => {});
(process.argv.includes('--entfernen') ? remove() : install()).then((code) => { process.exitCode = code; }, (e: unknown) => {
  const f = plainly(e);
  if (f) fail(f); else process.stderr.write(`${(e as Error).stack}\n`);
  process.exitCode = 1;
});

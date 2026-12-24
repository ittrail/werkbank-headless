/** Was alle drei Systeme zum Einrichten brauchen: wo das Programm liegt, wem der Dienst gehört und welche Umgebung er bekommt. */
import { spawn, type StdioOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Fehler } from '../src/fehler';
import { sag } from '../src/texte';

/** Laufzeit, Einstieg und Wurzel des Pakets. Verknüpfungen werden aufgelöst: In die Einheit gehört der Ort, nicht der Weg dorthin. */
export function program(): { node: string; script: string; root: string } {
  const script = fs.realpathSync(process.argv[1]);
  return { node: process.execPath, script, root: path.dirname(path.dirname(script)) };
}

/** `WERKBANK_DIENST` gibt dem Dienst einen anderen Namen, etwa für Prüfungen neben einem echten. */
export function serviceName(usual: string): string {
  const name = process.env.WERKBANK_DIENST || usual;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) throw new Fehler(sag('einbau.name', { name }), undefined, 2);
  return name;
}

/**
 * Wie der Mensch diese Befehlszeile aufruft, zum Abschreiben. sudo sucht nicht in ~/.local/bin und auf manchen Systemen nicht einmal in
 * /usr/local/bin: Dort muss der ganze Weg dastehen, sonst endet ein guter Rat mit „command not found“.
 */
export function command(args: string, o: { sudo?: boolean; root?: string } = {}): string {
  const launcher = path.join(o.root ?? program().root, 'bin', 'werkbank'), same = (p: string): boolean => { try { return fs.realpathSync(p) === fs.realpathSync(launcher); } catch { return false; } };
  if (process.platform === 'win32' || same('/usr/bin/werkbank')) return `${o.sudo ? 'sudo ' : ''}werkbank ${args}`;
  const inPath = (process.env.PATH ?? '').split(':').find((p) => p && fs.existsSync(path.join(p, 'werkbank')));
  if (!o.sudo && inPath && same(path.join(inPath, 'werkbank'))) return `werkbank ${args}`;
  const file = [path.join(os.homedir(), '.local/bin/werkbank'), '/usr/local/bin/werkbank'].find(same) ?? launcher;
  return `${o.sudo ? 'sudo ' : ''}${file.startsWith(os.homedir() + '/') && process.getuid!() ? '~' + file.slice(os.homedir().length) : file} ${args}`;
}

/** Ein eingerichteter Dienst, wie ihn die Installation sieht: aus welchem Programmordner er startet und wem er gehört */
export interface Eingerichtet {
  root: string;
  /** Einrichtungsdatei oder Name, daran ist er wiederzuerkennen */
  where: string;
  /** trying = startet gerade oder immer wieder vergeblich */
  state: 'up' | 'trying' | 'down';
  /** Wie viele Sekunden er schon läuft. Fehlt unter Windows: Dort läuft das Dienstprogramm durch, auch wenn Werkbank darunter neu startet */
  age?: number;
  /** Seine Umgebung: Der Datenordner kann woanders liegen als in dieser Shell */
  env: Record<string, string>;
  /** Nur beim Dienst des Systems: in wessen Konto er läuft */
  user?: string;
  /** Nur wenn root den Benutzerdienst eines anderen Kontos vor sich hat */
  who?: Mensch;
  /** Dieses Konto ist gerade nicht angemeldet, sein Dienst lässt sich nur als Datei entfernen */
  asleep?: boolean;
}
/** Was die Installation zusätzlich braucht: Als root tauscht sie ein Programm aus, aus dem jedes Konto einen Dienst eingerichtet haben kann. */
export interface Bestand { services(): Promise<Eingerichtet[]>; halt(s: Eingerichtet): Promise<void>; forget?(s: Eingerichtet): Promise<void> }
/** <Programmordner>/dist/werkbank.js */
export const rootOf = (script: string): string => path.dirname(path.dirname(script));

export interface Ergebnis { code: number; out: string; err: string }
/** Ruft ein Programm des Systems auf. Ausgaben auf Englisch, damit sie auf jedem Rechner gleich zu lesen sind. */
export function call(file: string, args: string[], o: { env?: NodeJS.ProcessEnv; ms?: number; stdio?: StdioOptions; uid?: number; gid?: number; detached?: boolean; cwd?: string; /** für Programme, die kein UTF-8 schreiben */ decode?: (b: Buffer) => string } = {}): Promise<Ergebnis> {
  return new Promise((done) => {
    const { ms = 60_000, decode = String, ...rest } = o, out: Buffer[] = [], err: Buffer[] = [];
    const p = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...rest, env: { ...(o.env ?? process.env), LC_ALL: 'C' } });
    const timer = setTimeout(() => { if (rest.detached && p.pid) { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* eben beendet */ } } p.kill('SIGKILL'); }, ms);
    const end = (code: number, extra = ''): void => { clearTimeout(timer); done({ code, out: decode(Buffer.concat(out)), err: decode(Buffer.concat(err)) + extra }); };
    p.stdout?.on('data', (d: Buffer) => out.push(d)); p.stderr?.on('data', (d: Buffer) => err.push(d));
    p.once('error', (e) => end(127, e.message));
    p.once('close', (code) => end(code ?? 1));
  });
}
export const wait = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
export async function until(ok: () => boolean | Promise<boolean>, ms: number, step = 200): Promise<boolean> {
  for (const end = Date.now() + ms; ; await wait(step)) { if (await ok()) return true; if (Date.now() > end) return false; }
}

/** Erst ganz schreiben, dann umbenennen: Eine halbe Einheit startet beim nächsten Hochfahren nichts mehr. */
export function writeWhole(file: string, text: string, mode: number): void {
  const tmp = `${file}.neu`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(tmp, { force: true });
  try { fs.writeFileSync(tmp, text, { mode, flag: 'wx' }); fs.chmodSync(tmp, mode); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/** Gibt es diesen Prozess? Unter Windows bekommt ein fremder die Nummer oft binnen einer Minute: Nur fragen, wo das nichts anrichtet */
export const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const textIn = (file: string): string => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
/**
 * Läuft dieser Aufruf in einem Terminal des Dienstes mit dieser Nummer? Dann endet er mit ihm, mitten in dem, was er gerade tut.
 * Der Dienst sagt es seinen Terminals in WERKBANK_SERVICE_PID. sudo nimmt die Variable weg; dann zeigen es die Vorfahren und unter Linux, auch bei nohup, die Einheit.
 * Ohne Nummer, weil er gerade nicht antwortet, gilt die aus der Umgebung, solange es ihn gibt.
 */
export async function inside(pid?: number): Promise<boolean> {
  const said = Number(process.env.WERKBANK_SERVICE_PID) || 0;
  if (!pid) return said > 0 && alive(said);
  if (said === pid) return true;
  if (process.platform === 'win32') return false;
  const linux = process.platform === 'linux', unit = linux ? textIn(`/proc/${pid}/cgroup`).trim() : '';
  if (/[^@]\.service$/.test(unit) && unit === textIn('/proc/self/cgroup').trim()) return true;
  for (let n = process.ppid; n > 1; n = Number(linux ? /^PPid:\s*(\d+)/m.exec(textIn(`/proc/${n}/status`))?.[1] : (await call('ps', ['-o', 'ppid=', '-p', String(n)])).out)) if (n === pid) return true;
  return false;
}

export interface Mensch { name: string; uid: number; gid: number; home: string; shell: string }
/** Der Mensch, in dessen Konto der Dienst läuft. Mit sudo ist das, wer sudo aufgerufen hat, nie root selbst. */
export async function person(): Promise<Mensch> {
  const me = os.userInfo();
  if (me.uid !== 0) return { name: me.username, uid: me.uid, gid: me.gid, home: os.homedir(), shell: process.env.SHELL || me.shell || '/bin/sh' };
  const name = process.env.SUDO_USER;
  if (!name || name === 'root') throw new Fehler(sag('einbau.fuerWen'), sag('einbau.fuerWenHilfe', { befehl: command('service install --system', { sudo: true }) }));
  const id = async (flag: string): Promise<number> => Number((await call('id', [flag, name])).out);
  const uid = await id('-u'), gid = await id('-g');
  let home = '', shell = '';
  if (process.platform === 'darwin') {
    const r = (await call('/usr/bin/dscl', ['.', '-read', `/Users/${name}`, 'NFSHomeDirectory', 'UserShell'])).out;
    home = /^NFSHomeDirectory:\s*(.+)$/m.exec(r)?.[1] ?? ''; shell = /^UserShell:\s*(.+)$/m.exec(r)?.[1] ?? '';
  } else [, , , , , home, shell] = (await call('getent', ['passwd', name])).out.trim().split(':');
  if (!uid || !home) throw new Fehler(sag('einbau.fuerWen'), sag('einbau.fuerWenHilfe', { befehl: command('service install --system', { sudo: true }) }));
  return { name, uid, gid, home, shell: shell || '/bin/sh' };
}

/** Was außer PATH aus der Shell des Menschen mitgeht. Schlüssel und Tokens stehen bewusst nicht dabei: Einheiten sind lesbar abgelegt. */
const TAKE = ['LANG', 'LC_ALL', 'LC_CTYPE', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'NODE_EXTRA_CA_CERTS', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'];
const SHORT_LIVED = /^(\/tmp|\/var\/tmp|\/run|\/dev\/shm|\/private\/(tmp|var)|\/var\/(run|folders))(\/|$)|\/fnm_multishells\//;

/** systemd und launchd geben einem Dienst kaum mehr als /usr/bin mit. Claude braucht git, node und alles andere dort, wo der Mensch es im Terminal hat. */
export function pathFor(lists: (string | undefined)[], home: string, exists: (p: string) => boolean = fs.existsSync, real: (p: string) => string = (p) => fs.realpathSync(p)): string {
  const out: string[] = [], own = [path.posix.join(home, '.local/bin'), path.posix.join(home, 'bin')];
  const usual = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/local/sbin', '/usr/sbin', '/sbin', '/snap/bin'];
  for (let p of [...lists.flatMap((l) => (l ?? '').split(':')), ...own, ...usual]) {
    if (!p.startsWith('/')) continue;
    // fnm legt je Terminal eine Verknüpfung an, die mit ihm verschwindet; ihr Ziel bleibt
    if (SHORT_LIVED.test(p)) { try { p = real(p); } catch { continue; } if (SHORT_LIVED.test(p)) continue; }
    p = p.replace(/(?<=.)\/+$/, '');
    // ~/.local/bin darf fehlen: Dorthin installiert sich Claude, vielleicht erst morgen
    if (!out.includes(p) && (p === own[0] || exists(p))) out.push(p);
  }
  return out.join(':');
}

/**
 * Viele SSH-Programme schicken LANG vom eigenen Rechner mit, und dieser kennt die Sprache vielleicht nicht. Dann liest bash Bytes statt Zeichen, und ein getipptes „ü“ zerstört die Zeile.
 * In einer Sitzung ist das mit ihr vorbei, im Dienst bliebe es für immer. Die Sprache der Meldungen hängt an LANG und bleibt darum stehen, ergänzt wird nur, wie Zeichen zu lesen sind.
 */
export function readable(env: Record<string, string>, known: string[]): void {
  const key = (l: string): string => l.toLowerCase().replace(/\.utf-?8/, '.utf8'), has = new Set(known.map(key)), now = key(env.LC_ALL || env.LC_CTYPE || env.LANG || '');
  if (now.includes('.utf8') && has.has(now)) return;
  const use = ['C.UTF-8', 'en_US.UTF-8'].find((l) => has.has(key(l))); if (!use) return;
  if (env.LC_ALL) { env.LANG = env.LC_ALL; delete env.LC_ALL; } // ginge sonst vor
  env.LC_CTYPE = use;
}

/** Umgebung für den Dienst: die der Anmelde-Shell des Menschen, so wie er sie im Terminal hat. */
export async function environment(who: Mensch): Promise<Record<string, string>> {
  const mark = '\u0001', self = process.getuid!() === who.uid;
  const base: NodeJS.ProcessEnv = self ? process.env : { HOME: who.home, USER: who.name, LOGNAME: who.name, SHELL: who.shell, PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' };
  // Node selbst gibt die Umgebung aus, das versteht jede Shell gleich. Ohne eigenes Terminal (detached), sonst griffe sich eine Shell mit -i das des Menschen
  const js = `process.stdout.write(String.fromCharCode(1)+JSON.stringify(process.env)+String.fromCharCode(1))`;
  const r = await call(who.shell, ['-lic', `'${process.execPath.replace(/'/g, `'\\''`)}' -e '${js}'`], { env: { ...base, TERM: 'dumb' }, ms: 10_000, detached: true, cwd: '/', ...(self ? {} : { uid: who.uid, gid: who.gid }) });
  let shell: Record<string, string> = {};
  try { shell = JSON.parse(r.out.split(mark)[1]); } catch { /* keine brauchbare Shell: Es bleibt bei der eigenen Umgebung und den üblichen Ordnern */ }
  // Von root zählt nur die Sprache: Die reicht sudo aus dem Terminal des Menschen durch, alles andere gehört root
  const own: NodeJS.ProcessEnv = self ? process.env : { LANG: process.env.LANG }, env: Record<string, string> = {};
  for (const k of TAKE) {
    const v = own[k] ?? shell[k];
    // LC_ALL setzt call() selbst, ein Proxy mit Kennwort gehört in keine lesbare Datei
    if (v && !(k === 'LC_ALL' && own[k] === undefined) && !(/proxy/i.test(k) && v.includes('@'))) env[k] = v;
  }
  if (process.env.WERKBANK_DATA) env.WERKBANK_DATA = path.resolve(process.env.WERKBANK_DATA);
  env.PATH = pathFor([shell.PATH, own.PATH], who.home);
  if (process.platform === 'linux') readable(env, (await call('locale', ['-a'])).out.split(/\s+/).filter(Boolean));
  return env;
}

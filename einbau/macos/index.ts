/** Einrichten unter macOS mit launchd: als LaunchAgent des Benutzers oder, mit sudo, als LaunchDaemon in seinem Konto. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Einbau } from '../../src/cli/service';
import { Fehler } from '../../src/fehler';
import { sag, t } from '../../src/texte';
import { call, command, environment, person, program, rootOf, serviceName, until, wait, writeWhole, type Bestand, type Eingerichtet, type Mensch } from '../gemeinsam';
import { plist } from './plist';

const root = (): boolean => process.getuid!() === 0;
const label = (): string => serviceName('at.ittrail.werkbank');
const daemonFile = (): string => `/Library/LaunchDaemons/${label()}.plist`;
const agentFile = (home = os.homedir()): string => path.join(home, 'Library/LaunchAgents', `${label()}.plist`);
/**
 * Nur was Node vor dem eigenen Protokoll des Dienstes meldet, etwa ein fehlendes Modul. Beim LaunchDaemon öffnet launchd die Datei als root: Läge sie im
 * Ordner des Benutzers, könnte jedes seiner Programme sie durch eine Verknüpfung ersetzen und root an eine beliebige Stelle schreiben lassen.
 */
const logFile = (system: boolean): string => path.join(system ? '/' : os.homedir(), 'Library/Logs', `${label()}.log`);

const launchctl = (...args: string[]): ReturnType<typeof call> => call('/bin/launchctl', args);
interface Ort { system: boolean; file: string; domain: string; target: string }
const place = (system: boolean, file = system ? daemonFile() : agentFile(), uid = process.getuid!()): Ort => { const domain = system ? 'system' : `gui/${uid}`; return { system, file, domain, target: `${domain}/${label()}` }; };
/** sudo lässt auf dem Mac den Heimordner stehen. Der LaunchAgent darin gehört aber zur Sitzung des Menschen, root träfe ihn unter seiner eigenen Nummer nicht */
function installed(): Ort | undefined { return fs.existsSync(daemonFile()) ? place(true) : !root() && fs.existsSync(agentFile()) ? place(false) : undefined; }
/** Der eingerichtete Dienst. Am LaunchDaemon ändert nur root etwas. */
function need(verb: string): Ort {
  const o = installed();
  if (!o) throw new Fehler(sag('einbau.nichtEingerichtet'), sag('einbau.nichtEingerichtetHilfe'));
  if (o.system && !root()) throw new Fehler(sag('einbau.brauchtSudo'), sag('einbau.brauchtSudoHilfe', { befehl: command(`service ${verb}`, { sudo: true }) }));
  return o;
}

/** Kommt Claude nicht an den Schlüsselbund, legt es die Anmeldung in diese Datei. Sie kann auch ein Dienst lesen, bevor sich jemand anmeldet. */
const signedInByFile = (): boolean => fs.existsSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), '.credentials.json'));

const loaded = async (o: Ort): Promise<string | undefined> => { const r = await launchctl('print', o.target); return r.code ? undefined : r.out; };
/** Sekunden seit dem Start; undefined, wenn es den Prozess nicht gibt */
export async function age(pid: number): Promise<number | undefined> {
  const m = pid ? /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec((await call('ps', ['-o', 'etime=', '-p', String(pid)])).out.trim()) : undefined;
  return m ? [m[1], m[2], m[3], m[4]].reduce((sum, x, i) => sum * [1, 24, 60, 60][i] + Number(x ?? 0), 0) : undefined;
}
const pidIn = (s: string | undefined): string => /^\s*pid = (\d+)$/m.exec(s ?? '')?.[1] ?? '';

async function load(o: Ort, log: string): Promise<void> {
  if (await loaded(o)) return void await launchctl('kickstart', o.target);
  // Ein früheres „disable“ überlebt das Löschen der Datei und ließe den Start stumm scheitern
  await launchctl('enable', o.target);
  let r = await launchctl('bootstrap', o.domain, o.file);
  // Kurz nach dem Entladen antwortet launchd noch mit „5: Input/output error“
  for (let i = 0; r.code && i < 10; i++) { await wait(500); if (await loaded(o)) break; r = await launchctl('bootstrap', o.domain, o.file); }
  if (r.code && !await loaded(o)) throw new Fehler(sag('einbau.launchd', { why: r.err.trim().split('\n')[0] ?? String(r.code) }), sag('einbau.launchdHilfe', { file: o.file }));
  let pid = '';
  if (!await until(async () => !!(pid = pidIn(await loaded(o))), 30_000)) throw new Fehler(sag('einbau.startetNicht'), sag('einbau.dateiHilfe', { file: log }));
  await wait(1500);
  if (pidIn(await loaded(o)) !== pid) throw new Fehler(sag('einbau.startetNicht'), sag('einbau.dateiHilfe', { file: log }));
}
/** Entladen beendet ihn sauber. Nur beenden ginge auch, aber dann startete launchd ihn je nach Exitcode gleich wieder. */
async function unload(o: Ort): Promise<void> {
  if (!await loaded(o)) return;
  const r = await launchctl('bootout', o.target);
  if (!await until(async () => !await loaded(o), 30_000)) throw new Fehler(sag('einbau.launchd', { why: r.err.trim().split('\n')[0] || t('einbau.haengt') }), sag('einbau.launchdHilfe', { file: o.file }));
}

function prepareLog(system: boolean, who: Mensch): string {
  const log = logFile(system);
  // Leer anlegen, im Konto des Menschen: Der LaunchDaemon legte sie sonst als root an, und niemand außer root käme hinein
  fs.rmSync(log, { force: true });
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, 'wx', 0o600);
  try { if (system) fs.fchownSync(fd, who.uid, who.gid); } finally { fs.closeSync(fd); }
  return log;
}

/** Liest auch, was jemand mit plutil in die binäre Form gebracht hat */
async function inspect(o: Ort, who?: Mensch): Promise<Eingerichtet | undefined> {
  if (!fs.statSync(o.file, { throwIfNoEntry: false })?.isFile()) return undefined;
  let p: { ProgramArguments?: string[]; EnvironmentVariables?: Record<string, string>; UserName?: string };
  try { p = JSON.parse((await call('/usr/bin/plutil', ['-convert', 'json', '-o', '-', o.file])).out); } catch { return undefined; }
  const script = p.ProgramArguments?.find((a) => a.endsWith('/dist/werkbank.js')), s = await loaded(o);
  return script ? { root: rootOf(script), where: o.file, age: await age(Number(pidIn(s))), state: s === undefined ? 'down' : pidIn(s) ? 'up' : 'trying', env: p.EnvironmentVariables ?? {}, user: p.UserName, who } : undefined;
}

export const macos: Einbau & Bestand = {
  /** Mit root die Dienste aller Konten */
  async services() {
    const all = [await inspect(place(true))];
    if (!root()) all.push(await inspect(place(false)));
    else for (const block of (await call('/usr/bin/dscacheutil', ['-q', 'user'])).out.split('\n\n')) {
      const at = (k: string): string => new RegExp(`^${k}: (.*)$`, 'm').exec(block)?.[1] ?? '', who: Mensch = { name: at('name'), uid: Number(at('uid')), gid: Number(at('gid')), home: at('dir'), shell: at('shell') };
      if (who.uid >= 500 && who.home.startsWith('/')) all.push(await inspect(place(false, agentFile(who.home), who.uid), who));
    }
    return all.filter((s) => !!s);
  },
  async halt(s) { await unload(place(s.where === daemonFile(), s.where, s.who?.uid)); },
  async install(o) {
    if (o.system && !root()) throw new Fehler(sag('einbau.systemBrauchtRoot'), sag('einbau.systemBrauchtRootHilfe', { befehl: command('service install --system', { sudo: true }) }));
    if (!o.system && root()) throw new Fehler(sag('einbau.nichtAlsRoot'), sag('einbau.nichtAlsRootHilfe', { befehl: command('service install --system', { sudo: true }) }));
    const who = await person(), ort = place(o.system), other = o.system ? place(false, agentFile(who.home), who.uid) : place(true);
    // launchd führt ihn auch dann noch, wenn jemand nur seine Datei gelöscht hat. Zwei Dienste stritten sich um denselben Datenordner
    if (fs.existsSync(other.file) || await loaded(other)) throw new Fehler(sag('einbau.schonAnders', { where: fs.existsSync(other.file) ? other.file : other.target }), o.system ? sag('einbau.schonBenutzerHilfe') : sag('einbau.schonSystemHilfe', { befehl: command('service uninstall', { sudo: true }) }));
    // Ein LaunchAgent lebt in der Sitzung am Bildschirm. Gibt es keine, etwa nur SSH auf einem Mac ohne Monitor, hilft nur der LaunchDaemon
    if (!o.system && (await launchctl('print', ort.domain)).code) throw new Fehler(sag('einbau.keineSitzung'), sag('einbau.keineSitzungHilfe', { befehl: command('service install --system', { sudo: true }) }));
    const env = await environment(who), { node, script } = program();
    await unload(ort);
    const log = prepareLog(o.system, who);
    writeWhole(ort.file, plist({ label: label(), node, script, env, log, user: o.system ? who.name : undefined }), 0o644);
    await load(ort, log);
  },
  async uninstall() {
    const o = need('uninstall');
    await unload(o);
    fs.rmSync(o.file);
    fs.rmSync(logFile(o.system), { force: true });
  },
  async start() { const o = need('start'); await load(o, logFile(o.system)); },
  async stop() { await unload(need('stop')); },
  async restart() { const o = need('restart'), who = await person(); await unload(o); await load(o, prepareLog(o.system, who)); },
  async status() {
    const o = installed();
    if (!o) return { installed: false, running: false, kind: '', boot: false, where: '' };
    const s = await loaded(o);
    return { installed: true, running: !!pidIn(s), trying: s !== undefined && !pidIn(s), kind: o.system ? 'launch-daemon' : 'launch-agent', boot: o.system, where: o.file, note: !o.system ? sag('einbau.erstNachAnmeldung') : signedInByFile() ? undefined : sag('einbau.schluesselbund') };
  },
};

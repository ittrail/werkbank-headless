/** Einrichten unter Linux mit systemd: als Dienst des Benutzers oder, mit sudo, als Dienst des Systems in seinem Konto. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Einbau, EinbauStatus } from '../../src/cli/service';
import { Fehler } from '../../src/fehler';
import { sag, t, type Text } from '../../src/texte';
import { call, command, environment, person, program, rootOf, serviceName, until, wait, writeWhole, type Bestand, type Eingerichtet, type Ergebnis, type Mensch } from '../gemeinsam';
import { read, unit } from './einheit';

const root = (): boolean => process.getuid!() === 0;
const name = (): string => `${serviceName('werkbank')}.service`;
const systemFile = (): string => path.join('/etc/systemd/system', name());
const userFile = (home = os.homedir(), config = process.env.XDG_CONFIG_HOME): string => path.join(config && path.isAbsolute(config) ? config : path.join(home, '.config'), 'systemd/user', name());

/** Kein systemd heißt: nichts, was den Dienst starten könnte. Dann lieber sagen, wie es ohne geht, als etwas halb einrichten. */
function needSystemd(): void {
  if (fs.existsSync('/run/systemd/system')) return;
  let kernel = '';
  try { kernel = fs.readFileSync('/proc/version', 'utf8'); } catch { /* dann eben allgemein */ }
  if (/microsoft/i.test(kernel)) throw new Fehler(sag('einbau.ohneSystemd'), sag(/WSL2/i.test(kernel) ? 'einbau.wsl2Hilfe' : 'einbau.wsl1Hilfe'));
  throw new Fehler(sag('einbau.ohneSystemd'), sag('einbau.ohneSystemdHilfe'));
}

/** `su` und manche SSH-Aufrufe setzen XDG_RUNTIME_DIR nicht, obwohl der Verwalter des Benutzers läuft */
function userEnv(): NodeJS.ProcessEnv {
  const dir = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid!()}`;
  return { ...process.env, XDG_RUNTIME_DIR: dir, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${dir}/bus` };
}
const systemctl = (system: boolean, ...args: string[]): Promise<Ergebnis> => call('systemctl', [system ? '--system' : '--user', '--no-ask-password', '--no-pager', ...args], system ? {} : { env: userEnv() });

/** Aufruf, der gelingen muss. Fehlende Rechte bekommen einen eigenen Satz, alles andere die Worte von systemd. */
async function must(system: boolean, ...args: string[]): Promise<void> {
  const r = await systemctl(system, ...args), why = r.err.trim().split('\n')[0] ?? '';
  if (!r.code) return;
  // Auf schlanken Systemen fehlt polkit, das sonst nach der Berechtigung fragt. Auch dann fehlen nur die Rechte
  if (/authentication|access denied|permission denied|not permitted|PolicyKit/i.test(why)) throw new Fehler(sag('einbau.brauchtSudo'), sag('einbau.brauchtSudoHilfe', { befehl: `sudo systemctl ${args[0]} ${name()}` }));
  throw new Fehler(sag('einbau.systemd', { why: why || `systemctl ${args[0]}: ${r.code}` }), sag('einbau.protokollHilfe', { befehl: journal(system) }));
}
const journal = (system: boolean): string => `journalctl ${system ? '' : '--user '}-u ${name()} -n 50`;

/** Wo der Dienst eingerichtet ist. Der Systemdienst gilt vor dem eigenen. */
function installed(): { system: boolean; file: string } | undefined {
  if (fs.existsSync(systemFile())) return { system: true, file: systemFile() };
  return fs.existsSync(userFile()) ? { system: false, file: userFile() } : undefined;
}
function need(): { system: boolean; file: string } {
  const i = installed();
  if (!i) throw new Fehler(sag('einbau.nichtEingerichtet'), sag('einbau.nichtEingerichtetHilfe'));
  return i;
}
const lingers = (user: string): boolean => fs.existsSync(path.join('/var/lib/systemd/linger', user));
const lingerNote = (user: string): Text => sag('einbau.lingerFehlt', { befehl: `sudo loginctl enable-linger ${user}` });

/** Erst wenn der Prozess ein paar Augenblicke steht, ist er wirklich gestartet: systemd meldet „läuft“, sobald es ihn angelegt hat. */
async function settle(system: boolean): Promise<void> {
  const show = async (): Promise<string> => (await systemctl(system, 'show', name(), '-p', 'ActiveState,NRestarts,MainPID')).out;
  const pid = (s: string): string => /MainPID=(\d+)/.exec(s)?.[1] ?? '0';
  const first = await show();
  await wait(1500);
  const now = await show();
  if (/ActiveState=active/.test(now) && pid(now) !== '0' && pid(now) === pid(first)) return;
  throw new Fehler(sag('einbau.startetNicht'), sag('einbau.protokollHilfe', { befehl: journal(system) }));
}

/** Der Verwalter eines Kontos, von root aus angesprochen: in dessen Namen, denn er gibt nur ihm Auskunft */
const asUser = (who: Mensch): { uid: number; gid: number; cwd: string; env: NodeJS.ProcessEnv } => ({ uid: who.uid, gid: who.gid, cwd: '/', env: { PATH: process.env.PATH, HOME: who.home, USER: who.name, XDG_RUNTIME_DIR: `/run/user/${who.uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${who.uid}/bus` } });
const ask = (who: Mensch | undefined, system: boolean, ...args: string[]): Promise<Ergebnis> => (who ? call('systemctl', ['--user', '--no-pager', ...args], asUser(who)) : systemctl(system, ...args));
/** Seit wie vielen Sekunden der jetzige Prozess läuft. systemd und hrtime zählen nach derselben Uhr. */
const since = (s: string): number | undefined => { const at = Number(/^ExecMainStartTimestampMonotonic=(\d+)/m.exec(s)?.[1]); return at ? Number(process.hrtime.bigint() / 1000n) / 1e6 - at / 1e6 : undefined; };
/** Was dort steht, bestimmt das andere Konto: nur eine gewöhnliche Datei lesen, an einer Pipe bliebe root hängen */
const textOf = (file: string): string => { try { const s = fs.statSync(file); return s.isFile() && s.size < 1e6 ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; } };

async function inspect(file: string, system: boolean, who?: Mensch, asleep = false): Promise<Eingerichtet | undefined> {
  const u = read(textOf(file));
  if (!u) return undefined;
  const s = asleep || !fs.existsSync('/run/systemd/system') ? '' : (await ask(who, system, 'show', name(), '-p', 'ActiveState,ExecMainStartTimestampMonotonic')).out;
  return { root: rootOf(u.script), where: file, age: since(s), state: /=active/.test(s) ? 'up' : !s || /=(inactive|failed)/.test(s) ? 'down' : 'trying', env: { ...u.env, ...(who ? { XDG_RUNTIME_DIR: `/run/user/${who.uid}` } : {}) }, user: system ? u.user : undefined, who, asleep };
}

export const linux: Einbau & Bestand = {
  /** Mit root die Dienste aller Konten, auch derer, die gerade nicht angemeldet sind */
  async services() {
    const all = [await inspect(systemFile(), true)];
    if (!root()) all.push(await inspect(userFile(), false));
    else for (const line of (await call('getent', ['passwd'])).out.split('\n')) {
      const [account, , uid, gid, , home, shell] = line.split(':'), who: Mensch = { name: account, uid: Number(uid), gid: Number(gid), home, shell };
      if (!(who.uid >= 500 && who.uid < 65534 && home?.startsWith('/'))) continue;
      // Ein Angemeldeter kann seine Einheiten woanders haben (XDG_CONFIG_HOME), das weiß sein Verwalter
      const asleep = !fs.existsSync(`/run/user/${uid}/systemd/private`), known = asleep ? '' : (await ask(who, false, 'show', name(), '-p', 'FragmentPath')).out.trim().slice('FragmentPath='.length);
      all.push(await inspect(known || userFile(home, ''), false, who, asleep));
    }
    return all.filter((s) => !!s);
  },
  async halt(s) { await ask(s.who, !s.who && s.where === systemFile(), 'stop', name()); },
  async forget(s) { await call('rm', ['-f', s.where, path.join(path.dirname(s.where), 'default.target.wants', name())], asUser(s.who!)); },
  async install(o) {
    needSystemd();
    if (o.system && !root()) throw new Fehler(sag('einbau.systemBrauchtRoot'), sag('einbau.systemBrauchtRootHilfe', { befehl: command('service install --system', { sudo: true }) }));
    if (!o.system && root()) throw new Fehler(sag('einbau.nichtAlsRoot'), sag('einbau.nichtAlsRootHilfe', { befehl: command('service install --system', { sudo: true }) }));
    const who = await person(), env = await environment(who), file = o.system ? systemFile() : userFile();
    const other = o.system ? userFile(who.home, env.XDG_CONFIG_HOME) : systemFile();
    if (fs.existsSync(other)) throw new Fehler(sag('einbau.schonAnders', { where: other }), o.system ? sag('einbau.schonBenutzerHilfe') : sag('einbau.schonSystemHilfe', { befehl: command('service uninstall', { sudo: true }) }));

    let linger = false;
    if (!o.system) {
      // Eine frühere Einrichtung hat es sich gemerkt; sonst bliebe die Erlaubnis nach dem Entfernen für immer stehen
      linger = fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('X-WerkbankLinger=yes');
      if (!o.atLogon && !lingers(who.name)) linger = !(await call('loginctl', ['--no-ask-password', 'enable-linger', who.name])).code && lingers(who.name);
      // Erst mit der Erlaubnis startet systemd den Verwalter eines Benutzers, der nicht angemeldet ist
      const manager = path.join(userEnv().XDG_RUNTIME_DIR!, 'systemd/private');
      if (!await until(() => fs.existsSync(manager), linger ? 10_000 : 0)) {
        if (linger) await call('loginctl', ['--no-ask-password', 'disable-linger', who.name]);
        throw new Fehler(sag('einbau.keinVerwalter'), sag('einbau.keinVerwalterHilfe', { user: who.name }));
      }
    }
    const version = Number(/^systemd (\d+)/.exec((await call('systemctl', ['--version'])).out)?.[1] ?? 0);
    const { node, script } = program();
    writeWhole(file, unit({ description: t('einbau.beschreibung', { user: who.name }), node, script, env, user: o.system ? who.name : undefined, linger, version }), o.system ? 0o644 : 0o600);
    await must(o.system, 'daemon-reload');
    await must(o.system, 'enable', name());
    await must(o.system, 'restart', name());
    await settle(o.system);
  },
  async uninstall() {
    needSystemd();
    const { system, file } = need(), ours = fs.readFileSync(file, 'utf8').includes('X-WerkbankLinger=yes');
    if (system && !root()) throw new Fehler(sag('einbau.brauchtSudo'), sag('einbau.brauchtSudoHilfe', { befehl: command('service uninstall', { sudo: true }) }));
    await must(system, 'disable', '--now', name());
    fs.rmSync(file);
    await must(system, 'daemon-reload');
    await systemctl(system, 'reset-failed', name()); // meldet einen Fehler, wenn es nichts zu vergessen gab
    // Andere eigene Dienste verlassen sich inzwischen vielleicht auch darauf, dass sie ohne Anmeldung laufen
    const wants = path.join(path.dirname(file), 'default.target.wants');
    if (ours && !(fs.existsSync(wants) && fs.readdirSync(wants).length)) await call('loginctl', ['--no-ask-password', 'disable-linger', os.userInfo().username]);
  },
  async start() { needSystemd(); const { system } = need(); await must(system, 'start', name()); await settle(system); },
  async stop() { needSystemd(); await must(need().system, 'stop', name()); },
  async restart() { needSystemd(); const { system } = need(); await must(system, 'restart', name()); await settle(system); },
  async status(): Promise<EinbauStatus> {
    const i = installed();
    if (!i || !fs.existsSync('/run/systemd/system')) return { installed: !!i, running: false, kind: '', boot: false, where: i?.file ?? '' };
    const s = (await systemctl(i.system, 'show', name(), '-p', 'ActiveState,UnitFileState')).out, user = os.userInfo().username;
    const enabled = /UnitFileState=enabled/.test(s), linger = i.system || lingers(user);
    return { installed: true, running: /ActiveState=active/.test(s), trying: /ActiveState=(activating|deactivating|reloading)/.test(s), kind: i.system ? 'systemd-system' : 'systemd-user', boot: enabled && linger, where: i.file, note: !linger ? lingerNote(user) : undefined };
  },
};

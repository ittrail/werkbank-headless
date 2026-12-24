/** `werkbank service`: Befehle, Rückfragen und Meldungen. Wie ein Dienst auf dem jeweiligen System eingerichtet wird, steht in `einbau/`. */
import { alive, call, environment, inside, person, program } from '../../einbau/gemeinsam';
import type { Lage } from '../dienst';
import { Fehler, isFault } from '../fehler';
import { connect } from '../leitung';
import { dataDir } from '../pfade';
import type { Befund } from '../pruefen';
import { sag, t, tx, type Text } from '../texte';
import { data, plain, say, waiting } from './ausgabe';
import { loadEinbau } from './einbau';
import { confirm } from './fragen';
import { io } from './term';

export interface InstallOptions { /** Ohne Anmeldung, für den ganzen Rechner; braucht root oder Administrator */ system: boolean; /** Windows: Aufgabe bei der Anmeldung statt Dienst */ atLogon: boolean }
export interface EinbauStatus {
  installed: boolean; running: boolean;
  /** Läuft gerade nicht, aber der Aufseher startet ihn wieder, vielleicht immer wieder vergeblich */
  trying?: boolean;
  /** systemd-user, systemd-system, launch-agent, launch-daemon, windows-service, logon-task */
  kind: string;
  /** Startet mit dem Rechner, auch wenn sich niemand anmeldet */
  boot: boolean;
  /** Einrichtungsdatei oder Name des Dienstes, zum Nachsehen */
  where: string;
  note?: Text;
}
export interface Einbau { install(o: InstallOptions): Promise<void>; uninstall(): Promise<void>; start(): Promise<void>; stop(): Promise<void>; restart(): Promise<void>; status(): Promise<EinbauStatus> }

/** Wann er von selbst startet. Eine Anmerkung sagt es genauer und nennt gleich den Ausweg. */
const when = (s: EinbauStatus): void => { if (s.boot || !s.note) say(t(s.boot ? 'service.boot' : 'service.logon')); if (s.note) say(tx(s.note)); };

export type ServiceCommand = 'install' | 'uninstall' | 'start' | 'stop' | 'restart' | 'status';
export interface ServiceFlags extends InstallOptions { yes: boolean }

const PATIENCE = 30_000, MOST = 180_000;
interface Laufend { pid: number; working: number; peers: number }
const live = async (): Promise<Laufend | undefined> => {
  if (process.getuid?.() === 0 && process.env.SUDO_USER) return asOwner();
  try { const l = await connect(dataDir(), waiting); try { const s = await l.ask<Lage>('status'); return { pid: s.pid, working: s.working, peers: s.remote.peers.length }; } finally { l.close(); } } catch (e) { if (e instanceof Fehler && e.exit === 3) return undefined; throw e; }
};
let owner: Promise<{ uid: number; gid: number; env: NodeJS.ProcessEnv }> | undefined;
/** Mit sudo ist diese Befehlszeile root, der Dienst läuft aber im Konto des Menschen und hat dort seinen Datenordner. Gefragt wird darum in seinem Namen. */
async function asOwner(): Promise<Laufend | undefined> {
  owner ??= person().then(async (who) => ({ uid: who.uid, gid: who.gid, env: { ...await environment(who), HOME: who.home, USER: who.name, LOGNAME: who.name } }));
  const { node, script } = program(), r = await call(node, [script, 'status', '--json'], { ...await owner, cwd: '/' });
  if (r.code) return undefined;
  const s = JSON.parse(r.out);
  return { pid: s.pid, working: s.agents.working, peers: s.peers.length };
}
/**
 * Der Aufseher meldet „gestartet“, sobald der Prozess da ist. Gemeint ist aber, dass der Dienst antwortet, und auf einem ausgelasteten Rechner braucht das seine Zeit.
 * Solange der Prozess lebt, wird darum weiter gewartet; lebt keiner mehr, kommt auch nichts mehr.
 */
export async function untilUp(e: Pick<Einbau, 'status'>, before?: number, ask = live, waits = [PATIENCE, MOST]): Promise<void> {
  let told = false;
  for (const since = Date.now(); ; await new Promise((r) => setTimeout(r, 300))) {
    const s = await ask(), took = Date.now() - since;
    if (s && s.pid !== before) return;
    if (took < waits[0]) continue;
    if (took > waits[1] || !await e.status().then((x) => x.running, () => false)) throw new Fehler(sag('service.notUp'), sag('err.seeLogs'));
    if (!told) say(t('service.slow'));
    told = true;
  }
}
/** Mit dem Dienst enden seine Agents. Das sagt er vorher, und zwar mit der Zahl. replaces = beendet wird einer, der von Hand läuft, um dem eingerichteten Platz zu machen: Auch das fragt er */
async function mayStop(s: Laufend | undefined, yes: boolean, replaces = false): Promise<boolean> {
  if (!s || !(replaces || (s.working && !yes))) return true;
  if (replaces) say(t('service.byHand'));
  if (s.working) say(t('service.working', { n: s.working }));
  say();
  if (yes || await confirm(t(replaces ? 'service.byHandAsk' : 'service.workingAsk'))) return true;
  say(t('service.kept'));
  return false;
}
/** Beendet einen Dienst, den kein Aufseher hält, und wartet, bis er seinen Datenordner freigegeben hat */
async function end(s: Laufend): Promise<void> {
  // Mit sudo ist die Steuerleitung die eines anderen Kontos; ein Signal nimmt er auch von root
  if (process.getuid?.() === 0 && process.env.SUDO_USER) process.kill(s.pid, 'SIGTERM');
  else { const l = await connect(dataDir()); await l.ask('stop'); await l.ended; }
  for (const late = Date.now() + PATIENCE; alive(s.pid); await new Promise((r) => setTimeout(r, 100))) if (Date.now() > late) throw new Fehler(sag('service.notDown'), sag('err.seeLogs'));
}
/**
 * Neustart aus einem Terminal des Dienstes. Unter Windows und macOS hielte dieser Aufruf ihn nur an und endete mit ihm, starten könnte ihn dann niemand mehr.
 * Darum beendet er sich selbst, mit einem Ausgang, nach dem sein Aufseher ihn wieder startet. systemd bringt einen Neustart auch ohne den zu Ende, der ihn verlangt hat.
 */
async function again(e: Einbau, s: EinbauStatus, pid: number): Promise<void> {
  const root = process.getuid?.() === 0;
  // Danach käme die Meldung zu spät. Beim Dienst des Systems lehnt systemd ohne sudo aber erst einmal ab
  if (s.kind !== 'systemd-system' || root) { if (io.json) data({ done: 'restart' }); else say(t('service.restartInside')); }
  if (process.platform === 'linux') return e.restart();
  if (root && process.env.SUDO_USER) return void process.kill(pid, 'SIGUSR2');
  const l = await connect(dataDir()); await l.ask('restart'); await l.ended;
}

/** 0 = es ist so, wie der Befehl es wollte. Wer eine Rückfrage verneint, bekommt 1: Skripte wie install.sh dürfen danach nicht weitermachen, als wäre der Dienst beendet. */
export async function service(cmd: ServiceCommand, f: ServiceFlags): Promise<number> {
  const e = await loadEinbau();
  // Nachsehen und Beenden gehen auch, wenn sich der Aufseher nicht fragen lässt, etwa weil ein Virenschutz sein Programm entfernt hat
  let problem: Fehler | undefined;
  const s = await e?.status().catch((x: unknown) => { if (!(x instanceof Fehler) || (cmd !== 'status' && cmd !== 'stop')) throw x; problem = x; return undefined; }), up = await live();
  if (cmd === 'stop' && problem && !up) throw problem;
  if (cmd === 'status') {
    if (io.json) data({ installed: problem ? null : !!s?.installed, running: !!up, kind: s?.kind ?? '', startsAtBoot: !!s?.boot, where: s?.where ?? '', pid: up?.pid ?? null, ...(problem ? { problem: plain(problem.what) } : {}), ...(s?.note ? { note: plain(s.note) } : {}) });
    else if (problem) { say(t(up ? 'service.up' : 'err.notRunning')); say(tx(problem.what)); if (problem.hint) say(tx(problem.hint)); }
    else {
      say(t(!s?.installed ? (up ? 'service.manual' : 'service.none') : up ? 'service.up' : s.running ? 'err.silent' : 'service.down'));
      if (s?.installed) { when(s); if (s.where) say(t('service.where', { where: s.where })); }
    }
    return up ? 0 : 3;
  }
  // Einer, den jemand mit `werkbank run` gestartet hat. Der eingerichtete käme daneben nicht hoch, und seine Antwort sähe aus wie die des neuen
  const byHand = up && !(s?.installed && s.running) ? up : undefined;
  // Aus einem Terminal des Dienstes endet mit ihm auch dieser Aufruf. Er bliebe auf halbem Weg stehen, und an einen entfernten Rechner käme danach niemand mehr
  const inner = cmd !== 'start' && !(byHand && cmd === 'uninstall') && (cmd === 'stop' || cmd === 'install' || !!s?.installed) && await inside(up?.pid);
  if (inner && !(cmd === 'restart' && up && !byHand)) throw new Fehler(sag('service.inside'), sag(byHand ? 'service.insideHandFix' : 'service.insideFix'));
  if (cmd === 'stop' && !s?.running) {
    // Auch ohne Einrichtung lässt sich ein von Hand gestarteter Dienst von einem anderen Terminal aus beenden
    if (!up && !s?.trying) { if (!s?.installed) throw new Fehler(sag('err.notRunning'), undefined, 3); say(t('service.already')); return 0; }
    if (!(await mayStop(up, f.yes))) return 1;
    if (up) await end(up);
    // Nur der Aufseher kann aufhören, es wieder zu versuchen
    if (s?.trying) await e!.stop();
  } else {
    if (!e) throw new Fehler(sag('service.noEinbau'), sag('service.noEinbauFix'));
    if (cmd !== 'install' && !s!.installed) throw new Fehler(sag('service.none'), sag('service.installFix'));
    if (byHand && cmd === 'start') throw new Fehler(sag('service.byHand'), sag('service.byHandFix'));
    const replaces = !!byHand && cmd !== 'uninstall';
    if (cmd !== 'start' && !(byHand && cmd === 'uninstall') && !(await mayStop(up, f.yes, replaces))) return 1;
    if (replaces) await end(byHand);
    if (cmd === 'install') {
      try { await e.install({ system: f.system, atLogon: f.atLogon }); await untilUp(e); } catch (x) {
        // Halb eingerichtet hieße: Er startet beim nächsten Hochfahren vielleicht doch, und niemand rechnet damit
        let undone = false;
        if (!s!.installed) try { if ((await e.status()).installed) { await e.uninstall(); undone = true; } } catch { /* der erste Fehler sagt mehr */ }
        if (!undone) throw x;
        // Weiß der Einbau nur, dass er nicht hochkommt, spräche sein Hinweis von einem eingerichteten Dienst und unter macOS von einer Datei, die es nun nicht mehr gibt
        if (isFault(x, 'einbau.startetNicht', 'service.notUp')) throw new Fehler(sag('service.undone'), sag('service.undoneFix'));
        say(t('service.undone'));
        throw x;
      }
    } else if (cmd === 'restart' && inner) { await again(e, s!, up!.pid); return 0;
    } else if (cmd === 'restart') { await (byHand ? e.start() : e.restart()); await untilUp(e, up?.pid); }
    else { await e[cmd](); if (cmd === 'start') await untilUp(e); }
  }
  if (io.json) { data({ done: cmd }); return 0; }
  say(t(`service.${cmd}Done`));
  if (cmd === 'install') { const now = await e!.status(); when(now); if (!(await live())?.peers) say(t('status.noPeers')); }
  return 0;
}

export async function serviceCheck(): Promise<Befund[]> {
  const e = await loadEinbau();
  if (!e) return [];
  let s: EinbauStatus;
  // Lässt sich der Aufseher nicht fragen, ist das ein Befund und kein Grund, alle anderen für sich zu behalten
  try { s = await e.status(); } catch (x) { return [x instanceof Fehler ? { id: 'service', state: 'bad', text: x.what, hint: x.hint } : { id: 'service', state: 'warn', text: sag('doctor.serviceUnknown') }]; }
  // Dass ein LaunchAgent erst nach der Anmeldung startet, ist so gewollt und steht schon im Text. Jeder andere Hinweis verlangt etwas
  const todo = s.kind === 'launch-agent' ? undefined : s.note;
  return [s.installed ? { id: 'service', state: todo ? 'warn' : 'ok', text: sag(s.boot ? 'doctor.serviceBoot' : 'doctor.serviceLogon'), hint: todo } : { id: 'service', state: 'warn', text: sag('service.none'), hint: sag('service.installFix') }];
}

/** Hauptprogramm des Dienstes: gibt dem Kern, was sonst Electron beisteuert, bedient die Steuerleitung und fährt sauber herunter (docs/DIENST.md). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createKern, type Kern } from 'werkbank/src/kern/kern';
import { isAccessCode } from 'werkbank/src/remote/identity';
import { accessFor, DEFAULT_PROXY } from 'werkbank/src/remote/types';
import { PeerError } from 'werkbank/src/remote/wire';
import { nodeHost } from 'werkbank/src/kern/node-host';
import { system } from 'werkbank/src/kern/system';
import type { Umgebung } from 'werkbank/src/kern/umgebung';
import type { Msg } from 'werkbank/src/shared/i18n';
import type { PeerInfo, RemoteState, Settings, ShareRule, Trouble } from 'werkbank/src/shared/types';
import { Fehler } from './fehler';
import { serveLine, type Befehle, type Kanal, type Steuerung } from './leitung';
import { addressFor, dataDir, desktopDir, filesIn, sameDir } from './pfade';
import { trash } from './papierkorb';
import { describe, openLog, type Level, type Protokoll } from './protokoll';
import { examine, knock, findProgram, type Befund, type Umfeld } from './pruefen';
import { clearRests, privateDir } from './rechte';
import { lock } from './sperre';
import { chosenLanguage, languages, useLanguage } from './sprache';
import { trouble } from './stoerung';
import { sag, t, tx, type Meldung, type Text } from './texte';
import { openVault } from './tresor';
import { canThumb, Thumbs } from './vorschau';

declare const __VERSION__: string;
export const VERSION = __VERSION__;

/* ---------------------------------------------------------------- Was die Befehlszeile erfährt */

/** Ohne Link und Ziffern: Beide gehören nur dem Terminal, in dem gerade gekoppelt wird */
export type Remote = Omit<RemoteState, 'pairing'> & { pairing: Omit<NonNullable<RemoteState['pairing']>, 'share'> | null };
export interface Lage {
  pid: number; since: number; version: string; dir: string; remote: Remote;
  /** Warum es keine Verbindungen gibt und was zu tun ist */
  vault?: { what: Text; hint?: Text };
  /** Dateien, die sich nicht lesen oder speichern ließen. copy = so heißt das beiseitegelegte Original im Datenordner */
  troubles: { text: Msg; copy?: string }[];
  projects: number; hidden: number;
  /** Agents, die gerade arbeiten, und alle, die hier offen sind */
  working: number; open: number;
  /** 0..1, 1 = alle Verläufe gelesen */
  indexing: number;
  root: boolean;
}
export interface Projekt { id: string; name: string; root: string; hidden: boolean; lastActivity: number; running: number }
export interface Einstellung { name: string; proxy: string; /** ein eigener ist gespeichert */ proxyCode: boolean; /** Dieser Proxy steht allen offen, ein eigener ist nicht nötig */ proxyOpen: boolean; connections: boolean; claudePath: string; /** wo das Programm wirklich liegt, '' = nirgends */ claudeFound: string; claudeArgs: string; parkAfterMinutes: number; roots: string[]; language: Settings['language'] }
/** undefined lässt stehen, null setzt auf die Vorgabe zurück */
export interface Aenderung { deviceName?: string; proxy?: string | null; code?: string; claudePath?: string | null; claudeArgs?: string | null; parkAfterMinutes?: number | null; roots?: string[] | null; language?: Settings['language'] }

/* ---------------------------------------------------------------- Der Dienst */

export interface DienstOptions {
  dir?: string;
  /** Ein Aufseher hält stdin offen: `stop` oder ihr Ende beendet den Dienst, `wake` meldet das Aufwachen */
  supervised?: boolean;
  /** Zeilen des Protokolls auch hierhin, etwa im Vordergrund */
  echo?(level: Level, text: string): void;
  /** Läuft; stop() beendet */
  ready?(d: { working(): number; stop(): void }): void;
  /** Nur für Tests: ein Kern ohne Sitzungen */
  make?(u: Umgebung): Kern;
}

const TICK = 10_000, SLEPT = 20_000, DEADLINE = 20_000;
/** Ausgang, nach dem der Aufseher sofort neu startet: `service restart` aus einem Terminal des Dienstes. Jeder andere als 0 und 4 täte es auch, unter Windows aber als Absturz mit Eintrag und Pause */
export const AGAIN = 5;

/** Ohne die Zeichen, mit denen die Befehlszeile Befehle hervorhebt */
const bare = (m: Meldung): string => tx(m).replace(/`/g, '');

/** Läuft, bis jemand den Dienst beendet. Wirft Fehler mit exit 4, wenn ein neuer Versuch nichts ändern würde. */
export async function run(o: DienstOptions = {}): Promise<number> {
  const dir = o.dir ?? dataDir(), files = filesIn(dir);
  useLanguage(chosenLanguage(dir));
  if (sameDir(dir, desktopDir())) throw new Fehler(sag('run.desktopDir', { dir }), sag('run.desktopDirFix'), 4);
  /** Was den Start verhindert hat, als Satz. Was nur gerade klemmt, etwa eine volle Platte, darf der Aufseher noch einmal versuchen */
  const blocked = (e: unknown): Fehler => {
    if (e instanceof Fehler) return e;
    // Eine Datei, die gerade der Virenschutz oder eine Datensicherung festhält, ist beim nächsten Versuch wieder zu lesen
    if (e instanceof PeerError) return new Fehler(e.msg, undefined, (e as { passing?: boolean }).passing === true ? 1 : 4);
    const x = trouble(e, dir);
    return x ? new Fehler(sag('run.blocked', { file: x.file }), x.what, x.passing ? 1 : 4) : new Fehler(sag('run.failed'), sag('err.seeLogs'), 4);
  };
  let unlock: (() => void) | undefined;
  try {
    if (!privateDir(dir)) throw new Fehler(sag('run.foreignDir', { dir }), sag('run.foreignDirFix'), 4);
    unlock = lock(files.lock);
  } catch (e) { throw blocked(e); }
  if (!unlock) throw new Fehler(sag('run.already', { dir }), sag('run.alreadyFix'), 4);

  let folders = (): string[] => [];
  const log = openLog(files.log, o.echo, () => [dir, ...folders()]);
  // Der Kern meldet Unerwartetes über console.error; auf stderr läse es unter einem Dienst niemand
  const consoleError = console.error;
  console.error = (...a: unknown[]) => log.write('error', describe(a));
  const surprise = (e: unknown): void => console.error(t('log.unexpected'), e);
  process.on('uncaughtException', surprise).on('unhandledRejection', surprise);
  try {
    clearRests(dir, [files.key, files.token, files.log]);
    return await serve(o, dir, log, surprise, (f) => { folders = f; });
  } catch (e) {
    const f = blocked(e);
    if (!(e instanceof Fehler || e instanceof PeerError || trouble(e))) surprise(e);
    log.write('error', [f.what, f.hint].filter((m) => !!m).map((m) => bare(m!)).join(' '));
    throw f;
  } finally {
    log.close(); console.error = consoleError;
    process.off('uncaughtException', surprise).off('unhandledRejection', surprise);
    unlock();
  }
}

/** Der Dienst selbst, sobald der Datenordner ihm allein gehört */
async function serve(o: DienstOptions, dir: string, log: Protokoll, surprise: (e: unknown) => void, tellFolders: (f: () => string[]) => void): Promise<number> {
  const files = filesIn(dir), since = Date.now(), note = (m: Meldung): void => log.write('info', bare(m));
  const vault = openVault(files.key), thumbs = new Thumbs();
  let owner: Kanal | undefined, told: Remote | undefined;
  const watchers = new Set<Kanal>();
  const u: Umgebung = {
    dir, version: VERSION, indexer: path.join(__dirname, 'indexer.js'), counter: path.join(__dirname, 'zaehler.js'),
    terminalHost: () => nodeHost(path.join(__dirname, 'terminal-host.js')),
    encrypt: vault.encrypt, decrypt: vault.decrypt,
    trash: (f) => trash(f, dir), thumb: (source, size) => thumbs.make(source, size), thumbs: canThumb,
    languages, region: () => languages().find((l) => l.includes('-')),
    attended: () => false, visible: () => false, resting: () => true, dials: false,
    // Daran merkt die Befehlszeile, dass sie in einem Terminal dieses Dienstes läuft und mit ihm endet
    terminalEnv: { WERKBANK_SERVICE_PID: String(process.pid) },
    on: {
      toast: (kind, text) => { log.write(kind, bare(nameless(text))); owner?.push('toast', { kind, text }); },
      remote: (r) => { trace(r); for (const w of watchers) w.push('remote', view(r, w)); },
    },
  };
  const kern = (o.make ?? createKern)(u), { hub } = kern;
  // Fürs Protokoll. Höchstens alle zehn Sekunden neu, und nie mitten im Nachsehen: Auch der Stand kann etwas zu melden haben
  let roots: string[] = [], rootsAt = 0;
  tellFolders(() => {
    if (Date.now() - rootsAt > 10_000) { rootsAt = Date.now(); try { roots = [...kern.store.settings.roots, ...kern.local().projects.map((p) => p.root)]; } catch { /* dann eben die von vorhin */ } }
    return roots;
  });

  /** Den Link und die Ziffern bekommt nur das Terminal, das die Kopplung begonnen hat */
  const view = (r: RemoteState, to?: Kanal): Remote => {
    const { pairing: p, ...rest } = r;
    if (!p) return { ...rest, pairing: null };
    const { share: _s, link, code, ...step } = p;
    return { ...rest, pairing: to && to === owner ? { ...step, link, code } : step };
  };
  /** Schreibt mit, was sich an den Verbindungen ändert, ohne Namen: Die Kennung reicht, um zwei Geräte auseinanderzuhalten */
  const trace = (r: RemoteState): void => {
    const now = view(r), was = told;
    told = now;
    if (!was || was.enabled !== now.enabled) note(sag(now.enabled ? 'log.on' : 'log.off'));
    // Mit Grund: Ein fehlender Zugangscode sieht sonst aus wie ein Ausfall des Netzes
    if (now.enabled && now.proxyStatus === 'verbunden' && was?.proxyStatus !== 'verbunden') note(sag('log.proxyOn'));
    const why = (x?: Remote): string => (x?.enabled && x.proxyStatus === 'offline' ? bare(x.proxyError ?? sag('log.proxyOff')) : '');
    if (why(now) && why(now) !== why(was)) note(why(now));
    for (const p of now.peers) { const b = was?.peers.find((x) => x.id === p.id); if (b?.status !== p.status && (p.status === 'verbunden' || b?.status === 'verbunden')) note(sag(p.status === 'verbunden' ? 'log.peerOn' : 'log.peerOff', { id: p.id.slice(0, 6) })); }
  };

  const peer = (id: unknown): PeerInfo => { const p = hub.state().peers.find((x) => x.id === id); if (!p) throw new Fehler(sag('err.peerGone')); return p; };
  const checked = (r: { ok: true } | { ok: false; error: Msg }): void => { if (!r.ok) throw new Fehler(r.error); };
  /** Dem Hub genügte ein pair, um für einen unlesbaren Schlüssel einen neuen zu machen, und damit wären alle Kopplungen still dahin. Hier tut das nur, wer Verbindungen eigens aus- und wieder einschaltet. */
  const settle = (): void => {
    const p = vault.problem(), e = hub.state().proxyError;
    if (p) throw new Fehler(p.what, p.hint);
    if (typeof e === 'object' && e.k === 'remote.errKeyUnreadable') throw new Fehler(e);
  };
  const claim = (c: Kanal): void => {
    if (owner && !owner.closed && owner !== c && hub.state().pairing) throw new Fehler(sag('err.pairingBusy'), sag('err.pairingBusyFix'));
    owner = c;
  };
  const mine = (c: Kanal): void => { if (owner !== c) throw new Fehler(sag('err.pairingNotYours')); };
  const surroundings = (): Umfeld => { const r = hub.state(); return { dir, claudePath: kern.store.settings.claudePath, proxy: r.proxy, code: !!r.proxyCode, ...(r.enabled ? { relay: { status: r.proxyStatus, error: r.proxyError } } : {}), vault, terminal: u.terminalHost }; };

  /** Nach einem Zugangscode, den der Proxy ablehnte, wartet der Hub Minuten bis zum nächsten Versuch. Wer gerade etwas geändert hat, wartet nicht mit. */
  const retry = (): void => { const x = hub.state(); if (x.enabled && x.proxyStatus === 'offline') kern.wakeUp(); };

  /** Eine beschädigte Datei ist erledigt, sobald jemand das beiseitegelegte Original gelöscht hat */
  const troubles = async (): Promise<Trouble[]> => {
    for (const x of kern.troubles()) if (x.kind === 'damaged' && x.copy && !fs.existsSync(path.join(dir, x.copy))) try { await kern.call('dismissTrouble', [x.file]); } catch (e) { if (!(e instanceof PeerError)) throw e; }
    return kern.troubles();
  };

  const commands: Befehle = {
    status: async (_a, c): Promise<Lage> => {
      const bad = await troubles(), s = kern.local(), own = s.projects.filter((p) => !p.peer);
      return {
        pid: process.pid, since, version: VERSION, dir, remote: view(hub.state(), c), vault: vault.problem(), troubles: bad.map(({ text, copy }) => ({ text, copy })), projects: own.filter((p) => !p.hidden).length, hidden: own.filter((p) => p.hidden).length,
        working: kern.working().length, open: kern.ptys.list().filter((x) => x.kind === 'claude' && !x.exited).length, indexing: s.indexing, root: process.platform !== 'win32' && process.getuid!() === 0,
      };
    },
    peers: (): PeerInfo[] => hub.state().peers,
    projects: (): Projekt[] => {
      const s = kern.local(), running = new Map<string, number>();
      for (const x of s.sessions) if (x.live) running.set(x.projectId, (running.get(x.projectId) ?? 0) + 1);
      return s.projects.filter((p) => !p.peer).map((p) => ({ id: p.id, name: p.name, root: p.root, hidden: p.hidden, lastActivity: p.lastActivity, running: running.get(p.id) ?? 0 }));
    },
    projectAdd: async (a: { root: string; name?: string }): Promise<{ id: string; name: string }> => {
      const root = String(a.root);
      if (!path.isAbsolute(root) || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Fehler(sag('projects.noFolder', { dir: root }));
      const id = String(await kern.call('createProject', [{ name: String(a.name ?? '').trim(), root }]));
      return { id, name: kern.local().projects.find((p) => p.id === id)?.name ?? path.basename(root) };
    },
    projectHide: (a: { id: string; hidden: boolean }) => kern.call('updateProject', [String(a.id), { hidden: !!a.hidden }]),
    config: (): Einstellung => {
      const s = kern.store.settings, r = hub.state() as RemoteState;
      return { name: r.deviceName, proxy: r.proxy, proxyCode: !!r.proxyCode, proxyOpen: !!accessFor(r.proxy, ''), connections: r.enabled, claudePath: s.claudePath, claudeFound: findProgram(s.claudePath), claudeArgs: s.claudeArgs, parkAfterMinutes: s.parkAfterMinutes, roots: s.roots, language: s.language };
    },
    setup: async (a: Aenderung) => {
      if (a.deviceName !== undefined || a.proxy !== undefined || a.code !== undefined) {
        if (a.code) settle();
        checked(await hub.setup({ ...(a.deviceName !== undefined ? { deviceName: a.deviceName } : {}), ...(a.proxy !== undefined ? { proxy: a.proxy ?? '' } : {}), ...(a.code !== undefined ? { code: a.code } : {}) }));
      }
      if (a.proxy !== undefined || a.code !== undefined) retry();
      const p: Partial<Settings> = {};
      if (a.claudePath !== undefined) p.claudePath = a.claudePath ?? undefined;
      if (a.claudeArgs !== undefined) p.claudeArgs = a.claudeArgs ?? undefined;
      if (a.parkAfterMinutes !== undefined) p.parkAfterMinutes = a.parkAfterMinutes ?? undefined;
      if (a.roots !== undefined) p.roots = a.roots ?? undefined;
      if (a.language !== undefined) p.language = a.language;
      if (Object.keys(p).length) await kern.call('saveSettings', [p]);
    },
    /** Nimmt der Proxy diesen Zugangscode an? Gefragt wird vor dem Speichern, damit ein Tippfehler keinen verdrängt, der stimmt */
    access: (a: { code: string }) => { const code = String(a.code); if (!isAccessCode(code)) throw new Fehler({ k: 'remote.errProxyCode' }); return knock(hub.state().proxy, code); },
    pair: async (a: { share: ShareRule }, c) => { settle(); claim(c); const r = await hub.invite(a.share); checked(r); if (c.closed) hub.cancelPairing(); return r.ok ? { link: r.link } : undefined; },
    join: async (a: { link: string; share: ShareRule }, c) => { settle(); claim(c); checked(await hub.join(String(a.link), a.share)); if (c.closed) hub.cancelPairing(); },
    confirm: (a: { same: boolean }, c) => { mine(c); hub.confirm(a.same === true); },
    cancel: (_a, c) => { mine(c); hub.cancelPairing(); },
    share: (a: { id: string; rule: ShareRule }) => { hub.update(peer(a.id).id, { share: a.rule }); },
    rename: (a: { id: string; name: string }) => { hub.update(peer(a.id).id, { name: String(a.name) }); },
    remove: (a: { id: string }) => { hub.remove(peer(a.id).id); },
    enable: (a: { on: boolean }) => { if (a.on) settle(); hub.enable(a.on === true); retry(); },
    watch: (_a, c) => { watchers.add(c); return view(hub.state(), c); },
    doctor: async (): Promise<Befund[]> => [
      ...await examine(surroundings()),
      ...(await troubles()).map((x): Befund => ({ id: 'data', state: x.kind === 'damaged' ? 'warn' : 'bad', text: x.text, ...(x.copy ? { hint: sag('status.damagedFix', { copy: x.copy }) } : {}) })),
    ],
    stop: () => { setImmediate(stop); },
    restart: () => { if (!watched) throw new Fehler(sag('service.inside'), sag('service.insideHandFix')); setImmediate(() => stop(AGAIN)); },
  };

  /* Beenden: jeder Weg führt hierher, der zweite Ruf wartet nicht mehr */
  const watched = !!(o.supervised || process.env.WERKBANK_AUFSICHT);
  let line: Steuerung | undefined, stopping = false, finished!: (code: number) => void;
  const over = new Promise<number>((r) => { finished = r; });
  const stop = (code = 0): void => {
    if (stopping) return;
    stopping = true;
    note(sag('log.stopping'));
    const late = setTimeout(() => { log.write('error', t('log.stoppedHard')); process.exit(1); }, DEADLINE);
    void (async () => {
      try { await kern.stop(); } catch (e) { surprise(e); }
      thumbs.end();
      await line?.close();
      clearTimeout(late); clearInterval(clock);
      note(sag('log.stopped'));
      finished(code);
    })();
  };

  // Schläft der Rechner, steht auch dieser Takt. Fehlt danach mehr Zeit, als vergangen sein kann, sind alle Leitungen tot, auch wenn sie noch offen aussehen
  let last = Date.now();
  const awake = (what = sag('log.woke')): void => { note(what); kern.wakeUp(); };
  const clock = setInterval(() => { const now = Date.now(); if (now - last > TICK + SLEPT) awake(sag('log.stood', { n: Math.round((now - last) / 1000) })); last = now; }, TICK);

  const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGHUP', ...(process.platform === 'win32' ? ['SIGBREAK' as const] : [])];
  try {
    kern.start();
    line = await serveLine({
      dir, ...addressFor(dir), unexpected: surprise,
      commands: Object.fromEntries(Object.entries(commands).map(([k, f]) => [k, async (a: any, c: Kanal) => {
        if (k === 'pair' || k === 'join' || k === 'watch') c.onClose(() => release(c));
        // Auch „das gilt jetzt, steht aber nicht auf der Platte“ kommt so aus dem Kern
        try { return await f(a, c); } catch (e) { throw e instanceof PeerError ? new Fehler(e.msg) : e; }
      }])),
    });
  } catch (e) { clearInterval(clock); await Promise.resolve(kern.stop()).catch(() => {}); throw e; }
  /** Das Terminal, das koppelt, ist zu: Niemand könnte die Ziffern noch vergleichen, also gilt auch die Einladung nicht mehr */
  function release(c: Kanal): void { watchers.delete(c); if (owner === c) { owner = undefined; if (hub.state().pairing) hub.cancelPairing(); } }

  note(sag('log.started', { version: VERSION, system: `${process.platform} ${os.arch()}` }));
  trace(hub.state());
  const p = vault.problem();
  if (p) log.write('error', bare(p.what));
  const end = (): void => stop(), again = (): void => stop(AGAIN);
  if (o.ready) o.ready({ working: () => kern.working().length, stop: end }); else for (const s of signals) process.on(s, end);
  // Mit sudo kommt die Befehlszeile nicht an die Steuerleitung eines anderen Kontos
  if (watched && process.platform !== 'win32') process.on('SIGUSR2', again);
  if (o.supervised) {
    let rest = '';
    process.stdin.setEncoding('utf8').on('data', (d: string) => {
      const all = (rest + d).split('\n');
      rest = all.pop()!.slice(-100);
      for (const l of all) if (l.trim() === 'stop') stop(); else if (l.trim() === 'wake') awake();
    }).once('end', end).once('error', end).resume();
  }
  const code = await over;
  for (const s of signals) process.off(s, end);
  if (watched && process.platform !== 'win32') process.off('SIGUSR2', again);
  return code;
}
/** Eine Meldung fürs Protokoll: Namen, Ordner und Titel darin gehen niemanden an, der es später liest */
const nameless = (m: Msg): Msg => (typeof m === 'string' || !m.p ? m : { k: m.k, p: Object.fromEntries(Object.entries(m.p).map(([k, v]) => [k, typeof v === 'string' && k !== 'host' && !HARMLESS.test(v) ? '…' : v])) });
/** Eigene Dateien und Kennungen des Systems verraten nichts über den Menschen */
const HARMLESS = /^(?:(?:werkbank|remote)\.json(?:\.defekt-\d+)?|E[A-Z0-9]+)$/;

/** Prüfungen ohne laufenden Dienst: mit der Umgebung dieser Shell. Angelegt wird dabei nichts, auch kein Ordner. */
export async function examineHere(dir = dataDir()): Promise<Befund[]> {
  // Als root wäre es die Umgebung von root. Claude ist dort nicht angemeldet, und was es dabei schreibt, gehörte im Ordner des Menschen danach root
  if (process.getuid?.() === 0 && (fs.existsSync(dir) ? fs.statSync(dir).uid !== 0 : process.env.SUDO_USER)) throw new Fehler(sag('doctor.sudo'), sag('doctor.sudoFix'));
  await system().ready; // vorher kennt findClaude nur die üblichen Orte und nicht den PATH der Login-Shell
  const files = filesIn(dir), read = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) ?? {}; } catch { return {}; } }, remote = read(files.remote), proxy = typeof remote.proxy === 'string' ? remote.proxy : DEFAULT_PROXY;
  return examine({ dir, claudePath: read(files.db).settings?.claudePath || system().findClaude(), proxy, code: !!remote.codes?.[proxy], vault: openVault(files.key), terminal: () => nodeHost(path.join(__dirname, 'terminal-host.js')) });
}

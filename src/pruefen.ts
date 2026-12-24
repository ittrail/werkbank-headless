/** Die Prüfungen von `werkbank doctor`. Sie laufen im Dienst, wenn es ihn gibt: Er hat eine andere Umgebung als die Shell, und auf seine kommt es an. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HostProcess } from 'werkbank/src/kern/umgebung';
import { createIdentity } from 'werkbank/src/remote/identity';
import { accessFor } from 'werkbank/src/remote/types';
import { createRelay } from 'werkbank/src/remote/relay-client';
import { cleanEnv } from 'werkbank/src/shared/env';
import { frist } from './frist';
import { filesIn } from './pfade';
import { fixCommand, isPrivate, openFiles } from './rechte';
import { sag, tx, type Meldung } from './texte';
import type { Tresor } from './tresor';

export interface Befund { id: string; state: 'ok' | 'warn' | 'bad'; text: Meldung; hint?: Meldung }
export interface Umfeld {
  dir: string; claudePath: string; proxy: string; /** Ist für ihn ein Zugangscode gespeichert? */ code: boolean;
  /** Wie es um die Anmeldung am Proxy steht; fehlt, solange Verbindungen aus sind */
  relay?: { status: string; error?: Meldung };
  vault: Tresor; terminal(): HostProcess;
}

const windows = process.platform === 'win32';
const ok = (id: string, text: Meldung): Befund => ({ id, state: 'ok', text });
const bad = (id: string, text: Meldung, hint?: Meldung): Befund => ({ id, state: 'bad', text, hint });
const warn = (id: string, text: Meldung, hint?: Meldung): Befund => ({ id, state: 'warn', text, hint });
const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return url; } };

/** Volle Adresse eines Programms oder '' */
export function findProgram(name: string, env = process.env): string {
  if (path.isAbsolute(name)) return fs.existsSync(name) ? name : '';
  const ends = windows ? ['', ...(env.PATHEXT ?? '.EXE;.CMD').split(';')] : [''];
  for (const d of (env.PATH ?? '').split(path.delimiter)) for (const e of ends) {
    const f = path.join(d, name + e);
    try { if (d && fs.statSync(f).isFile()) { if (!windows) fs.accessSync(f, fs.constants.X_OK); return f; } } catch { /* nicht hier */ }
  }
  return '';
}
/** late = bis dahin kam nichts. Ob das Programm hängt oder nur der Rechner ausgelastet ist, lässt sich von hier nicht sagen; kaputt heißt es darum nicht */
const LONG = 30_000, SOON = 10_000, secs = (ms: number): string => String(ms / 1000);
export const ask = (file: string, args: string[]): Promise<{ code: number; out: string; late: boolean }> => new Promise((r) => {
  // Ein .cmd braucht die Eingabeaufforderung. Mit shell: true setzte Node den Pfad ohne Anführungszeichen ein, und unter C:\Users\Erika Muster hieße Claude kaputt
  const batch = windows && /\.(cmd|bat)$/i.test(file), [run, given] = batch ? [process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `""${file}" ${args.join(' ')}"`]] : [file, args];
  const p = execFile(run, given, { env: cleanEnv(process.env), windowsHide: true, maxBuffer: 1 << 20, windowsVerbatimArguments: batch }, (e, out) => done({ code: e ? Number(e.code) || 1 : 0, out: String(out), late: false }));
  const done = (x: { code: number; out: string; late: boolean }): void => { stop(); r(x); }, stop = frist(LONG, () => { p.stdout?.destroy(); p.stderr?.destroy(); p.kill(); done({ code: 1, out: '', late: true }); });
});

async function claude(o: Umfeld): Promise<Befund[]> {
  const file = findProgram(o.claudePath);
  if (!file) return [bad('claude', sag('doctor.claudeMissing', { file: o.claudePath }), sag('doctor.claudeMissingFix'))];
  const version = await ask(file, ['--version']), n = /\d+\.\d+\.\d+/.exec(version.out)?.[0];
  if (version.late) return [warn('claude', sag('doctor.claudeSlow', { file, s: secs(LONG) }), sag('doctor.claudeSlowFix', { file }))];
  if (version.code || !n) return [bad('claude', sag('doctor.claudeBroken', { file }), sag('doctor.claudeBrokenFix', { file }))];
  // Gelesen wird nur, ob jemand angemeldet ist, nicht wer
  const status = await ask(file, ['auth', 'status', '--json']);
  let signedIn: unknown;
  try { signedIn = JSON.parse(status.out).loggedIn; } catch { /* ältere Fassung ohne diesen Befehl */ }
  return [
    ok('claude', sag('doctor.claude', { version: n })),
    signedIn === true ? ok('login', sag('doctor.login')) : signedIn === false ? bad('login', sag('doctor.loginMissing'), sag(process.platform === 'darwin' ? 'doctor.loginMissingMac' : 'doctor.loginMissingFix')) : warn('login', sag('doctor.loginUnknown'), sag(status.late ? 'doctor.slowFix' : 'doctor.loginUnknownFix')),
  ];
}

const MAX_SKEW = 120_000;
async function proxy(o: Umfeld): Promise<Befund[]> {
  const host = hostOf(o.proxy), late = new AbortController(), stop = frist(SOON, () => late.abort());
  try {
    const at = Date.now(), r = await fetch(new URL('/gesund', o.proxy), { signal: late.signal, redirect: 'error' }), took = Date.now() - at;
    await r.body?.cancel();
    if (!r.ok) return [bad('proxy', sag('doctor.proxyOdd', { host, code: String(r.status) }), sag('doctor.proxyFix'))];
    const there = Date.parse(r.headers.get('date') ?? ''), off = Math.round((at + took / 2 - there) / 1000);
    return [ok('proxy', sag('doctor.proxy', { host, ms: took })), await access(o), !Number.isFinite(off) ? warn('clock', sag('doctor.clockUnknown')) : Math.abs(off) * 1000 > MAX_SKEW ? bad('clock', sag(off > 0 ? 'doctor.clockFast' : 'doctor.clockSlow', { n: Math.round(Math.abs(off) / 60) }), sag('doctor.clockFix')) : ok('clock', sag('doctor.clock'))];
  } catch (e) {
    if (late.signal.aborted) return [bad('proxy', sag('doctor.proxySlow', { host, s: secs(SOON) }), sag('doctor.proxySlowFix'))];
    const why = (e as { cause?: { code?: string } }).cause?.code ?? '';
    return [bad('proxy', sag('doctor.proxyDown', { host }), sag(/CERT|SELF_SIGNED|TLS|SSL/.test(why) ? 'doctor.proxyCert' : why === 'ENOTFOUND' || why === 'EAI_AGAIN' ? 'doctor.proxyName' : 'doctor.proxyFix'))];
  } finally { stop(); }
}

/** Nimmt er diesen Rechner an? Ein fehlender Zugangscode ist der häufigste Fehler am Anfang, und /gesund verrät ihn nicht. */
async function access(o: Umfeld): Promise<Befund> {
  if (!o.relay && o.code) return ok('access', sag('doctor.accessLater'));
  const r = o.relay ?? await knock(o.proxy);
  return r.status === 'verbunden' ? ok('access', sag('doctor.access')) : r.error ? bad('access', r.error) : warn('access', sag('doctor.accessWaiting'));
}
/** Meldet sich mit einem Wegwerf-Ausweis an und legt gleich wieder auf. Der echte entsteht erst, wenn jemand Verbindungen einschaltet. */
export const knock = (url: string, code = accessFor(url, '')): Promise<{ status: string; error?: Meldung }> => new Promise((done) => {
  const look = (): void => { if (relay.status !== 'verbindet') end(); }, end = (): void => { stop(); const { status, error } = relay; relay.close(); done({ status, error }); };
  const stop = frist(SOON, end), relay = createRelay(url, createIdentity(), { status: () => look(), line: (l) => { l.stream.destroy(); }, presence: () => {}, removed: () => false }, {}, code);
  look();
});

function vault(o: Umfeld): Befund {
  const p = o.vault.problem();
  if (p) return bad('vault', p.what, p.hint);
  const { key, remote } = filesIn(o.dir);
  let sealed = '';
  try { sealed = String(JSON.parse(fs.readFileSync(remote, 'utf8')).identity?.key ?? ''); } catch { /* noch nie eingeschaltet */ }
  if (sealed && !o.vault.decrypt(sealed)) return bad('vault', { k: 'remote.errKeyUnreadable' });
  // Eine Probe legte den Schlüssel an, und das soll keine Prüfung tun
  if (!windows && !fs.existsSync(key)) return ok('vault', sag('doctor.vaultNew'));
  return o.vault.decrypt(o.vault.encrypt('werkbank')) === 'werkbank' ? ok('vault', sag('doctor.vault')) : bad('vault', sag('doctor.vaultBroken'), sag('vault.dpapiFix'));
}

function files(o: Umfeld): Befund {
  const f = filesIn(o.dir);
  if (!fs.existsSync(o.dir)) {
    let up = path.dirname(o.dir);
    while (!fs.existsSync(up) && up !== path.dirname(up)) up = path.dirname(up);
    try { fs.accessSync(up, fs.constants.W_OK); } catch { return bad('files', sag('doctor.filesReadOnly', { file: up })); }
    return ok('files', sag('doctor.filesNew', { dir: o.dir }));
  }
  for (const x of [o.dir, f.token, f.key, ...openFiles(o.dir)]) {
    if (!fs.existsSync(x)) continue;
    try { if (!isPrivate(x)) return bad('files', sag('doctor.filesOpen', { file: x }), sag('vault.openFix', { command: fixCommand(x) })); } catch { return bad('files', sag('doctor.filesUnreadable', { file: x })); }
  }
  try { fs.accessSync(o.dir, fs.constants.W_OK); } catch { return bad('files', sag('doctor.filesReadOnly', { file: o.dir })); }
  return ok('files', sag('doctor.files'));
}

function terminal(o: Umfeld): Promise<Befund> {
  return new Promise((done) => {
    const mark = 'werkbank-pruefung', h = o.terminal();
    let seen = '', over = false;
    const end = (b: Befund): void => { if (over) return; over = true; stop(); h.kill(); done(b); };
    const stop = frist(LONG, () => end(warn('terminal', sag('doctor.terminalSilent', { s: secs(LONG) }), sag('doctor.terminalSilentFix'))));
    h.once('exit', () => end(bad('terminal', sag('doctor.terminalDead'), sag('doctor.terminalFix'))));
    h.on('message', (m) => {
      if (m.ev === 'data') { seen += m.data; if (seen.includes(mark)) end(ok('terminal', sag('doctor.terminal'))); }
      else if (m.ev === 'failed') end(bad('terminal', sag('doctor.terminalFailed', { why: m.message }), sag('doctor.terminalFix')));
      else if (m.ev === 'exit' && !seen.includes(mark)) end(bad('terminal', sag('doctor.terminalDead'), sag('doctor.terminalFix')));
    });
    h.postMessage({ op: 'spawn', ...(windows ? { file: 'cmd.exe', args: ['/d', '/c', `echo ${mark}`] } : { file: '/bin/sh', args: ['-c', `echo ${mark}`] }), cwd: fs.existsSync(o.dir) ? o.dir : os.homedir(), env: cleanEnv(process.env), cols: 80, rows: 24 });
  });
}

export async function examine(o: Umfeld): Promise<Befund[]> {
  // Der Proxy zuerst und allein: Programme zu starten hielte seine Antwort auf und verfälschte Dauer und Uhrzeit
  const p = await proxy(o), [c, t] = await Promise.all([claude(o), terminal(o)]);
  const all = [...c, t, ...p, vault(o), files(o), ...(!windows && process.getuid!() === 0 ? [warn('root', sag('doctor.root'), sag('doctor.rootFix'))] : [])];
  // Ein unlesbarer Schlüssel fällt am Proxy und am Tresor auf; einmal genügt
  return all.filter((b, i) => all.findIndex((x) => tx(x.text) === tx(b.text)) === i);
}

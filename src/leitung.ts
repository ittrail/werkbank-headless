/**
 * Örtliche Steuerleitung zwischen Befehlszeile und Dienst: Named Pipe oder Unix-Socket, darauf je Zeile ein JSON.
 *
 *   Dienst → CLI   {v, nonce}
 *   CLI → Dienst   {nonce, proof}     beweist, dass sie dienst.token lesen kann
 *   Dienst → CLI   {ok, proof}        beweist dasselbe
 *   danach         {id, cmd, arg} → {id, ok, data | error, hint}, dazu {event, data} von selbst
 *
 * Das Token selbst geht nie über die Leitung. Unter Windows könnte ein anderes Konto eine Pipe mit diesem Namen anlegen, solange der Dienst nicht läuft;
 * so erfährt es nichts, und die Befehlszeile merkt, dass sie nicht mit dem Dienst spricht.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import { Fehler } from './fehler';
import { frist } from './frist';
import { filesIn } from './pfade';
import { isPrivate, privateDir, writePrivate } from './rechte';
import { sag, type Meldung } from './texte';

const PROTOCOL = 1, MAX_STRANGERS = 16;
/**
 * Solange die Adresse jemand offen hält, lebt der Dienst: Ist er weg, schlägt schon das Verbinden fehl. Bleibt er nur still, ist meist der Rechner ausgelastet.
 * Darum sagt die Befehlszeile nach SLOW, dass sie weiter wartet, und gibt erst nach SILENT auf. Der Dienst lässt ihr für den Ausweis so lange Zeit wie HELLO.
 */
const HELLO = 30_000, SLOW = 5000, SILENT = 60_000;
/** Vor dem Ausweis reichen ein paar hundert Byte, eine Freigabe mit tausend Projekten braucht rund 100 KB */
const MAX_HELLO = 1024, MAX_COMMAND = 1 << 20, MAX_ANSWER = 32 << 20, MAX_WAITING = 8 << 20;

const proof = (token: Buffer, who: 'cli' | 'dienst', theirs: string, mine: string): string => createHmac('sha256', token).update(`werkbank-leitung-${PROTOCOL} ${who} ${theirs} ${mine}`).digest('hex');
const same = (a: unknown, b: string): boolean => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isNonce = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);

/** Zerlegt in Zeilen und bricht ab, sobald eine zu lang wird, statt sie erst zu sammeln */
function lines(s: net.Socket, limit: () => number, fn: (m: any) => void): void {
  let parts: Buffer[] = [], size = 0;
  s.on('data', (d: Buffer) => {
    for (let at = 0; at < d.length && !s.destroyed;) {
      const end = d.indexOf(10, at), piece = d.subarray(at, end < 0 ? d.length : end);
      size += piece.length; parts.push(piece);
      if (size > limit()) return void s.destroy();
      if (end < 0) return;
      const text = Buffer.concat(parts).toString('utf8');
      parts = []; size = 0; at = end + 1;
      let m: unknown;
      try { m = JSON.parse(text); } catch { return void s.destroy(); }
      if (!m || typeof m !== 'object') return void s.destroy();
      fn(m);
    }
  });
}

/* ---------------------------------------------------------------- Dienst */

/** Eine angemeldete Befehlszeile */
export interface Kanal { push(event: string, data: unknown): void; readonly closed: boolean; onClose(fn: () => void): void }
export type Befehle = Record<string, (arg: any, from: Kanal) => unknown>;
export interface Steuerung { close(): Promise<void> }

export async function serveLine(o: { dir: string; address: string; own?: string; commands: Befehle; unexpected(e: unknown): void }): Promise<Steuerung> {
  const windows = process.platform === 'win32', token = randomBytes(32), all = new Set<net.Socket>(), file = filesIn(o.dir).token;
  let unproven = 0;
  const server = net.createServer((s) => {
    const nonce = randomBytes(32).toString('hex'), ends: (() => void)[] = [];
    let known = false;
    if (unproven >= MAX_STRANGERS) return void s.destroy();
    unproven++; all.add(s);
    const calm = frist(HELLO, () => s.destroy()), proven = (): void => { calm(); unproven--; };
    const send = (m: unknown): void => { if (!s.writable) return; if (s.writableLength > MAX_WAITING) s.destroy(); else s.write(JSON.stringify(m) + '\n'); };
    const from: Kanal = { push: (event, data) => send({ event, data }), get closed() { return s.destroyed; }, onClose: (fn) => { ends.push(fn); } };
    s.on('error', () => {}).once('close', () => { all.delete(s); if (!known) proven(); for (const f of ends) f(); });
    lines(s, () => (known ? MAX_COMMAND : MAX_HELLO), (m) => {
      if (!known) {
        if (!isNonce(m.nonce) || !same(m.proof, proof(token, 'cli', nonce, m.nonce))) { send({ ok: false }); return void s.end(); }
        known = true; proven();
        return send({ ok: true, proof: proof(token, 'dienst', m.nonce, nonce) });
      }
      const { id, cmd, arg } = m, run = typeof cmd === 'string' && Object.hasOwn(o.commands, cmd) ? o.commands[cmd] : undefined;
      if (!Number.isSafeInteger(id)) return void s.destroy();
      if (!run) return send({ id, ok: false, error: sag('err.versionCommand'), hint: sag('err.versionFix') });
      void (async () => run(arg ?? {}, from))().then((data) => send({ id, ok: true, data }), (e) => {
        if (e instanceof Fehler) return send({ id, ok: false, error: e.what, hint: e.hint });
        o.unexpected(e);
        send({ id, ok: false, error: sag('err.unexpected'), hint: sag('err.seeLogs') });
      });
    });
    send({ v: PROTOCOL, nonce });
  });
  if (o.own && (!privateDir(o.own) || !isPrivate(o.own))) throw new Fehler(sag('err.socketDir', { dir: o.own }), undefined, 4);
  // Wer hier ankommt, hält die Sperre des Datenordners: Ein Socket, der noch dasteht, stammt von einem abgestürzten Dienst
  if (!windows) fs.rmSync(o.address, { force: true });
  const before = windows ? 0 : process.umask(0o177), listen = (at: string): Promise<string> => new Promise((ok, no) => { server.once('error', no).listen(at, () => { server.removeListener('error', no); ok(at); }); });
  let address = o.address;
  try {
    // Eine Pipe mit diesem Namen kann unter Windows jedes Konto anlegen und damit den Start verhindern. Die Befehlszeile liest die Adresse neben dem Token, es darf also auch eine andere sein
    try { await listen(address); } catch (e) { if (!windows || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e; address = await listen(`${address}-${randomBytes(16).toString('hex')}`); }
  } finally { if (!windows) process.umask(before); }
  server.on('error', o.unexpected);
  if (!windows) fs.chmodSync(o.address, 0o600);
  try { writePrivate(file, `${token.toString('hex')}\n${address}\n`); } catch (e) { server.close(); throw e; }
  return {
    close: async () => {
      fs.rmSync(file, { force: true });
      const done = new Promise<void>((r) => server.close(() => r()));
      for (const s of all) s.end();
      setTimeout(() => { for (const s of all) s.destroy(); }, 500).unref();
      await done;
      // Darin lag nur der Socket. Rekursiv wird hier nichts gelöscht: Was sonst noch darin steht, stammt nicht von uns
      if (o.own) { fs.rmSync(o.address, { force: true }); try { fs.rmdirSync(o.own); } catch { /* nicht leer */ } }
    },
  };
}

/* ---------------------------------------------------------------- Befehlszeile */

export class Leitung {
  private next = 1;
  private open = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  private listeners = new Map<string, ((data: any) => void)[]>();
  readonly ended: Promise<void>;
  constructor(private s: net.Socket) { this.ended = new Promise((r) => { s.once('close', () => { for (const w of this.open.values()) w.no(gone()); this.open.clear(); r(); }); }); }
  /** @internal */
  take(m: any): void {
    if (typeof m.event === 'string') { for (const f of this.listeners.get(m.event) ?? []) f(m.data); return; }
    const w = this.open.get(m.id);
    this.open.delete(m.id);
    if (m.ok) w?.ok(m.data); else w?.no(new Fehler(m.error as Meldung, m.hint as Meldung | undefined));
  }
  ask<T = any>(cmd: string, arg?: unknown): Promise<T> {
    if (this.s.destroyed) return Promise.reject(gone());
    return new Promise<T>((ok, no) => { const id = this.next++; this.open.set(id, { ok, no }); this.s.write(JSON.stringify({ id, cmd, arg }) + '\n'); });
  }
  on(event: string, fn: (data: any) => void): void { this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]); }
  close(): void { this.s.end(); this.s.unref(); }
}
const gone = (): Fehler => new Fehler(sag('err.lineGone'), sag('err.seeStatus'), 3);
export const notRunning = (): Fehler => new Fehler(sag('err.notRunning'), sag(process.getuid?.() === 0 && process.env.SUDO_USER ? 'err.notRunningSudo' : 'err.notRunningFix'), 3);

/** slow = er lässt sich Zeit; der Aufruf wartet weiter */
export async function connect(dir: string, slow?: () => void, waits = [SLOW, SILENT]): Promise<Leitung> {
  const file = filesIn(dir).token;
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === 'ENOENT') throw notRunning();
    // Node nennt beim Lesen eines Ordners die Datei nicht
    if (code !== 'EACCES' && code !== 'EPERM') throw Object.assign(e as Error, { path: file });
    throw new Fehler(sag('err.otherAccount', { dir }), sag('err.otherAccountFix'));
  }
  const [hex = '', address = ''] = text.split('\n'), token = Buffer.from(hex, 'hex');
  if (token.length !== 32 || !address) throw notRunning();
  return new Promise((ok, no) => {
    const s = net.connect(address), mine = randomBytes(32).toString('hex'), calm = (): void => { soon(); late(); }, wrong = (e: Fehler): void => { calm(); s.destroy(); no(e); };
    const soon = frist(waits[0], () => slow?.()), late = frist(waits[1], () => wrong(new Fehler(sag('err.silent'), sag('err.seeLogs'), 3)));
    let theirs = '', known = false;
    const line = new Leitung(s);
    s.on('error', () => wrong(notRunning())).once('close', () => { if (!known) wrong(notRunning()); });
    lines(s, () => (known ? MAX_ANSWER : MAX_HELLO), (m) => {
      if (known) return line.take(m);
      if (!theirs) {
        if (m.v !== PROTOCOL || !isNonce(m.nonce)) return wrong(new Fehler(sag('err.versionLine'), sag('err.versionFix')));
        theirs = m.nonce;
        return void s.write(JSON.stringify({ nonce: mine, proof: proof(token, 'cli', theirs, mine) }) + '\n');
      }
      if (!m.ok || !same(m.proof, proof(token, 'dienst', mine, theirs))) return wrong(new Fehler(sag('err.notOurs'), sag('err.notOursFix')));
      known = true; calm();
      ok(line);
    });
  });
}

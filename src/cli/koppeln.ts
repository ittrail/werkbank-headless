/** Einladen und beitreten: Link und QR-Code, Restzeit, sechs Ziffern, Ergebnis. Der Ablauf und sein Grund stehen in werkbank/docs/VERBINDUNGEN.md. */
import fs from 'node:fs';
import type { PeerInfo, ShareRule } from 'werkbank/src/shared/types';
import type { Einstellung, Projekt, Remote } from '../dienst';
import { Fehler } from '../fehler';
import type { Leitung } from '../leitung';
import { sag, t, tx, type Meldung } from '../texte';
import { data, lines, say } from './ausgabe';
import { Abgebrochen, ask, askSecret, keysLine } from './fragen';
import { argFor, askShare, ruleText, type ShareFlags } from './freigabe';
import { qr, qrNeeds } from './qr';
import { Area, bold, cols, dim, green, interactive, io, measure, onKey, openKeys, rows, safe, sign, spin, width, wrap } from './term';

export interface PairFlags extends ShareFlags { qr: boolean }

/** Die Ziffern vergleicht ein Mensch, also gibt es ohne Terminal nichts anzufangen */
function needHuman(): void { if (!interactive()) throw new Fehler(sag('pair.noTerminal'), sag('pair.noTerminalFix'), 2); }

export async function invite(line: Leitung, flags: PairFlags): Promise<number> {
  needHuman();
  const list = await line.ask<Projekt[]>('projects'), share = await askShare(flags, list, { none: false, title: t('share.title') });
  for (;;) try { return await follow(line, { role: 'invite', qr: flags.qr, share, list, begin: async () => { const r = await line.ask<{ link: string }>('pair', { share }); if (io.json) data({ event: 'invite', link: r.link }, true); } }); } catch (e) { if (io.json || !(await askCode(line, e))) throw e; }
}

/** Prüft den Zugangscode beim Proxy und speichert ihn, wenn er stimmt. Antwortet der Proxy nicht, wird er ungeprüft gespeichert, und die Rückgabe sagt es. */
export async function saveCode(line: Leitung, code: string, host: string): Promise<string | undefined> {
  const r = await line.ask<{ status: string; error?: Meldung }>('access', { code }), m = r.error;
  if (typeof m === 'object' && m.k === 'remote.relayCodeWrong') throw new Fehler(sag('config.codeRejected', { host }));
  await line.ask('setup', { code });
  return r.status === 'verbunden' ? undefined : t('config.codeUnchecked', { why: m ? tx(m) : t('doctor.accessWaiting') });
}
const codeTrouble = (e: unknown) => { const m = e instanceof Fehler && typeof e.what !== 'string' ? e.what : undefined; return m?.k === 'remote.relayCodeNeeded' || m?.k === 'remote.relayCodeWrong' ? m : undefined; };
/** Verlangt der Proxy einen Zugangscode, wird gleich hier danach gefragt, statt jemanden zu einem anderen Befehl zu schicken. false = daran lag es nicht, oder es kam keiner */
async function askCode(line: Leitung, e: unknown): Promise<boolean> {
  const m = codeTrouble(e), host = String(m?.p?.host);
  if (!m) return false;
  // Steht der Proxy allen offen, stört nur der eigene Code. Ohne ihn geht es weiter
  const { proxyOpen } = await line.ask<Einstellung>('config');
  say(t(m.k === 'remote.relayCodeNeeded' ? 'pair.codeNeeded' : 'pair.codeWrong', { host })); say();
  for (;;) {
    const code = (await askSecret(t('config.codeAsk', { host }), t(proxyOpen ? 'pair.codeHintOpen' : 'pair.codeHint'))).trim();
    if (!code) { if (proxyOpen) await line.ask('setup', { code }); return proxyOpen; }
    try { await saveCode(line, code, host); return true; } catch (x) { if (!(x instanceof Fehler)) throw x; say(tx(x.what)); say(); }
  }
}

export async function join(line: Leitung, given: string | undefined, flags: PairFlags): Promise<number> {
  let link = given;
  if (link === '-' || (link === undefined && !process.stdin.isTTY)) link = await fromStdin();
  // Ohne Tastatur an stdin bleibt noch das Terminal selbst; nur Windows gibt es Node nicht heraus
  if (!process.stdin.isTTY) reopenTerminal();
  needHuman();
  if (link === undefined) link = await ask(t('join.ask'), { hint: t('join.hint'), show: shorten, check: (s) => (looksRight(s) ? undefined : t('join.bad')) });
  if (!looksRight(link)) throw new Fehler(sag('join.bad'), undefined, 2);
  const via = hostFrom(link), text = link;
  say(t('join.via', { host: via })); say();
  const list = await line.ask<Projekt[]>('projects'), share = await askShare(flags, list, { none: true, title: t('join.share') });
  try { return await follow(line, { role: 'join', qr: false, share, list, begin: () => line.ask('join', { link: text, share }) }); } catch (e) {
    const m = codeTrouble(e);
    if (!m) throw e;
    // Meist reist der Zugangscode im Link mit. Dann hilft hier kein Eintragen, sondern nur eine neue Einladung
    throw /~[\s\w-]{8}/.test(text) ? new Fehler(sag('join.codeWrong', { host: via }), sag('join.codeWrongFix')) : new Fehler(m, sag('join.codeFix'));
  }
}

/** Nur die Form. Ob der Link gilt, weiß erst die andere Seite; gelesen wird er im Dienst, der auch Umbrüche und Text drumherum verträgt. */
const FORM = /(?:https?:\/\/([^/#\s]+)\/koppeln|werkbank:\/\/koppeln\/([^/#\s]+))\/?(?:#|%23)\s*([\w-][\s\w-]{100,})/i;
const looksRight = (s: string): boolean => FORM.test(s);
const hostFrom = (s: string): string => { const m = FORM.exec(s); return safe(m?.[1] ?? m?.[2] ?? ''); };
/** Auf dem Schirm steht nur, wohin der Link führt. Den Rest braucht niemand zu sehen, auch nicht, wer gerade zuschaut. */
export const shorten = (s: string): string => { const i = s.search(/#|%23/); return i < 0 ? s : s.slice(0, i + 1) + (io.unicode ? '•' : '*').repeat(Math.min(12, Math.max(0, s.length - i - 1))); };

/** Für Geheimes aus einem Skript: weder Prozessliste noch Verlauf der Shell bekommen es zu sehen */
export async function fromStdin(max = 20_000): Promise<string> {
  let s = '';
  for await (const d of process.stdin.setEncoding('utf8')) { s += d; if (s.length > max) break; }
  return s.trim();
}
function reopenTerminal(): void {
  if (process.platform === 'win32') throw new Fehler(sag('join.windowsPipe'), sag('join.windowsPipeFix'), 2);
  const tty = require('node:tty') as typeof import('node:tty');
  let fd: number;
  try { fd = fs.openSync('/dev/tty', 'r+'); } catch { return; /* keins da: needHuman sagt es */ }
  Object.defineProperty(process, 'stdin', { value: new tty.ReadStream(fd), configurable: true });
}

/* ---------------------------------------------------------------- Ablauf */

interface Flow { role: 'invite' | 'join'; qr: boolean; share: ShareRule; list: Projekt[]; begin(): Promise<unknown> }
type Stage = 'start' | 'link' | 'dial' | 'code' | 'wait';
const digitsOf = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;
/** So lange nach dem Erscheinen der Ziffern zählt keine Taste: Was schon unterwegs war, darf nichts bestätigen */
const GUARD = 500;

async function follow(line: Leitung, f: Flow): Promise<number> {
  openKeys();
  let r = await line.ask<Remote>('watch'), stage: Stage = 'start', since = 0, area: Area | undefined, begun = false, busy = true, settled = false;
  const peer = await new Promise<PeerInfo>((ok, no) => {
    const show = (s: Stage): void => {
      if (s === stage && area) return area.paint();
      // Der Link hat einen eigenen Bildschirm, der danach samt Link und Code verschwindet
      area?.close('clear');
      stage = s; since = Date.now();
      area = new Area(() => (s === 'link' ? linkScreen(r, f) : s === 'code' ? codeLines(r) : s === 'wait' ? waitLines(r) : [`${spin()} ${t(s === 'dial' ? 'pair.opened' : f.role === 'invite' ? 'pair.creating' : 'join.dialing')}`]), s === 'link');
      area.paint();
    };
    const end = (fn: () => void): void => { if (settled) return; settled = true; clearInterval(tick); off(); area?.close('clear'); fn(); };
    const failed = (e: unknown): void => end(() => { if (io.json && e instanceof Fehler && !(e instanceof Abgebrochen)) data({ event: 'failed' }, true); no(e); });
    const step = (): void => {
      if (settled) return;
      const p = r.pairing, how = r.pairingEnd, fresh = r.peers.find((x) => x.id === how?.peerId);
      if (!p) {
        if (!begun || busy) return show('start');
        return fresh ? end(() => ok(fresh)) : failed(new Fehler(how?.error ?? sag('pair.lost'), sag('pair.again')));
      }
      show(p.step === 'bestaetigen' ? 'code' : p.step === 'warteAufAndere' ? 'wait' : p.role === 'eingeladen' && p.step === 'wartet' ? 'link' : p.role === 'eingeladen' ? 'dial' : 'start');
    };
    const begin = (): void => { busy = true; f.begin().then(() => line.ask<Remote>('watch')).then((x) => { r = x; begun = true; busy = false; step(); }, failed); };
    line.on('remote', (x: Remote) => { r = x; step(); });
    void line.ended.then(() => failed(new Fehler(sag('err.lineGone'), sag('err.seeStatus'), 3)));
    const off = onKey((k) => {
      if (k.name === 'esc' || k.name === 'stop') { void line.ask('cancel').catch(() => {}); return failed(new Abgebrochen()); }
      if (stage === 'link' && k.name === 'enter' && over(r)) return begin();
      if (stage !== 'code' || k.name !== 'char' || Date.now() - since < GUARD) return;
      const c = k.text.toLowerCase();
      if (c === 'j' || c === 'y') void line.ask('confirm', { same: true }).catch(failed); else if (c === 'n') void line.ask('confirm', { same: false }).catch(failed);
    });
    const tick = setInterval(step, 160);
    begin(); step();
  });
  success(peer, r.peers, f);
  if (!io.json && !(await calls(line, peer))) { say(); say(t('pair.silent', { name: safe(peer.name) })); }
  return 0;
}

/** Eine Werkbank und die App melden sich gleich nach dem Koppeln. Bleibt es still, sitzt dort womöglich auch nur ein Dienst, und das merkte sonst erst jemand, der sich wundert. */
function calls(line: Leitung, p: PeerInfo): Promise<boolean> {
  return new Promise((ok) => {
    const area = new Area(() => wrap(`${spin()} ${t('pair.settling', { name: safe(p.name) })}`)), late = setTimeout(() => done(false), 6000), tick = setInterval(() => area.paint(), 160);
    const off = onKey((k) => { if (k.name === 'esc' || k.name === 'stop') done(true); });
    const look = (r: Remote): void => { const x = r.peers.find((y) => y.id === p.id); if (x?.status !== 'offline' && x?.status !== 'verbindet') done(true); };
    const done = (v: boolean): void => { clearTimeout(late); clearInterval(tick); off(); area.close('clear'); ok(v); };
    line.on('remote', look); area.paint();
    void line.ended.then(() => done(true)); line.ask<Remote>('watch').then(look, () => done(true));
  });
}

/* ---------------------------------------------------------------- Was zu sehen ist */

const left = (r: Remote): number => Math.max(0, Math.ceil(((r.pairing?.expires ?? 0) - Date.now()) / 1000));
const over = (r: Remote): boolean => !left(r);
const quitKey = (): [string, string] => ['Esc', t('pair.withdraw')];

/**
 * Der Schirm mit QR-Code und Link. Der Link steht in ganzer Breite für sich, damit man ihn mit der Maus in einem Zug markieren kann.
 * Zuerst mit Luft, dann eng, dann Text neben dem Code; passt der Code in keiner Anordnung, sagt eine Zeile, wie groß das Fenster sein müsste.
 */
export function linkScreen(r: Remote, f: Pick<Flow, 'qr'>): string[] {
  const link = r.pairing?.link ?? '', c = cols(), high = rows();
  if (over(r)) return [...wrap(t('pair.expired')).map(bold), '', ...wrap(t('pair.expiredText')), '', ...keysLine(['Enter', t('pair.newLink')], ['Esc', t('ask.cancel')])];
  const s = left(r), time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, linkRows = Math.ceil(width(link) / c);
  const words = (w: number) => ({ title: wrap(t(f.qr ? 'pair.linkTitle' : 'pair.linkOnly'), w).map(bold), how: wrap(t(r.pairing?.ownCode ? 'pair.linkHowCode' : 'pair.linkHow'), w), state: [...wrap(t('pair.valid', { time }), w), ...wrap(`${spin()} ${t('pair.waiting')}`, w)], keys: keysLine(quitKey()) });
  const a = words(measure()), need = f.qr ? qrNeeds(link) : undefined;
  const airy = [...a.title, ...a.how, '', '', link, '', ...a.state, '', ...a.keys], warn = r.pairing?.ownCode ? a.how : [], tight = [...a.title, ...warn, link, ...a.state, ...a.keys];
  const taken = (l: string[]): number => l.length - 1 + linkRows;
  if (!f.qr) return airy.filter((l, i) => !(l === '' && airy[i + 1] === ''));
  const full = qr(link, c, high - taken(airy));
  if (full) return [...a.title, ...a.how, '', ...full.lines, '', link, '', ...a.state, '', ...a.keys];
  // Neben dem Code ist Platz: So passt er in ein übliches Fenster von 120 × 30
  const beside = qr(link, c - 3 - 28, high - linkRows);
  if (beside) {
    const b = words(Math.min(48, c - beside.width - 4)), text = [...b.title, '', ...b.how, '', ...b.state, '', ...b.keys], from = Math.max(0, Math.floor((beside.lines.length - text.length) / 2));
    if (text.length <= beside.lines.length) return [...beside.lines.map((l, i) => l + (text[i - from] ? '   ' + text[i - from] : '')), link];
  }
  const close = qr(link, c, high - taken(tight));
  if (close) return [...a.title, ...warn, ...close.lines, link, ...a.state, ...a.keys];
  const bigger = wrap(t('pair.qrBigger', { cols: Math.max(need!.cols, 40), rows: need!.rows + taken(tight) }));
  const plain = [...wrap(t('pair.linkOnly')).map(bold), ...warn, '', link, '', ...a.state, '', ...bigger.map(dim), '', ...a.keys];
  return plain.length - 1 + linkRows <= high ? plain : [link, ...a.state, ...a.keys];
}

const nameOf = (r: Remote): string => safe(r.pairing?.peerName ?? '') || t('pair.otherSide');
export function codeLines(r: Remote): string[] {
  const code = digitsOf(r.pairing?.code ?? ''), blank = ' '.repeat(code.length + 8), name = nameOf(r);
  return [
    ...wrap(t('code.ask', { name })).map(bold), '',
    ...(io.color ? [`  ${sign(blank)}`, `  ${sign(bold(`    ${code}    `))}`, `  ${sign(blank)}`] : [`  [ ${code} ]`]), '',
    ...wrap(t('code.why', { name })), '', ...keysLine([t('ask.yesKey'), t('code.same')], [t('ask.noKey'), t('code.differs')]),
  ];
}
const waitLines = (r: Remote): string[] => [...wrap(`${spin()} ${t('code.waiting', { name: nameOf(r) })}`, measure(), '', '  '), ...wrap(t('code.said'), measure(), '  ').map(dim)];

function success(p: PeerInfo, all: PeerInfo[], f: Flow): void {
  if (io.json) return data({ event: 'paired', peer: { id: p.id, name: p.name } }, true);
  const name = safe(p.name);
  lines([`${green(bold(t('pair.done', { name })))}`]);
  say(ruleText(f.share, f.list.filter((x) => !x.hidden).length, new Set(f.list.map((x) => x.id))), '  ');
  say(t('pair.after', { name: argFor(p, all) }), '  ');
}

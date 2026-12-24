/**
 * Das Terminal: Breiten, Farben, Tasten und eine Fläche, die sich selbst überschreibt. Ohne Bibliothek, denn gebraucht wird wenig davon.
 * Farben sind die 16 des Terminals, damit alles zu seinem hellen oder dunklen Schema passt. Was wichtig ist, steckt nie nur in der Farbe.
 */
import { StringDecoder } from 'node:string_decoder';
import { getLang } from 'werkbank/src/shared/i18n';

/* ---------------------------------------------------------------- Ausgänge */

/** Gespräch mit dem Menschen: stdout, bei --json stderr, damit in der Ausgabe nur Daten stehen */
export const io = { ui: process.stdout as NodeJS.WriteStream, json: false, color: false, unicode: true };
export function setupIo(o: { json?: boolean } = {}, env = process.env): void {
  io.json = !!o.json;
  io.ui = o.json ? process.stderr : process.stdout;
  io.color = !!io.ui.isTTY && !env.NO_COLOR && env.TERM !== 'dumb';
  const loc = env.LC_ALL || env.LC_CTYPE || env.LANG || '';
  io.unicode = process.platform === 'win32' || !loc || /utf-?8/i.test(loc);
}
/** Kann hier jemand antworten? */
export const interactive = (): boolean => !!process.stdin.isTTY && !!io.ui.isTTY && process.env.TERM !== 'dumb';
export const cols = (): number => Math.max(20, io.ui.columns || 80);
export const rows = (): number => Math.max(6, io.ui.rows || 24);
/** Lesbare Zeilenlänge, auch in einem sehr breiten Fenster */
export const measure = (): number => Math.min(cols() - 1, 78);

/* ---------------------------------------------------------------- Aussehen */

const sgr = (on: string, off: string) => (s: string): string => (io.color && s ? `\x1b[${on}m${s}\x1b[${off}m` : s);
export const bold = sgr('1', '22'), dim = sgr('2', '22'), green = sgr('32', '39'), red = sgr('31', '39');
/** Das gelbe Schild: Hier wartet etwas auf einen Menschen. Schwarz auf Gelb ist in jedem Farbschema zu lesen. */
export const sign = sgr('30;43', '39;49');
const GLYPHS = { ok: ['✓', '+'], no: ['✗', 'x'], warn: ['!', '!'], at: ['›', '>'], dot: ['·', '-'], more: ['…', '...'], up: ['↑', '^'], down: ['↓', 'v'], updown: ['↑↓', 'Pfeile'], on: ['■━■', '[=]'], off: ['■ ■', '[ ]'], dial: ['■·■', '[.]'], checked: ['[×]', '[x]'], unchecked: ['[ ]', '[ ]'], half: ['◐◓◑◒', '|/-\\'] } as const;
export const g = (k: keyof typeof GLYPHS): string => GLYPHS[k][io.unicode ? 0 : 1];
export const spin = (): string => { const s = [...g('half')]; return s[Math.floor(Date.now() / 160) % s.length]; };

/* ---------------------------------------------------------------- Breite */

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
export const strip = (s: string): string => s.replace(ANSI, '');
const NONE = /[\p{Mn}\p{Me}\p{Cf}\ue001]/u, WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;
const charWidth = (c: string): number => (NONE.test(c) ? 0 : WIDE.test(c) ? 2 : 1);
/** Spalten, die ein Text belegt */
export const width = (s: string): number => { let n = 0; for (const c of strip(s)) n += charWidth(c); return n; };
/** Fremdes darf keine Steuerzeichen ans Terminal schicken, auch kein Projektname */
export const safe = (s: string): string => s.replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
/** Kürzt reinen Text auf n Spalten; middle lässt Anfang und Ende stehen, gut für Pfade */
export function cut(s: string, n: number, middle = false): string {
  if (width(s) <= n) return s;
  const mark = g('more'), room = n - width(mark), all = [...s];
  if (room <= 0) return mark.slice(0, Math.max(0, n));
  const take = (list: string[], max: number): string[] => { const out: string[] = []; let w = 0; for (const c of list) { w += charWidth(c); if (w > max) break; out.push(c); } return out; };
  if (!middle) return take(all, room).join('') + mark;
  const tail = take([...all].reverse(), Math.ceil(room * 0.6)).reverse(), head = take(all, room - width(tail.join('')));
  return head.join('') + mark + tail.join('');
}
export const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - width(s)));

/**
 * Was in `…` steht, ist zum Abtippen: hervorgehoben und nie umbrochen, auch wenn es länger ist als die Zeile. Dann bricht das Terminal selbst um,
 * und beim Kopieren bleibt der Befehl ganz.
 */
const HOLD = '\ue000', WHOLE = '\ue001';
export function wrap(text: string, max = measure(), indent = '', next = indent): string[] {
  const out: string[] = [];
  for (const para of text.replace(/`([^`]+)`/g, (_m, c: string) => WHOLE + (io.color ? bold(c) : getLang() === 'de' ? `„${c}“` : `“${c}”`).replaceAll(' ', HOLD)).split('\n')) {
    let line = out.length ? next : indent, empty = true;
    for (const w of para.split(' ')) {
      if (!empty && width(line) + 1 + width(w) > max) { out.push(line); line = next; empty = true; }
      let word = w;
      // Ein Wort, das allein zu lang ist (ein Pfad, eine Adresse), bricht mitten durch
      while (width(line) + (empty ? 0 : 1) + width(word) > max && width(word) > max - width(next) && !word.includes(WHOLE)) { const part = [...word].slice(0, Math.max(1, max - width(line) - (empty ? 0 : 1))).join(''); out.push(line + (empty ? '' : ' ') + part); word = word.slice(part.length); line = next; empty = true; }
      line += (empty ? '' : ' ') + word; empty = false;
    }
    out.push(line);
  }
  return out.map((l) => l.replaceAll(HOLD, ' ').replaceAll(WHOLE, ''));
}

/* ---------------------------------------------------------------- Tasten */

export type Key = { name: 'up' | 'down' | 'left' | 'right' | 'home' | 'end' | 'pageup' | 'pagedown' | 'enter' | 'space' | 'tab' | 'esc' | 'back' | 'delete' | 'stop' | 'all' | 'clear' | 'word' } | { name: 'char' | 'paste'; text: string };
const CSI: Record<string, Key['name']> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', '1~': 'home', '7~': 'home', '4~': 'end', '8~': 'end', '5~': 'pageup', '6~': 'pagedown', '3~': 'delete' };
const CTRL: Record<string, Key['name']> = { '\r': 'enter', '\n': 'enter', '\t': 'tab', ' ': 'space', '\x7f': 'back', '\b': 'back', '\x03': 'stop', '\x04': 'stop', '\x01': 'all', '\x15': 'clear', '\x17': 'word' };
const PASTE = ['\x1b[200~', '\x1b[201~'];

/** Zerlegt Eingaben in Tasten. rest ist, was noch nicht vollständig da ist: eine angefangene Folge oder ein offener Einfügeblock. */
export function parseKeys(s: string, final = false): { keys: Key[]; rest: string } {
  const keys: Key[] = [];
  for (let i = 0; i < s.length;) {
    if (s.startsWith(PASTE[0], i)) {
      const end = s.indexOf(PASTE[1], i);
      if (end < 0) return { keys, rest: s.slice(i) };
      keys.push({ name: 'paste', text: s.slice(i + PASTE[0].length, end) }); i = end + PASTE[1].length; continue;
    }
    if (s[i] === '\x1b') {
      const m = /^\x1b(?:\[([0-9;?]*[ -/]*[@-~])|O([A-Za-z]))/.exec(s.slice(i, i + 40));
      if (m) { const name = CSI[(m[1] ?? m[2]).replace(/^1;\d+(?=[A-Z])/, '')]; if (name) keys.push({ name } as Key); i += m[0].length; continue; }
      if (!final && (i + 1 === s.length || /^\x1b[[O][0-9;?]*$/.test(s.slice(i, i + 40)))) return { keys, rest: s.slice(i) };
      keys.push({ name: 'esc' }); i++; continue;
    }
    const c = String.fromCodePoint(s.codePointAt(i)!);
    i += c.length;
    if (CTRL[c]) keys.push({ name: CTRL[c] } as Key); else if (c >= ' ') keys.push({ name: 'char', text: c });
  }
  return { keys, rest: '' };
}

let raw = false, listener: ((k: Key) => void) | undefined, waiting = '', escTimer: NodeJS.Timeout | undefined;
const decoder = new StringDecoder('utf8');
const deliver = (final: boolean): void => {
  const r = parseKeys(waiting, final);
  waiting = r.rest;
  for (const k of r.keys) if (listener) listener(k); else if (k.name === 'stop') leave(1);
};
const onData = (d: Buffer): void => {
  clearTimeout(escTimer);
  waiting += decoder.write(d);
  if (waiting.length > 1 << 20) waiting = '';
  deliver(false);
  // Esc allein ist der Anfang jeder Pfeiltaste: kurz warten, ob noch etwas kommt
  if (waiting && !waiting.startsWith(PASTE[0])) escTimer = setTimeout(() => deliver(true), 60);
};
const killed = (): void => leave(1);
/** Ab hier gehören die Tasten uns. Was jemand tippt, bevor gefragt ist, zählt nicht: Ein Enter auf Vorrat darf nichts bestätigen. */
export function openKeys(): void {
  if (raw) return;
  raw = true;
  process.stdin.setRawMode(true).on('data', onData).resume();
  io.ui.write('\x1b[?2004h');
  process.on('SIGTERM', killed).on('SIGHUP', killed).once('exit', closeKeys);
}
export function closeKeys(): void {
  if (!raw) return;
  raw = false;
  process.stdin.off('data', onData).setRawMode(false).pause();
  process.off('SIGTERM', killed).off('SIGHUP', killed).off('exit', closeKeys);
  io.ui.write('\x1b[?2004l');
}
/** Nur einer hört zu; danach wieder der vorige */
export function onKey(f: (k: Key) => void): () => void { const was = listener; listener = f; return () => { listener = was; }; }
/** Räumt den Bildschirm auf und geht */
export function leave(code: number): never { for (const f of [...cleanups]) f(); closeKeys(); process.exit(code); }
const cleanups = new Set<() => void>();

/* ---------------------------------------------------------------- Fläche */

/**
 * Ein Stück Bildschirm, das sich an Ort und Stelle erneuert. whole = eigener Bildschirm wie bei einem Editor: Danach steht nichts davon mehr da, auch nicht
 * beim Zurückblättern. So kommt der Einladungslink auf den Schirm und wieder herunter.
 */
export class Area {
  private last: string[] = [];
  private open = false;
  private readonly redraw = (): void => { this.last = this.whole ? [] : this.last; this.paint(); };
  private readonly undo = (): void => this.close(this.whole ? 'clear' : 'keep');
  constructor(private lines: () => string[], private whole = false) {}
  private height(): number { const c = cols(); return this.last.reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / c)), 0); }
  private back(): string { const up = this.height() - 1; return this.whole ? '\x1b[H' : this.last.length ? `\r${up > 0 ? `\x1b[${up}A` : ''}` : ''; }
  paint(): void {
    const now = this.lines();
    if (!this.open) { this.open = true; cleanups.add(this.undo); io.ui.on('resize', this.redraw); io.ui.write((this.whole ? '\x1b[?1049h' : '') + '\x1b[?25l'); } else if (now.length === this.last.length && now.every((l, i) => l === this.last[i])) return;
    io.ui.write(`\x1b[?2026h${this.back()}\x1b[J${now.join('\r\n')}\x1b[?2026l`);
    this.last = now;
  }
  /** keep lässt den letzten Inhalt stehen, clear nimmt ihn weg, sonst steht danach das Übergebene da */
  close(end: 'keep' | 'clear' | string[] = 'keep'): void {
    if (!this.open) return;
    this.open = false; cleanups.delete(this.undo); io.ui.off('resize', this.redraw);
    if (this.whole) io.ui.write('\x1b[H\x1b[2J\x1b[?1049l\x1b[?25h');
    else io.ui.write(end === 'keep' ? '\r\n\x1b[?25h' : `${this.back()}\x1b[J${end === 'clear' ? '' : end.map((l) => l + '\r\n').join('')}\x1b[?25h`);
    if (this.whole && Array.isArray(end)) io.ui.write(end.map((l) => l + '\r\n').join(''));
    this.last = [];
  }
}

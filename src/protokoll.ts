/**
 * Protokoll des Dienstes: eine Zeile je Ereignis, höchstens zwei Dateien zu je 1 MB, nur für dieses Konto lesbar.
 * Hinein kommen weder Einladungslinks noch Schlüssel, Ziffern, Terminalinhalte, Namen oder Pfade. Fehler von Node nennen gern den ganzen Pfad oder ein Stück
 * Inhalt; von ihnen bleiben nur Kennung, Aufruf und Stapel (describe). Was sonst Text ist, geht durch redact.
 */
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import util from 'node:util';
import { writePrivate } from './rechte';

const MAX = 1_000_000, MAX_LINE = 4000;
export type Level = 'info' | 'error';

/**
 * Wie weit ein Pfad ohne Anführungszeichen reicht: bis zum letzten Schrägstrich der Zeile und dem Wort danach, was auch immer dazwischen steht. Das nimmt manchmal
 * ein paar Wörter zu viel mit; umgekehrt bliebe von „Neue Sache (alt)\plan.md“ der Name stehen. Schluss ist vor dem nächsten Pfad, Doppelpunkt und Anführungszeichen.
 */
const REST = String.raw`(?:(?:(?!\s(?:[a-z]:[\\/]|\\\\|~?\/\S))[^\n:"\x60'<>]|(?<=[\p{L}\p{N}])'(?=[\p{L}\p{N}]))*[\\/])?[^\s:)\],'"\x60]*`;
const START = new RegExp(String.raw`(^|[^\p{L}\p{N}_])(?:(?:\\\\[?.]\\)?[a-z]:[\\/]|\\\\(?=[^\s\\])|~\/|\/(?=[^\s/]+\/))${REST}`, 'giu');
const literal = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
/** Windows nimmt beide Schrägstriche, und in ausgegebenen Objekten steht der eine doppelt */
const anySlash = (f: string): string => (process.platform === 'win32' ? f.split(/[\\/]+/).map(literal).join(String.raw`[\\/]+`) : literal(f));

/**
 * Nimmt heraus, was nicht ins Protokoll gehört. Eigene Programmdateien bleiben mit ihrem Namen stehen, sonst wäre ein Fehler nicht zu finden.
 * folders = Ordner, die man kennt: Bei ihnen ist auch mit Leerzeichen und Klammern klar, wo der Pfad anfängt und wie weit er reicht.
 */
export function redact(text: string, programDir = __dirname, folders: string[] = []): string {
  const known = [...new Set([os.homedir(), ...folders])].filter((f) => f.length > 3).sort((a, b) => b.length - a.length).map(anySlash).join('|') || '(?!)';
  return text
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(-----END [^-]+-----|$)/g, '<Schlüssel>')
    .replace(/\b(https?|werkbank|wss?):\/\/[^\s"'<>]*/gi, (u) => { try { const x = new URL(u); return x.protocol === 'werkbank:' ? 'werkbank:…' : `${x.protocol}//${x.host}`; } catch { return '<Adresse>'; } })
    .replace(new RegExp(`(?:${anySlash(programDir)}|${literal(pathToFileURL(programDir).href)})[\\\\/]`, process.platform === 'linux' ? 'g' : 'gi'), '')
    // Im Stapel steht er vor Zeile und Spalte
    .replace(/^(\s*at (?:async )?(?:[^\n]*?\()?)(?:file:\/\/)?(?:[a-z]:[\\/]|\/)[^\n]*?(:\d+:\d+\)?)$/gim, '$1<Pfad>$2')
    .replace(/\bfile:\/\/[^\s"'<>)]*?((?::\d+){0,2})(?=$|[\s"'<>),;\]}])/gim, '<Pfad>$1')
    // In Anführungszeichen steht er ganz, auch mit Leerzeichen. Ein Apostroph mitten im Namen ist noch nicht das Ende
    .replace(/(['"`])(?:[a-z]:[\\/]|\\\\|~?\/)[^\n]*?\1(?=$|[\s,;:.)\]}])/gim, '<Pfad>')
    .replace(new RegExp(`(?:${known})${REST}`, process.platform === 'linux' ? 'gu' : 'giu'), '<Pfad>')
    .replace(START, '$1<Pfad>')
    .replace(/[\w+/-]{40,}={0,2}/g, '<…>');
}

export interface Protokoll { write(level: Level, text: string): void; close(): void }
export function openLog(file: string, echo?: (level: Level, text: string) => void, folders: () => string[] = () => []): Protokoll {
  let fd = -1, size = 0;
  const open = (): void => { if (!fs.existsSync(file)) writePrivate(file, ''); fd = fs.openSync(file, 'a', 0o600); size = fs.fstatSync(fd).size; };
  return {
    write: (level, text) => {
      const line = redact(text, __dirname, folders()).slice(0, MAX_LINE).trimEnd().replace(/\r?\n/g, '\n    ');
      echo?.(level, line);
      try {
        if (fd < 0) open();
        if (size > MAX) { fs.closeSync(fd); fd = -1; fs.renameSync(file, file + '.alt'); open(); }
        size += fs.writeSync(fd, `${new Date().toISOString()} ${level === 'error' ? '!' : '-'} ${line}\n`);
      } catch { if (fd >= 0) try { fs.closeSync(fd); } catch { /* schon zu */ } fd = -1; /* Platte voll oder gesperrt: der Dienst läuft weiter */ }
    },
    close: () => { if (fd >= 0) fs.closeSync(fd); fd = -1; },
  };
}
/** Meldungen des Systems nennen den Pfad, die von JSON.parse ein Stück vom Inhalt. Was geschah, sagen auch Kennung, Aufruf und Stapel. */
function fault(e: NodeJS.ErrnoException): string {
  const what = e.code && e.syscall ? `${e.code} ${e.syscall.split(' ')[0]}` : e.name === 'SyntaxError' ? '' : e.message;
  return `${e.name}${what && ': '}${what}${/\n\s+at [\s\S]*$/.exec(e.stack ?? '')?.[0] ?? ''}`;
}
export const describe = (a: unknown[]): string => a.map((x) => (x instanceof Error ? fault(x) : typeof x === 'string' ? x : util.inspect(x, { depth: 1, breakLength: Infinity }))).join(' ');

/* ---------------------------------------------------------------- Lesen, für `werkbank logs` */

export interface Entry { at: number; level: Level; text: string }
export function parse(text: string): Entry[] {
  const out: Entry[] = [];
  for (const l of text.split('\n')) {
    const m = /^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([!-]) (.*)$/.exec(l);
    if (m) out.push({ at: Date.parse(m[1]), level: m[2] === '!' ? 'error' : 'info', text: m[3] });
    else if (out.length && l.startsWith('    ')) out[out.length - 1].text += '\n' + l.slice(4);
  }
  return out;
}

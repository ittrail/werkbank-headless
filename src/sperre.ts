/**
 * Ein Dienst je Datenordner. Die Sperre hält das Betriebssystem, solange der Prozess lebt: Nach einem Absturz bleibt nichts liegen,
 * und zwei gleichzeitige Starts können sich nicht überholen, wie es bei einer Datei mit Prozessnummer geschähe.
 */
import fs from 'node:fs';
import os from 'node:os';
import type koffiType from 'koffi';
import { Fehler } from './fehler';
import { sag } from './texte';
import { holdFile } from './windows';

const LOCK_EX = 2, LOCK_NB = 4;

/** undefined = ein anderer Prozess hält sie schon. Wirft, wenn es am Dateisystem liegt. */
export function lock(file: string): (() => void) | undefined {
  if (process.platform === 'win32') return holdFile(file);
  const koffi = require('koffi') as typeof koffiType, flock = koffi.load(null).func('int flock(int fd, int how)'); // aus der Bibliothek, die Node selbst benutzt, ob glibc, musl oder macOS
  // Node öffnet mit O_CLOEXEC: Terminals und Agents erben die Sperre nicht
  const fd = fs.openSync(file, 'a', 0o600);
  if (!flock(fd, LOCK_EX | LOCK_NB)) return () => fs.closeSync(fd);
  const no = koffi.errno(), other = trouble(file, no);
  fs.closeSync(fd);
  if (other) throw other;
  return undefined;
}
/** undefined = jemand hält sie. Alles andere liegt am Dateisystem: Manches Netzlaufwerk kennt keine Sperren; ENOLCK heißt dagegen nur, dass gerade keine zu haben ist */
export function trouble(file: string, no: number): Fehler | undefined {
  const all = os.constants.errno, { EWOULDBLOCK, EAGAIN, ENOLCK } = all, code = Object.entries(all).find(([, n]) => n === no)?.[0] ?? String(no);
  return no === EWOULDBLOCK || no === EAGAIN ? undefined : new Fehler(sag('run.noLock', { file, code }), sag('run.noLockFix'), no === ENOLCK ? 1 : 4);
}

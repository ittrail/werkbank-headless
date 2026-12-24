// Räumt Prozesse weg, die eine Prüfung unter macOS liegen lässt. Kein pkill: Dessen Muster ist ein regulärer Ausdruck, und mit einem leeren oder zu kurzen Pfad träfe es alles, was dem Benutzer gehört.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ps = (...args) => (spawnSync('/bin/ps', args, { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map(([, pid, ppid, uid, command]) => ({ pid: +pid, ppid: +ppid, uid: +uid, command }));
const FIELDS = 'pid=,ppid=,uid=,command=';

/** Wirft, wenn dir kein Ordner ist, den eine dieser Prüfungen mit mkdtemp angelegt hat */
export function ownDir(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !/^(\.werkbank-einbau|frage)-[A-Za-z0-9]{6}$/.test(path.basename(dir)) || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Kein Ordner dieser Prüfung, beendet wird nichts: ${JSON.stringify(dir)}`);
  return dir + path.sep;
}
/** Beendet die eigenen Prozesse, in deren Befehlszeile dir als fester Text steht, jeden einzeln über seine Nummer. Nie sich selbst oder einen Vorfahren. */
export function endIn(dir) {
  const inside = ownDir(dir), all = ps('-axo', FIELDS), mine = (p) => p.uid === process.getuid() && p.command.includes(inside), line = new Set();
  for (let pid = process.pid; pid > 1 && !line.has(pid); pid = all.find((p) => p.pid === pid)?.ppid ?? 0) line.add(pid);
  const ended = [];
  for (const { pid } of all.filter((p) => mine(p) && !line.has(p.pid))) {
    // Seit der Liste kann die Nummer jemand anderem gehören
    if (!ps('-o', FIELDS, '-p', String(pid)).some(mine)) continue;
    try { process.kill(pid, 'SIGKILL'); ended.push(pid); } catch { /* schon weg */ }
  }
  return ended;
}

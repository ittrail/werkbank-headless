/** Wer außer diesem Konto an eine Datei kommt. Unter Windows zählt die Zugriffsliste, sonst Besitzer und Rechtebits. */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { aclStrangers, dropAcl } from './macos';
import * as win from './windows';

const windows = process.platform === 'win32', macos = process.platform === 'darwin';

/** Vertraut wird diesem Konto, dem System und den Administratoren (die kommen ohnehin überall hin); CO und OW meinen den Besitzer */
const TRUSTED = new Set(['SY', 'BA', 'CO', 'OW', 'S-1-5-18', 'S-1-5-32-544', 'S-1-3-0', 'S-1-3-4']);
/** Fremde Kennungen, denen eine Zugriffsliste (SDDL) etwas erlaubt, dazu ein fremder Besitzer. own = nur, was an der Datei selbst steht: ohne Geerbtes und ohne den Besitzer */
export function strangers(sddl: string, me: string, own = false): string[] {
  const owner = /^O:(S-[\d-]+|[A-Z]{2})/.exec(sddl)?.[1] ?? '', dacl = /D:([A-Z_]*)((?:\([^)]*\))*)/.exec(sddl);
  // Ohne Liste oder mit NO_ACCESS_CONTROL darf jeder alles
  if (!dacl || dacl[1].includes('NO_ACCESS_CONTROL')) return ['*'];
  const known = (s: string): boolean => s === me || TRUSTED.has(s);
  const allowed = [...dacl[2].matchAll(/\(([^)]*)\)/g)].map((m) => m[1].split(';')).filter((a) => /^(A|OA|XA)$/.test(a[0]) && !a[1].includes('IO') && !(own && a[1].includes('ID'))).map((a) => a[5] ?? '');
  return [...new Set([...(own || known(owner) ? [] : [owner]), ...allowed.filter((s) => !known(s))])];
}

/** Kommt nur dieses Konto heran? Wirft, wenn es die Datei nicht gibt. */
export function isPrivate(file: string): boolean {
  if (windows) { fs.lstatSync(file); return !strangers(win.security(file), win.sid()).length; }
  const s = fs.lstatSync(file);
  return !s.isSymbolicLink() && s.uid === process.getuid!() && !(s.mode & 0o077) && !(macos && aclStrangers(file).length);
}
/** Befehl, mit dem der Mensch zu weite Rechte wieder eng macht */
export function fixCommand(file: string): string {
  const s = fs.statSync(file), dir = s.isDirectory();
  if (windows) {
    // Kennungen statt Namen: %USERNAME% kennt nur die Eingabeaufforderung, und SYSTEM heißt nicht in jeder Sprache so. /grant:r ersetzt nur die Einträge
    // der genannten Kennungen; was jemand anderem ausdrücklich erlaubt ist, bliebe ohne /remove:g stehen, und icacls meldete trotzdem Erfolg
    const all = dir ? '(OI)(CI)F' : 'F', me = win.sid(), others = strangers(win.security(file), me, true).filter((s) => s !== '*');
    // Steht ein Konto darin, das es nicht mehr gibt, bricht icacls ganz ab (1332), auch bei /remove:g. Dann hilft nur, alles Eigene zu verwerfen: Es gilt wieder, was vom Ordner darüber kommt
    if (others.some((s) => s.startsWith('S-1-5-21-'))) return `icacls "${file}" /reset`;
    return `icacls "${file}" /inheritance:r /grant:r "*${me}:${all}" "*S-1-5-18:${all}"${others.length ? ' /remove:g' + others.map((s) => ` "*${s}"`).join('') : ''}`;
  }
  const me = process.getuid!(), name = `'${file.replace(/'/g, `'\\''`)}'`, steps = [
    s.uid !== me && `sudo chown ${me} ${name}`, macos && aclStrangers(file).length && `chmod -N ${name}`, `chmod ${dir ? 700 : 600} ${name}`,
  ];
  return steps.filter(Boolean).join(' && ');
}

/** Dateien im Ordner, an die andere kommen, obwohl er selbst zu ist. Das gibt es nur unter Windows: Dort führt der ganze Pfad auch durch einen verschlossenen Ordner, und was jemandem an einer Datei eigens erlaubt ist, gilt */
export const openFiles = (dir: string): string[] => (windows ? fs.readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(dir, f.name)).filter((f) => { try { return !isPrivate(f); } catch { return false; /* eben ersetzt */ } }) : []);

/** Legt den Ordner an oder macht ihn eng. false = er gehört jemand anderem */
export function privateDir(dir: string): boolean {
  const fresh = !fs.existsSync(dir);
  if (fresh) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (windows) {
    if (fresh || !isPrivate(dir)) win.lockDown(dir); // vererbt sich auf alles darin
    for (const f of openFiles(dir)) try { win.lockDown(f); } catch { /* gehört jemand anderem; doctor nennt sie */ }
    return isPrivate(dir);
  }
  const s = fs.lstatSync(dir), target = s.isSymbolicLink() ? fs.statSync(dir) : s;
  if (!target.isDirectory() || target.uid !== process.getuid!()) return false;
  if (target.mode & 0o077) fs.chmodSync(dir, 0o700);
  if (macos && aclStrangers(dir).length) dropAcl(dir);
  return true;
}

/** Schreibt eine Datei, die nur dieses Konto lesen kann. Der Inhalt kommt erst hinein, wenn die Rechte stehen, und der Name erst, wenn der Inhalt ganz ist. */
export function writePrivate(file: string, data: string | Buffer): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}`), fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    if (windows) win.lockDown(tmp); else fs.fchmodSync(fd, 0o600);
    if (macos && aclStrangers(tmp).length) dropAcl(tmp);
    fs.writeSync(fd, data as string); fs.fsyncSync(fd);
  } catch (e) { fs.closeSync(fd); fs.rmSync(tmp, { force: true }); throw Object.assign(e as Error, { path: file }); } // beim Schreiben nennt das System keine Datei
  fs.closeSync(fd);
  try { fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
/** Reste von writePrivate, wenn der Prozess mittendrin endete. Darin steht ein Schlüssel oder ein Token; aufräumen darf nur, wer die Sperre hält. */
export function clearRests(dir: string, files: string[]): void {
  const names = new Set(files.map((f) => path.basename(f)));
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const m = f.isFile() && /^\.(.+)\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.exec(f.name); if (m && names.has(m[1])) fs.rmSync(path.join(dir, f.name), { force: true }); }
}

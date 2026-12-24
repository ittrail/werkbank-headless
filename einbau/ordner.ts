/**
 * Der Programmordner. WERKBANK_ZIEL kann auf jeden Ordner zeigen, auch auf einen, in dem schon etwas anderes liegt. Kopiert und gelöscht wird
 * darum nur, was in der Liste des Pakets steht; scripts/paket.mjs schreibt sie. uninstall.ps1 liest sie genauso.
 */
import fs from 'node:fs';
import path from 'node:path';

export const LIST = 'INHALT';
/** Legen Finder und Explorer von selbst in jeden Ordner, den jemand ansieht */
const LITTER = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;

/** Die Dateien des Pakets, mit „/“. undefined = keine Liste von uns; leer = abgebrochen, bevor etwas dazukam */
export function listOf(dir: string): string[] | undefined {
  let text: string;
  try { text = fs.readFileSync(path.join(dir, LIST), 'utf8'); } catch { return undefined; }
  const [head, ...files] = text.split('\n').filter(Boolean);
  if (head === undefined) return [];
  return /^werkbank-dienst \S+$/.test(head) && !files.some((f) => path.isAbsolute(f) || f.split(/[\\/]/).includes('..')) ? files : undefined;
}
/** Selbst durchgegangen, tiefste Ordner zuerst: readdir mit `recursive` folgt Verknüpfungen, und was dahinter liegt, gehört nicht zum Ordner */
function walk(dir: string, at = ''): { files: string[]; dirs: string[] } {
  const files: string[] = [], dirs: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, at), { withFileTypes: true })) {
    const p = at ? `${at}/${e.name}` : e.name;
    if (!e.isDirectory()) { files.push(p); continue; }
    const below = walk(dir, p);
    files.push(...below.files); dirs.push(...below.dirs, p);
  }
  return { files, dirs };
}

/** frei = gibt es nicht oder ist leer. strange nennt etwas darin, das nicht aus dem Paket stammt */
export type Lage = { is: 'frei' } | { is: 'unser'; strange?: string } | { is: 'fremd'; strange: string };
export function look(dir: string): Lage {
  let there: fs.Stats;
  try { there = fs.lstatSync(dir); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { is: 'frei' }; throw e; }
  if (!there.isDirectory()) return { is: 'fremd', strange: path.basename(dir) };
  const first = fs.readdirSync(dir)[0], list = first && listOf(dir);
  if (!first) return { is: 'frei' };
  // Ohne Liste nicht weiter hineinsehen: Es kann der ganze Heimordner sein
  if (!list) return { is: 'fremd', strange: first };
  const ours = new Set([LIST, ...list]);
  return { is: 'unser', strange: walk(dir).files.find((f) => !ours.has(f) && !LITTER.test(f)) };
}

/** Die Liste zuerst: Bricht es mittendrin ab, erkennt der nächste Anlauf daran, dass der halbe Ordner von uns ist. */
export function copy(from: string, to: string): void {
  const put = (f: string): void => {
    const a = path.join(from, f), b = path.join(to, f), dir = path.dirname(b);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(a, b);
    // Mit strenger umask ausgepackt und als root installiert, käme sonst kein anderes Konto an das Programm
    if (process.platform !== 'win32') fs.chmodSync(b, fs.statSync(a).mode & 0o100 ? 0o755 : 0o644);
  };
  fs.mkdirSync(to, { recursive: true });
  put(LIST);
  for (const f of listOf(from) ?? []) put(f);
  if (process.platform !== 'win32') for (const d of ['', ...walk(to).dirs]) fs.chmodSync(path.join(to, d), 0o755);
}

const rmdir = (dir: string): void => { try { fs.rmdirSync(dir); } catch (e) { if (!/^(ENOTEMPTY|EEXIST|ENOENT)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e; } };
/** Löscht, was aus dem Paket stammt, und leere Ordner. Die Liste zuletzt, damit sich ein Abbruch fortsetzen lässt. Ohne Liste geschieht nichts. */
export function discard(dir: string): void {
  const { is } = look(dir);
  if (is === 'frei') return rmdir(dir);
  // Auch eine Verknüpfung auf einen Ordner von uns: Was dahinter liegt, hat jemand anders dorthin gelegt
  if (is === 'fremd') return;
  const ours = new Set(listOf(dir)), { files, dirs } = walk(dir);
  for (const f of files) if (ours.has(f) || LITTER.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  for (const d of dirs) rmdir(path.join(dir, d));
  fs.rmSync(path.join(dir, LIST), { force: true });
  rmdir(dir);
}

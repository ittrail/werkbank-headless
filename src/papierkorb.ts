/** Räumt weg, ohne zu löschen: Papierkorb des Systems, sonst der Ordner „Papierkorb“ im Datenordner. */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recycle } from './windows';

/** Verschiebt, auch auf ein anderes Laufwerk. Das Original geht erst, wenn die Kopie ganz ist. */
async function move(from: string, to: string): Promise<void> {
  try { await fs.promises.rename(from, to); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    await fs.promises.cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
    await fs.promises.rm(from, { recursive: true });
  }
}
const free = (dir: string, name: string, taken: (n: string) => boolean): string => {
  const ext = path.extname(name), base = path.basename(name, ext);
  for (let n = 1; ; n++) { const x = n > 1 ? `${base} ${n}${ext}` : name; if (!fs.existsSync(path.join(dir, x)) && !taken(x)) return x; }
};

/** Der Papierkorb nach der freedesktop-Vorgabe: erst der Vermerk mit O_EXCL, dann die Datei. Ohne ihn wüsste niemand, wohin sie zurückgehört. */
export async function xdgTrash(file: string, base: string): Promise<void> {
  const files = path.join(base, 'files'), info = path.join(base, 'info');
  for (const d of [files, info]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const d = new Date(), p2 = (n: number): string => String(n).padStart(2, '0'), when = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  const note = `[Trash Info]\nPath=${file.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${when}\n`, tried = new Set<string>();
  for (;;) {
    const name = free(files, path.basename(file), (n) => tried.has(n)), mark = path.join(info, name + '.trashinfo');
    try { fs.writeFileSync(mark, note, { flag: 'wx', mode: 0o600 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; tried.add(name); continue; }
    try { return await move(file, path.join(files, name)); } catch (e) { fs.rmSync(mark, { force: true }); throw e; }
  }
}

/** /usr/bin/trash gibt es seit macOS 14; es trägt ein, woher etwas kam, damit „Zurücklegen“ geht. Sonst wandert es nur in den Ordner. */
const macTrash = async (file: string): Promise<void> => {
  if (await new Promise<boolean>((r) => { execFile('/usr/bin/trash', [file], { timeout: 20_000 }, (e) => r(!e)); })) return;
  const dir = path.join(os.homedir(), '.Trash');
  await move(file, path.join(dir, free(dir, path.basename(file), () => false)));
};

export async function trash(file: string, dataDir: string): Promise<void> {
  if (!fs.existsSync(file)) return;
  try {
    if (process.platform === 'win32') { if (recycle(file)) return; throw new Error('kein Papierkorb'); }
    if (process.platform === 'darwin') return await macTrash(file);
    const data = process.env.XDG_DATA_HOME;
    return await xdgTrash(file, path.join(data && path.isAbsolute(data) ? data : path.join(os.homedir(), '.local', 'share'), 'Trash'));
  } catch {
    if (!fs.existsSync(file)) return;
    const dir = path.join(dataDir, 'Papierkorb');
    fs.mkdirSync(dir, { recursive: true });
    await move(file, path.join(dir, free(dir, path.basename(file), () => false)));
  }
}

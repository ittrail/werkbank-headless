/** Was ein Fehler des Systems für einen Menschen heißt: welche Datei er betrifft und was dort zu tun ist. */
import fs from 'node:fs';
import path from 'node:path';
import { sag, type Text } from './texte';

/** Vergeht von selbst, sobald wieder Platz oder die Datei frei ist: Dann lohnt ein neuer Versuch */
const PASSING = new Set(['ENOSPC', 'EDQUOT', 'EMFILE', 'ENFILE', 'EBUSY', 'EAGAIN', 'EIO']);
export interface Stoerung { file: string; what: Text; passing: boolean }

const kindOf = (f: string): 'folder' | 'file' | undefined => { try { return fs.statSync(f).isDirectory() ? 'folder' : 'file'; } catch { return undefined; } };
/** Heißt es „kein Ordner“, meint das System einen Teil des Weges, nennt aber sein Ende */
function culprit(file: string): string { for (let f = file; f !== path.dirname(f); f = path.dirname(f)) if (kindOf(f) === 'file') return f; return file; }

/** undefined = kein Fehler des Systems, sondern einer im Programm. dir gilt, wenn das System keine Datei nennt. */
export function trouble(e: unknown, dir = ''): Stoerung | undefined {
  const x = e as NodeJS.ErrnoException & { dest?: string; address?: string; info?: { path?: string } }, code = String(x?.code ?? '').replace('ERR_FS_', '');
  if (!/^E[A-Z0-9]+$/.test(code)) return undefined;
  const named = (x.syscall === 'rename' && x.dest) || x.path || x.address || x.info?.path || dir;
  // Geschrieben wird erst unter einem Zwischennamen; den kennt niemand
  const file = path.join(path.dirname(named), path.basename(named).replace(/^\.(.+)\.[0-9a-f-]{36}$/, '$1')), of = (what: Text, f = file): Stoerung => ({ file: f, what, passing: PASSING.has(code) });
  if (code === 'ENOSPC' || code === 'EDQUOT') return of(sag('trouble.full'));
  if (code === 'EROFS') return of(sag('trouble.readOnly'));
  if (code === 'ENOTDIR' || code === 'EEXIST') return of(sag('trouble.file'), culprit(file));
  // copyfile meldet auf macOS „nicht unterstützt“, wo ein Ordner liegt
  if (code === 'EISDIR' || (kindOf(file) === 'folder' && file !== dir && /^(ENOTSUP|EINVAL|EPERM|ENOTEMPTY)$/.test(code))) return of(sag('trouble.folder'));
  if (code === 'EACCES' || code === 'EPERM') return of(sag('trouble.denied'));
  return of(sag('trouble.code', { code }));
}

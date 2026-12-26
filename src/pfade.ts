/** Wo der Dienst seine Sachen hat. Dienst und Befehlszeile müssen hier zum selben Ergebnis kommen, auch in verschiedenen Umgebungen. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';

/** Eigener Ordner neben dem der Desktop-App: Zwei Programme in einem Ordner würden sich gegenseitig die Verbindungen überschreiben. */
export function dataDir(env = process.env): string {
  if (env.WERKBANK_DATA) return path.resolve(env.WERKBANK_DATA);
  if (windows) return path.join(os.homedir(), 'Werkbank-Dienst');
  // Ein relativer Pfad in XDG_DATA_HOME gilt laut Vorgabe nicht
  return path.join(env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(os.homedir(), '.local', 'share'), 'werkbank');
}
export const desktopDir = (): string => path.join(os.homedir(), 'Werkbank');
/** Derselbe Ordner, auch über eine Verknüpfung oder anders geschrieben. Gibt es ihn noch nicht, zählt der Name. */
export function sameDir(a: string, b: string): boolean {
  const at = (d: string): string => { try { const s = fs.statSync(d, { bigint: true }); return `${s.dev} ${s.ino}`; } catch { const p = path.join(real(path.dirname(path.resolve(d))), path.basename(d)); return process.platform === 'linux' ? p : p.toLowerCase(); } };
  // Windows nennt als Laufwerk manchmal 0, je nachdem, ob der Weg über eine Verknüpfung führt (Node 22.14, Windows 11 26200)
  return at(a) === at(b) || (windows && real(a).toLowerCase() === real(b).toLowerCase());
}

export const filesIn = (dir: string) => ({
  token: path.join(dir, 'dienst.token'), lock: path.join(dir, 'dienst.sperre'), key: path.join(dir, 'schluessel'), log: path.join(dir, 'protokoll.log'),
  db: path.join(dir, 'werkbank.json'), remote: path.join(dir, 'remote.json'),
});

const real = (dir: string): string => { try { return fs.realpathSync.native(dir); } catch { return path.resolve(dir); } };
export const sumOf = (dir: string): string => createHash('sha256').update(windows ? real(dir).toLowerCase() : real(dir)).digest('hex').slice(0, 24);

/** sun_path fasst auf macOS 104 Byte, auf Linux 108, samt Null am Ende */
const MAX_SOCKET = 103;
/**
 * Adresse der Steuerleitung. `own` ist ein Ordner, den es erst mit 0700 anzulegen gilt.
 * Die Befehlszeile rechnet das nicht nach, sie liest es aus der Datei mit dem Token: Ein Systemdienst hat ein anderes XDG_RUNTIME_DIR und TMPDIR als die Shell.
 */
export function addressFor(dir: string, env = process.env): { address: string; own?: string } {
  if (windows) return { address: `\\\\.\\pipe\\werkbank-${sumOf(dir)}` };
  const near = path.join(dir, 'dienst.sock');
  if (Buffer.byteLength(near) <= MAX_SOCKET) return { address: near };
  const base = env.XDG_RUNTIME_DIR && path.isAbsolute(env.XDG_RUNTIME_DIR) && fs.existsSync(env.XDG_RUNTIME_DIR) ? env.XDG_RUNTIME_DIR : os.tmpdir();
  const pick = (b: string): string => path.join(b, `werkbank-${process.getuid!()}-${sumOf(dir)}`), own = [pick(base), pick('/tmp')].find((d) => Buffer.byteLength(d) + 12 <= MAX_SOCKET)!;
  return { address: path.join(own, 'dienst.sock'), own };
}

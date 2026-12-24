/**
 * Verschlüsselt den Schlüssel dieses Rechners, Zugangscodes und Sitebin-Passwörter (docs/DIENST.md, Abschnitt Tresor).
 * Windows: DPAPI mit dem Konto des Benutzers. Sonst AES-256-GCM mit einem zufälligen Schlüssel in einer eigenen Datei: Einen Schlüsselbund, den erst ein
 * Mensch entsperrt, kann ein Dienst ohne Anmeldung nicht öffnen. Das schützt gegen andere Konten und eine kopierte remote.json, nicht gegen root und nicht
 * gegen jemanden mit dem ganzen Datenordner.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { fixCommand, isPrivate, writePrivate } from './rechte';
import { sag, type Text } from './texte';
import { dpapi } from './windows';

export interface Tresor {
  /** '' = geht nicht, dann gibt es keine Verbindungen */
  encrypt(text: string): string;
  decrypt(blob: string): string;
  /** Warum es nicht geht und wie man es behebt */
  problem(): { what: Text; hint?: Text } | undefined;
}

export const openVault = (keyFile: string, windows = process.platform === 'win32'): Tresor => (windows ? windowsVault() : fileVault(keyFile));

function windowsVault(): Tresor {
  const quiet = <T>(f: () => T | undefined): T | undefined => { try { return f(); } catch { return undefined; } };
  return {
    encrypt: (text) => { const b = quiet(() => dpapi.encrypt(Buffer.from(text))); return b ? 'w1:' + b.toString('base64') : ''; },
    decrypt: (blob) => (blob.startsWith('w1:') && quiet(() => dpapi.decrypt(Buffer.from(blob.slice(3), 'base64')))?.toString()) || '',
    problem: () => (quiet(() => dpapi.encrypt(Buffer.from('x'))) ? undefined : { what: sag('vault.dpapi'), hint: sag('vault.dpapiFix') }),
  };
}

const NAME = 'werkbank-tresor-1', KEY = 32, IV = 12, TAG = 16;
function fileVault(file: string): Tresor {
  /** Bei jedem Zugriff neu geprüft: Rechte können sich ändern, während der Dienst läuft */
  const problem = (): { what: Text; hint?: Text } | undefined => {
    try {
      if (!isPrivate(file)) return { what: sag('vault.open', { file }), hint: sag('vault.openFix', { command: fixCommand(file) }) };
      return fs.statSync(file).size === KEY ? undefined : { what: sag('vault.broken', { file }), hint: sag('vault.brokenFix', { file }) };
    } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : { what: sag('vault.unreadable', { file }) }; }
  };
  const key = (make: boolean): Buffer | undefined => {
    if (problem()) return undefined;
    if (!fs.existsSync(file)) { if (!make) return undefined; writePrivate(file, randomBytes(KEY)); }
    return fs.readFileSync(file);
  };
  return {
    problem,
    encrypt: (text) => {
      try {
        const k = key(true);
        if (!k) return '';
        const iv = randomBytes(IV), c = createCipheriv('aes-256-gcm', k, iv, { authTagLength: TAG }).setAAD(Buffer.from(NAME)), data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
        return 'k1:' + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
      } catch { return ''; }
    },
    decrypt: (blob) => {
      try {
        const k = blob.startsWith('k1:') ? key(false) : undefined, b = Buffer.from(blob.slice(3), 'base64');
        if (!k || b.length < IV + TAG) return '';
        const d = createDecipheriv('aes-256-gcm', k, b.subarray(0, IV), { authTagLength: TAG }).setAAD(Buffer.from(NAME)).setAuthTag(b.subarray(IV, IV + TAG));
        return Buffer.concat([d.update(b.subarray(IV + TAG)), d.final()]).toString('utf8');
      } catch { return ''; }
    },
  };
}

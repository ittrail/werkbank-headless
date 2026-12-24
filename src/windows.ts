/** Die Systemaufrufe, die der Dienst unter Windows braucht: DPAPI, Zugriffsrechte, Sperre und Papierkorb. Node bietet nichts davon an. */
import fs from 'node:fs';
import type koffiType from 'koffi';

function load() {
  const koffi = require('koffi') as typeof koffiType;
  const crypt = koffi.load('crypt32.dll'), k32 = koffi.load('kernel32.dll'), adv = koffi.load('advapi32.dll'), ole = koffi.load('ole32.dll'), shell = koffi.load('shell32.dll');
  koffi.struct('DATA_BLOB', { cb: 'uint32', pb: 'uint8 *' });
  return {
    koffi,
    protect: crypt.func('bool CryptProtectData(DATA_BLOB *data, str16 what, void *entropy, void *reserved, void *prompt, uint32 flags, _Out_ DATA_BLOB *out)'),
    unprotect: crypt.func('bool CryptUnprotectData(DATA_BLOB *data, void *what, void *entropy, void *reserved, void *prompt, uint32 flags, _Out_ DATA_BLOB *out)'),
    free: k32.func('void *LocalFree(void *p)'),
    closeHandle: k32.func('bool CloseHandle(intptr h)'), currentProcess: k32.func('intptr GetCurrentProcess()'), driveType: k32.func('uint32 GetDriveTypeW(str16 root)'),
    createFile: k32.func('intptr CreateFileW(str16 file, uint32 access, uint32 share, void *sa, uint32 how, uint32 flags, intptr template)'),
    openToken: adv.func('bool OpenProcessToken(intptr process, uint32 access, _Out_ intptr *token)'),
    tokenInfo: adv.func('bool GetTokenInformation(intptr token, int what, _Out_ uint8 *buf, uint32 len, _Out_ uint32 *need)'),
    sidText: adv.func('bool ConvertSidToStringSidW(void *sid, _Out_ void **out)'),
    textToSd: adv.func('bool ConvertStringSecurityDescriptorToSecurityDescriptorW(str16 text, uint32 rev, _Out_ void **sd, void *size)'),
    sdToText: adv.func('bool ConvertSecurityDescriptorToStringSecurityDescriptorW(void *sd, uint32 rev, uint32 what, _Out_ void **text, void *len)'),
    daclOf: adv.func('bool GetSecurityDescriptorDacl(void *sd, _Out_ int32 *present, _Out_ void **dacl, _Out_ int32 *defaulted)'),
    setSecurity: adv.func('uint32 SetNamedSecurityInfoW(str16 file, int type, uint32 what, void *owner, void *group, void *dacl, void *sacl)'),
    getSecurity: adv.func('bool GetFileSecurityW(str16 file, uint32 what, _Out_ uint8 *sd, uint32 len, _Out_ uint32 *need)'),
    coInit: ole.func('int32 CoInitializeEx(void *reserved, uint32 how)'),
    coCreate: ole.func('int32 CoCreateInstance(uint8 *cls, void *outer, uint32 ctx, uint8 *iid, _Out_ void **out)'),
    shellItem: shell.func('int32 SHCreateItemFromParsingName(str16 path, void *bind, uint8 *iid, _Out_ void **out)'),
    vRelease: koffi.proto('uint32 WbRelease(void *self)'), vFlags: koffi.proto('int32 WbFlags(void *self, uint32 flags)'), vDelete: koffi.proto('int32 WbDelete(void *self, void *item, void *sink)'),
    vGo: koffi.proto('int32 WbGo(void *self)'), vAborted: koffi.proto('int32 WbAborted(void *self, _Out_ int32 *out)'),
  };
}
let lib: ReturnType<typeof load> | undefined;
const win = (): ReturnType<typeof load> => (lib ??= load());

/** Ein Zeiger auf Text, den Windows angelegt hat */
function takeText(p: unknown): string { const w = win(), s = w.koffi.decode(p, 'char16', -1) as string; w.free(p); return s; }

/* ---------------------------------------------------------------- DPAPI */

const NO_UI = 1;
function crypt(f: 'protect' | 'unprotect', b: Buffer): Buffer | undefined {
  const w = win(), out: { cb?: number; pb?: unknown } = {};
  if (!w[f]({ cb: b.length, pb: b }, null, null, null, null, NO_UI, out)) return undefined;
  const plain = Buffer.from(w.koffi.decode(out.pb, w.koffi.array('uint8', out.cb!, 'Typed')) as Uint8Array);
  w.free(out.pb);
  return plain;
}
/** An das Konto gebunden, mit dem der Dienst läuft. undefined = Windows lehnt ab */
export const dpapi = { encrypt: (b: Buffer): Buffer | undefined => crypt('protect', b), decrypt: (b: Buffer): Buffer | undefined => crypt('unprotect', b) };

/* ---------------------------------------------------------------- Zugriffsrechte */

const TOKEN_QUERY = 8, TOKEN_USER = 1, OWNER_AND_DACL = 5, DACL_PROTECTED = 0x80000004;
let mySid = '';
export function sid(): string {
  if (mySid) return mySid;
  const w = win(), token = [0], buf = Buffer.alloc(256), need = [0], text = [null];
  if (!w.openToken(w.currentProcess(), TOKEN_QUERY, token)) throw new Error('OpenProcessToken');
  try {
    if (!w.tokenInfo(token[0], TOKEN_USER, buf, buf.length, need) || !w.sidText(buf.readBigUInt64LE(0), text)) throw new Error('GetTokenInformation');
    return mySid = takeText(text[0]);
  } finally { w.closeHandle(token[0]); }
}
const FILE_OBJECT = 1;
/** Nur dieses Konto, das System und die Administratoren; was vom Ordner darüber käme, gilt nicht mehr. SetNamedSecurityInfo gibt es auch an alles weiter, was schon im Ordner liegt und erbt; SetFileSecurity täte das nicht. */
export function lockDown(file: string): void {
  const w = win(), sd = [null], dacl = [null];
  if (!w.textToSd(`D:P(A;OICI;FA;;;${sid()})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)`, 1, sd, null)) throw new Error('ConvertStringSecurityDescriptor');
  try { if (!w.daclOf(sd[0], [0], dacl, [0]) || !dacl[0] || w.setSecurity(file, FILE_OBJECT, DACL_PROTECTED, null, null, dacl[0], null)) throw new Error('SetNamedSecurityInfo'); } finally { w.free(sd[0]); }
}
/** Rechte als Text (SDDL), Besitzer und Zugriffsliste */
export function security(file: string): string {
  const w = win(), b = Buffer.alloc(65536), need = [0], text = [null];
  if (!w.getSecurity(file, OWNER_AND_DACL, b, b.length, need) || !w.sdToText(b, 1, OWNER_AND_DACL, text, null)) throw new Error('GetFileSecurity');
  return takeText(text[0]);
}

/* ---------------------------------------------------------------- Sperre */

const GENERIC_WRITE = 0x40000000, SHARE_READ = 1, OPEN_ALWAYS = 4, NORMAL = 0x80;
/** Hält die Datei offen, ohne dass ein zweiter Prozess schreiben darf. Windows gibt sie auch nach einem Absturz sofort frei. */
export function holdFile(file: string): (() => void) | undefined {
  const w = win(), h = w.createFile(file, GENERIC_WRITE, SHARE_READ, null, OPEN_ALWAYS, NORMAL, 0);
  if (Number(h) !== -1) return () => { w.closeHandle(h); };
  // Belegt oder aus einem anderen Grund nicht zu öffnen? Node fragt noch einmal und nennt den Grund
  try { fs.closeSync(fs.openSync(file, 'r+')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EBUSY') throw e; }
  return undefined;
}

/* ---------------------------------------------------------------- Papierkorb */

const guid = (g: string): Buffer => { const b = Buffer.from(g.replace(/-/g, ''), 'hex'); b.subarray(0, 4).reverse(); b.subarray(4, 6).reverse(); b.subarray(6, 8).reverse(); return b; };
const FILE_OPERATION = guid('3ad05575-8857-4850-9277-11b85bdb8e09'), I_FILE_OPERATION = guid('947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8'), I_SHELL_ITEM = guid('43826d1e-e718-42ee-bc55-a1e261c37bfe');
/** Ohne jede Rückfrage, nur in den Papierkorb, sonst Abbruch: NO_UI | WANTNUKEWARNING | RECYCLEONDELETE | EARLYFAILURE | ADDUNDORECORD */
const FLAGS = 0x614 | 0x4000 | 0x80000 | 0x100000 | 0x20000000;
const DRIVE_FIXED = 3;
/** false = dorthin geht es nicht, etwa auf einem Netzlaufwerk oder Stick: Diese Laufwerke haben keinen, Windows löschte dort endgültig */
export function recycle(file: string): boolean {
  const w = win(), k = w.koffi, op = [null], item = [null];
  if (!/^[a-z]:\\/i.test(file) || w.driveType(file.slice(0, 3)) !== DRIVE_FIXED) return false;
  w.coInit(null, 2);
  const call = (o: unknown, slot: number, proto: any, ...a: unknown[]): number => k.call(k.decode(k.decode(o as any, 'void *'), slot * 8, 'void *'), proto, o, ...a);
  if (w.coCreate(FILE_OPERATION, null, 23, I_FILE_OPERATION, op)) return false;
  try {
    if (w.shellItem(file, null, I_SHELL_ITEM, item)) return false;
    const aborted = [0];
    try { return !call(op[0], 5, w.vFlags, FLAGS) && !call(op[0], 18, w.vDelete, item[0], null) && !call(op[0], 21, w.vGo) && !call(op[0], 22, w.vAborted, aborted) && !aborted[0]; } finally { call(item[0], 2, w.vRelease); }
  } finally { call(op[0], 2, w.vRelease); }
}

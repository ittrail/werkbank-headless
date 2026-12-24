/** Zugriffslisten auf macOS. Sie stehen neben den Rechtebits, chmod rührt sie nicht an, und ein Ordner vererbt sie an alles, was darin entsteht. */
import type koffiType from 'koffi';

function load() {
  const koffi = require('koffi') as typeof koffiType, c = koffi.load(null);
  return {
    koffi, get: c.func('void *acl_get_file(const char *path, int type)'), set: c.func('int acl_set_file(const char *path, int type, void *acl)'),
    empty: c.func('void *acl_init(int count)'), text: c.func('void *acl_to_text(void *acl, void *len)'), free: c.func('int acl_free(void *p)'),
  };
}
let lib: ReturnType<typeof load> | undefined;
const mac = (): ReturnType<typeof load> => (lib ??= load());
const EXTENDED = 0x100;

/** Wem die Liste außer diesem Konto etwas erlaubt. Ein Verbot öffnet nichts: Das hat jeder Heimordner. */
export const allowed = (text: string, me: number): string[] => text.split('\n').map((l) => l.split(':')).filter((f) => f.length >= 6 && /^allow(,|$)/.test(f[4]) && !(f[0] === 'user' && f[3] === String(me))).map((f) => f[2] || f[1]);

export function aclStrangers(file: string): string[] {
  const m = mac(), acl = m.get(file, EXTENDED);
  if (!acl) return []; // so heißt es auch, wenn es keine gibt
  try {
    const p = m.text(acl, null);
    if (!p) return ['*'];
    try { return allowed(m.koffi.decode(p, 'char', -1) as string, process.getuid!()); } finally { m.free(p); }
  } finally { m.free(acl); }
}
export function dropAcl(file: string): void {
  const m = mac(), none = m.empty(1);
  try { if (m.set(file, EXTENDED, none)) throw new Error('acl_set_file'); } finally { m.free(none); }
}

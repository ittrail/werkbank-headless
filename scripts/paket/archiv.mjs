// Schreibt .tar.gz, .zip und .deb selbst. Mit eigenen hundert Zeilen kommt jedes Paket auf jedem System gleich heraus: Rechte, Besitzer und
// Reihenfolge hängen nicht davon ab, wo gebaut wird, und niemand braucht dpkg-deb auf dem Mac oder zip unter Windows.
import path from 'node:path';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';

/** Das tar des Systems, liegt jedem bei. Unter Windows mit vollem Pfad: Aus Git Bash heraus fände sich sonst GNU tar, das kein zip liest und C: für einen Rechnernamen hält. */
export const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';


const BLOCK = 512;
const octal = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';

/** ustar, alles gehört root; Ordner stehen vor ihrem Inhalt. @param {Entry[]} entries @param {number} mtime */
export function tar(entries, mtime) {
  const out = [];
  for (const e of entries) {
    const dir = !e.data && e.link === undefined, h = Buffer.alloc(BLOCK), full = e.path + (dir ? '/' : '');
    // Lange Namen teilt ustar an einem Schrägstrich in zwei Felder
    let name = full, prefix = '';
    if (Buffer.byteLength(name) > 100) {
      const cut = [...full.matchAll(/\//g)].map((m) => m.index).find((i) => i <= 155 && Buffer.byteLength(full.slice(i + 1)) <= 100 && i < full.length - 1);
      if (cut === undefined) throw new Error(`Name zu lang für tar: ${full}`);
      prefix = full.slice(0, cut); name = full.slice(cut + 1);
    }
    h.write(name, 0); h.write(octal(e.mode, 8), 100); h.write(octal(0, 8), 108); h.write(octal(0, 8), 116);
    h.write(octal(e.data?.length ?? 0, 12), 124); h.write(octal(mtime, 12), 136); h.write('        ', 148);
    h.write(dir ? '5' : e.link !== undefined ? '2' : '0', 156); h.write(e.link ?? '', 157);
    h.write('ustar\x0000', 257, 'latin1'); h.write('root', 265); h.write('root', 297); h.write(prefix, 345);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
    out.push(h);
    if (e.data?.length) out.push(e.data, Buffer.alloc((BLOCK - (e.data.length % BLOCK)) % BLOCK));
  }
  out.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(out);
}
export const targz = (entries, mtime) => gzipSync(tar(entries, mtime), { level: 9 });

/** @param {Entry[]} entries @param {number} mtime */
export function zip(entries, mtime) {
  const d = new Date(mtime * 1000), time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), date = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const parts = [], central = [];
  let at = 0;
  for (const e of entries) {
    const dir = !e.data, name = Buffer.from(e.path + (dir ? '/' : '')), raw = e.data ?? Buffer.alloc(0), packed = deflateRawSync(raw, { level: 9 }), small = packed.length < raw.length, body = small ? packed : raw;
    const h = Buffer.alloc(26); // ab „benötigte Fassung“, in beiden Verzeichnissen gleich; Bit 11: Namen in UTF-8
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(small ? 8 : 0, 4); h.writeUInt16LE(time, 6); h.writeUInt16LE(date, 8);
    h.writeUInt32LE(crc32(raw), 10); h.writeUInt32LE(body.length, 14); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, name, body);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(((e.mode | (dir ? 0o40000 : 0o100000)) << 16 >>> 0) + (dir ? 16 : 0), 6); tail.writeUInt32LE(at, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), h, tail, name);
    at += 4 + h.length + name.length + body.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

/** Ein Debian-Paket ist ein ar-Archiv aus drei Teilen. @param {Entry[]} control @param {Entry[]} files @param {number} mtime */
export function deb(control, files, mtime) {
  const out = [Buffer.from('!<arch>\n')];
  for (const [name, data] of [['debian-binary', Buffer.from('2.0\n')], ['control.tar.gz', targz(control, mtime)], ['data.tar.gz', targz(files, mtime)]]) {
    out.push(Buffer.from(name.padEnd(16) + String(mtime).padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '100644'.padEnd(8) + String(data.length).padEnd(10) + '`\n'), data);
    if (data.length % 2) out.push(Buffer.from('\n'));
  }
  return Buffer.concat(out);
}

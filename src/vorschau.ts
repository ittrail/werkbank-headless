/**
 * Vorschaubilder ohne Electron. sharp scheidet aus, sein libvips steht unter LGPL; die Decoder von Squoosh (@jsquash, Apache-2.0) sind WebAssembly:
 * eine Fassung für alle Systeme, und ein kaputtes Bild kann nicht aus dem Speicher des Dienstes lesen. Gerechnet wird in einem eigenen Thread, damit
 * ein großes Foto kein Terminal aufhält. Was sich nicht verkleinern lässt (GIF, AVIF, Video), bekommt keine Vorschau.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const MAX_FILE = 40 << 20, MAX_PIXELS = 50_000_000, PATIENCE = 20_000, IDLE = 60_000;
export type Kind = 'png' | 'jpeg' | 'webp';
/** Danach fragt der Kern, bevor er für eine Vorschau eine Datei kopiert. Was wirklich darin steht, sieht erst measure */
export const canThumb = (ext: string): boolean => /^(png|jpe?g|webp)$/.test(ext);
export interface Job { id: number; kind: Kind; data: Uint8Array; size: number }
export interface Done { id: number; jpeg?: Uint8Array }

/** Art und Maße aus den ersten Bytes, ohne zu entpacken: Ein paar Kilobyte können ein Bild mit Milliarden Punkten beschreiben */
export function measure(b: Buffer): { kind: Kind; width: number; height: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { kind: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const f = b.toString('latin1', 12, 16);
    if (f === 'VP8X') return { kind: 'webp', width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (f === 'VP8L') { const x = b.readUInt32LE(21); return { kind: 'webp', width: 1 + (x & 0x3fff), height: 1 + (x >> 14 & 0x3fff) }; }
    return f === 'VP8 ' ? { kind: 'webp', width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff } : undefined;
  }
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) for (let at = 2; at + 9 < b.length && b[at] === 0xff;) {
    const m = b[at + 1];
    if (m === 0xff) { at++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { kind: 'jpeg', width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return undefined;
}

export class Thumbs {
  private worker?: Worker;
  private open = new Map<number, (b?: Buffer) => void>();
  private next = 1;
  private idle?: NodeJS.Timeout;
  constructor(private script = path.join(__dirname, 'vorschau-thread.js')) {}

  async make(source: string | Buffer, size: number): Promise<Buffer | undefined> {
    const data = typeof source === 'string' ? await this.read(source) : source, m = data && data.length <= MAX_FILE ? measure(data) : undefined;
    if (!data || !m || !m.width || !m.height || m.width * m.height > MAX_PIXELS) return undefined;
    return new Promise((ok) => {
      const id = this.next++, w = this.thread(), late = setTimeout(() => this.end(), PATIENCE);
      this.open.set(id, (b) => { clearTimeout(late); this.open.delete(id); if (!this.open.size) this.rest(); ok(b); });
      w.postMessage({ id, kind: m.kind, data: new Uint8Array(data), size } satisfies Job);
    });
  }
  private async read(file: string): Promise<Buffer | undefined> {
    try { return (await fs.promises.stat(file)).size <= MAX_FILE ? await fs.promises.readFile(file) : undefined; } catch { return undefined; }
  }
  private thread(): Worker {
    clearTimeout(this.idle);
    if (this.worker) return this.worker;
    const w = this.worker = new Worker(this.script, { resourceLimits: { maxOldGenerationSizeMb: 512 } });
    w.unref();
    w.on('message', (d: Done) => this.open.get(d.id)?.(d.jpeg && Buffer.from(d.jpeg)));
    w.on('error', () => {}).on('exit', () => { if (this.worker === w) this.end(); });
    return w;
  }
  /** WebAssembly gibt Speicher nie zurück; nach einer Minute ohne Arbeit geht der Thread und mit ihm der Speicher */
  private rest(): void { clearTimeout(this.idle); this.idle = setTimeout(() => this.end(), IDLE); this.idle.unref(); }
  end(): void {
    const w = this.worker;
    clearTimeout(this.idle); this.worker = undefined;
    for (const f of [...this.open.values()]) f(undefined);
    void w?.terminate();
  }
}

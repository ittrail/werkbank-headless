/** Die andere Seite im Praxistest: der echte Kern mit eigenem Datenordner, wie ihn die Desktop-App hätte, nur ohne Fenster. Gebündelt nach dist-test/gegenstelle.cjs. */
import path from 'node:path';
import jsQR from 'jsqr';
import { createKern, type Kern } from 'werkbank/src/kern/kern';
import { nodeHost } from 'werkbank/src/kern/node-host';

declare const __VERSION__: string;
export { PUBLIC_CODE } from 'werkbank/src/remote/types';
export interface Gegenstelle { kern: Kern; out: Map<string, string>; toasts: string[] }
export function gegenstelle(dir: string): Gegenstelle {
  const g: Gegenstelle = { kern: undefined!, out: new Map(), toasts: [] };
  g.kern = createKern({
    dir, version: __VERSION__, indexer: path.join(__dirname, 'indexer.js'), terminalHost: () => nodeHost(path.join(__dirname, 'terminal-host.js')),
    encrypt: (x) => 'probe:' + Buffer.from(x).toString('base64'), decrypt: (x) => Buffer.from(x.slice(6), 'base64').toString(), trash: async () => {}, thumb: async () => undefined,
    languages: () => ['de-AT'], region: () => 'de-AT', attended: () => false, visible: () => false, resting: () => true,
    on: { termData: (id, d) => { g.out.set(id, (d === '\x1bc' ? '' : g.out.get(id) ?? '') + d); }, toast: (_k, m) => { g.toasts.push(typeof m === 'string' ? m : m.k); } },
  });
  g.kern.start();
  return g;
}

/** Zeichen des Schirms → Bildpunkte → Text im QR-Code. cells: je Zelle Zeichen und ob der Hintergrund dunkel ist */
export function readQr(rows: { ch: string; dark: boolean }[][], scale = 4): string | undefined {
  const w = rows[0].length * scale, h = rows.length * 2 * scale, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = rows[Math.floor(y / scale / 2)][Math.floor(x / scale)], upper = Math.floor(y / scale) % 2 === 0;
    const v = c.ch === '█' || (c.ch === '▀' && upper) || (c.ch === '▄' && !upper) || ((c.ch === ' ' || !c.ch) && c.dark) ? 0 : 255;
    px.set([v, v, v, 255], (y * w + x) * 4);
  }
  return jsQR(px, w, h)?.data;
}

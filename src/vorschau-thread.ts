/** Rechnet Vorschaubilder in einem eigenen Thread, siehe vorschau.ts. Die WebAssembly-Module steckt der Bau mit in diese Datei. */
import { parentPort } from 'node:worker_threads';
import decodeJpeg, { init as initJpeg } from '@jsquash/jpeg/decode.js';
import encodeJpeg, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import decodePng, { init as initPng } from '@jsquash/png/decode.js';
import decodeWebp, { init as initWebp } from '@jsquash/webp/decode.js';
import resize, { initResize } from '@jsquash/resize';
import jpegDec from '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm';
import jpegEnc from '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';
import pngDec from '@jsquash/png/codec/pkg/squoosh_png_bg.wasm';
import webpDec from '@jsquash/webp/codec/dec/webp_dec.wasm';
import resizer from '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm';
import type { Done, Job } from './vorschau';

/** Die Decoder sind für Browser geschrieben und liefern ImageData; hier genügen die drei Felder */
class Picture { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} }
(globalThis as any).ImageData ??= Picture;

const module = (b: Uint8Array): Promise<WebAssembly.Module> => WebAssembly.compile(b as BufferSource), ready = new Map<string, Promise<unknown>>();
const once = (k: string, f: () => Promise<unknown>): Promise<unknown> => { let p = ready.get(k); if (!p) ready.set(k, p = f()); return p; };
const DECODE = {
  jpeg: async (d: ArrayBuffer) => { await once('jpeg', async () => initJpeg(await module(jpegDec))); return decodeJpeg(d, { preserveOrientation: true }); },
  png: async (d: ArrayBuffer) => { await once('png', async () => initPng(await module(pngDec))); return decodePng(d); },
  webp: async (d: ArrayBuffer) => { await once('webp', async () => initWebp(await module(webpDec))); return decodeWebp(d); },
};

/** JPEG kennt keine Durchsicht: Was durchsichtig ist, liegt danach auf Weiß statt auf Schwarz */
function onWhite(d: Uint8ClampedArray): void {
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a === 255) continue; for (let c = 0; c < 3; c++) d[i + c] = Math.round((d[i + c] * a + 255 * (255 - a)) / 255); d[i + 3] = 255; }
}
async function make({ kind, data, size }: Job): Promise<Uint8Array> {
  let img = await DECODE[kind](data.buffer as ArrayBuffer);
  const k = Math.min(1, size / Math.max(img.width, img.height));
  if (k < 1) { await once('resize', async () => initResize(await module(resizer))); img = await resize(img, { width: Math.max(1, Math.round(img.width * k)), height: Math.max(1, Math.round(img.height * k)), method: 'triangle', linearRGB: false }); }
  await once('encoder', async () => initEncoder(await module(jpegEnc)));
  if (kind !== 'jpeg') onWhite(img.data as unknown as Uint8ClampedArray);
  return new Uint8Array(await encodeJpeg(img, { quality: 82 }));
}
let turn = Promise.resolve();
parentPort!.on('message', (j: Job) => {
  turn = turn.then(async () => {
    let jpeg: Uint8Array | undefined;
    try { jpeg = await make(j); } catch { /* kein Bild, das sich lesen lässt */ }
    parentPort!.postMessage({ id: j.id, jpeg } satisfies Done);
  });
});

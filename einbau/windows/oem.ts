/** Text der alten Windows-Programme: schtasks schreibt in der Zeichentabelle der Eingabeaufforderung (auf einem deutschen PC CP850), nicht in UTF-8. */
import type koffiType from 'koffi';

const CP_OEMCP = 1;
let convert: ((cp: number, flags: number, text: Buffer, length: number, out: Buffer, max: number) => number) | undefined;
export function fromOem(b: Buffer): string {
  convert ??= (require('koffi') as typeof koffiType).load('kernel32.dll').func('int MultiByteToWideChar(uint32 cp, uint32 flags, uint8 *text, int length, _Out_ uint8 *out, int max)');
  const out = Buffer.alloc(b.length * 2);
  return out.toString('utf16le', 0, b.length ? convert(CP_OEMCP, 0, b, b.length, out, b.length) * 2 : 0);
}

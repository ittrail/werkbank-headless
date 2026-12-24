/**
 * QR-Code im Terminal: zwei Module je Zeichen (▀▄█), Schwarz auf Weiß als feste Farben, egal wie das Terminal eingestellt ist. Hell auf dunkel lesen viele
 * Handys nicht. Vier Module Rand gehören dazu; ist es knapp, genügt den Lesern auch einer, und das ist besser als gar kein Code.
 */
import { encode } from 'uqr';
import { io } from './term';

const ON = '\x1b[38;5;16;48;5;231m', OFF = '\x1b[0m', DARK = '\x1b[48;5;16m', LIGHT = '\x1b[48;5;231m';
const MARGIN = 4, LEAST = 1;

export interface Qr { lines: string[]; width: number }
/** undefined = passt nicht. Dann steht nur der Link da: Ein zerrissener Code wäre schlimmer als keiner. */
export function qr(text: string, maxCols: number, maxRows: number, unicode = io.unicode): Qr | undefined {
  // Der Link hat Groß- und Kleinbuchstaben, also zählt der Byte-Modus; boostEcc nimmt die beste Fehlerkorrektur, die ohne einen größeren Code geht
  const { size, data } = encode(text, { ecc: 'L', boostEcc: true, border: 0 }), wide = unicode ? 1 : 2;
  const at = (x: number, y: number): boolean => !!data[y]?.[x];
  for (let m = MARGIN; m >= LEAST; m--) {
    const n = size + 2 * m, high = unicode ? Math.ceil(n / 2) : n;
    if (n * wide > maxCols || high > maxRows) continue;
    const lines: string[] = [];
    for (let y = -m; y < size + m; y += unicode ? 2 : 1) {
      let s = unicode ? ON : '';
      for (let x = -m; x < size + m; x++) s += unicode ? ' ▀▄█'[Number(at(x, y)) + 2 * Number(at(x, y + 1))] : (at(x, y) ? DARK : LIGHT) + '  ';
      lines.push(s + OFF);
    }
    return { lines, width: n * wide };
  }
  return undefined;
}
/** So groß muss das Fenster mindestens sein, damit er hineinpasst */
export function qrNeeds(text: string, unicode = io.unicode): { cols: number; rows: number } { const n = encode(text, { ecc: 'L', border: 0 }).size + 2 * LEAST; return unicode ? { cols: n, rows: Math.ceil(n / 2) } : { cols: 2 * n, rows: n }; }

/** Was die Befehle schreiben: Sätze, Tabellen, Daten und Fehler. */
import { locale } from 'werkbank/src/shared/i18n';
import type { Fehler } from '../fehler';
import { t, tx, type Meldung } from '../texte';
import { bold, cols, cut, g, io, measure, pad, red, safe, width, wrap } from './term';

const put = (lines: string[]): void => { io.ui.write(lines.map((l) => l + '\n').join('')); };
/** Ein Absatz für den Menschen, auf lesbare Breite umbrochen */
export const say = (text = '', indent = ''): void => put(text ? wrap(text, measure(), indent) : ['']);
export const head = (text: string): void => put(wrap(text, measure()).map((l) => bold(l)));
/** Zeilen, die schon fertig sind */
export const lines = put;
/** Daten für Programme: das einzige, was bei --json auf stdout kommt */
export const data = (v: unknown, line = false): void => { process.stdout.write(JSON.stringify(v, null, line ? undefined : 2) + '\n'); };

export function fail(e: Fehler): void {
  if (io.json) return data({ error: { key: typeof e.what === 'string' ? '' : e.what.k, text: plain(e.what), ...(e.hint ? { hint: plain(e.hint) } : {}) } }, true);
  const colored = io.color && !!process.stderr.isTTY;
  process.stderr.write([...wrap(tx(e.what), measure(), `${colored ? red(g('no')) : g('no')} `, '  '), ...(e.hint ? wrap(tx(e.hint), measure(), '  ') : [])].join('\n') + '\n');
}
/** Der Dienst lässt sich Zeit. Das geht nach stderr, damit es weder zwischen die Daten noch in `werkbank projects | grep …` gerät */
export const waiting = (): void => { process.stderr.write(wrap(t('err.slow'), measure()).join('\n') + '\n'); };
export const plain = (m: Meldung): string => tx(m).replace(/`/g, '');

/** Spalten mit so viel Platz, wie sie brauchen; wird es eng, gibt die mit shrink nach. Reiner Text, style färbt erst danach. */
export interface Column { text: string[]; shrink?: 'end' | 'middle'; style?(s: string, row: number): string }
export function table(columns: Column[], indent = '', max = cols() - 1): string[] {
  const used = columns.filter((c) => c.text.some(Boolean)), need = used.map((c) => Math.max(...c.text.map(width))), gap = 3;
  let over = indent.length + need.reduce((a, b) => a + b + gap, -gap) - max;
  for (const least of [12, 4]) used.forEach((c, i) => { if (over > 0 && c.shrink) { const give = Math.min(over, Math.max(0, need[i] - least)); need[i] -= give; over -= give; } });
  return (used[0]?.text ?? []).map((_x, r) => indent + used.map((c, i) => {
    const s = c.shrink ? cut(c.text[r], need[i], c.shrink === 'middle') : c.text[r], full = i === used.length - 1 ? s : pad(s, need[i]);
    return c.style ? c.style(s, r) + full.slice(s.length) : full;
  }).join(' '.repeat(gap))).map((l) => l.trimEnd());
}

/* ---------------------------------------------------------------- Zeit */

/** „14:10“, „Montag, 18:40“ oder „9. Dezember“, je nachdem, wie lange es her ist */
export function when(at: number, now = Date.now()): string {
  const d = new Date(at), time = { hour: '2-digit', minute: '2-digit' } as const;
  return d.toLocaleString(locale(), d.toDateString() === new Date(now).toDateString() ? time : now - at < 6 * 864e5 ? { weekday: 'long', ...time } : { day: 'numeric', month: 'long' });
}
export function ago(at: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - at) / 60_000));
  return min < 1 ? t('time.now') : min < 60 ? t('time.minutes', { n: min }) : min < 48 * 60 ? t('time.hours', { n: Math.floor(min / 60) }) : t('time.days', { n: Math.floor(min / 1440) });
}
export const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return url; } };
/** So, wie man einen Namen in der Shell tippt */
export const argOf = (name: string): string => (/^[\p{L}\p{N}._-]+$/u.test(name) ? name : `"${safe(name).replace(/["$`\\]/g, '\\$&')}"`);

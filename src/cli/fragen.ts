/** Fragen im Terminal: auswählen, anhaken, ja oder nein, Text und Verdecktes. Alles geht mit der Tastatur allein und auch in einem schmalen Fenster. */
import { Fehler } from '../fehler';
import { sag, t } from '../texte';
import { bold, cols, cut, dim, g, green, interactive, io, measure, onKey, openKeys, rows, safe, Area, width, wrap, type Key } from './term';

/** Der Mensch hat Esc oder Strg+C gedrückt */
export class Abgebrochen extends Fehler { constructor() { super(sag('ask.cancelled')); } }

const needTerminal = (hint = sag('ask.noTerminalFix')): void => { if (!interactive()) throw new Fehler(sag('ask.noTerminal'), hint, 2); };
const clip = (list: string[], max: number): string[] => (list.length > max ? [...list.slice(0, Math.max(0, max - 1)), g('more')] : list);
/** Tasten und was sie tun, in einer Zeile oder zweien */
export const keysLine = (...pairs: [key: string, does: string][]): string[] => {
  const out: string[] = []; let line = '';
  for (const [k, d] of pairs) { const part = `${bold(k)} ${dim(d)}`; if (line && width(line) + 3 + width(part) > cols() - 1) { out.push(line); line = part; } else line += (line ? '   ' : '') + part; }
  return [...out, line];
};

/** Zeigt lines(), bis onKey etwas anderes als undefined liefert. Danach steht dort nur noch done(). */
function prompt<T>(lines: () => string[], key: (k: Key, done: (v: T) => void) => void, after: (v: T) => string[]): Promise<T> {
  openKeys();
  return new Promise((ok, no) => {
    const area = new Area(lines), end = (): void => { off(); };
    const off = onKey((k) => {
      if (k.name === 'stop' || k.name === 'esc') { end(); area.close('clear'); return no(new Abgebrochen()); }
      let v: { is: T } | undefined;
      key(k, (x) => { v = { is: x }; });
      if (v) { end(); area.close(after(v.is)); ok(v.is); } else area.paint();
    });
    area.paint();
  });
}

export interface Choice<T> { value: T; title: string; hint?: string; /** Steht darunter, solange dieser Eintrag dran ist, und bleibt nach der Wahl stehen */ warn?: string }
export function select<T>(title: string, list: Choice<T>[], start = 0): Promise<T> {
  needTerminal();
  let at = start;
  return prompt<T>(() => {
    const body = (hints: boolean): string[] => list.flatMap((c, i) => [`${i === at ? green(g('at')) : ' '} ${i === at ? bold(c.title) : c.title}`, ...(hints && c.hint ? wrap(c.hint, measure(), '    ').map(dim) : [])]);
    const warn = list[at].warn ? ['', ...wrap(list[at].warn!, measure(), '  ')] : [], foot = ['', ...keysLine([g('updown'), t('ask.move')], ['Enter', t('ask.ok')], ['Esc', t('ask.cancel')])], top = wrap(title).map(bold);
    // Wird es niedrig, gehen zuerst die Erklärungen; der Warntext steht nach der Wahl in jedem Fall ganz da
    const room = rows() - 1 - top.length - foot.length, full = body(true), b = full.length + warn.length > room ? body(false) : full;
    return [...top, ...clip([...b, ...warn], room), ...foot];
  }, (k, done) => {
    if (k.name === 'up') at = (at + list.length - 1) % list.length; else if (k.name === 'down' || k.name === 'tab') at = (at + 1) % list.length;
    else if (k.name === 'home') at = 0; else if (k.name === 'end') at = list.length - 1;
    else if (k.name === 'enter' || k.name === 'space') done(list[at].value);
    else if (k.name === 'char' && /^[1-9]$/.test(k.text) && Number(k.text) <= list.length) at = Number(k.text) - 1;
  }, (v) => { const c = list.find((x) => x.value === v)!; return [...wrap(title).map(bold), ...wrap(c.title, measure(), '  '), ...(c.warn ? wrap(c.warn, measure(), '  ').map(dim) : []), '']; });
}

export interface Item { id: string; name: string; note?: string }
/** Anhaken aus einer langen Liste. Buchstaben suchen, die Leertaste hakt an: So braucht es keinen Wechsel zwischen Suchfeld und Liste. */
export function pick(title: string, list: Item[], chosen: readonly string[] = [], none = sag('pair.pickFirst')): Promise<string[]> {
  needTerminal();
  // Beim Öffnen schon Gewähltes steht oben; danach bleibt die Reihenfolge, damit beim Anhaken nichts springt
  const ids = new Set(chosen), all = [...list].sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)));
  let q = '', at = 0, top = 0, miss = false;
  const shown = (): Item[] => { const words = q.toLowerCase().split(/\s+/).filter(Boolean); return all.filter((x) => words.every((w) => x.name.toLowerCase().includes(w))); };
  return prompt<string[]>(() => {
    const hits = shown(), head = [...wrap(title).map(bold), `${dim(t('ask.search'))} ${q}${dim('▏')}`], n = [...ids].filter((id) => list.some((x) => x.id === id)).length;
    const foot = ['', miss && !n ? t(none.k as 'pair.pickFirst') : dim(t('ask.count', { n, all: list.length })), ...keysLine([t('ask.space'), t('ask.check')], ['Enter', t('ask.ok')], ['Strg+A', t('ask.checkAll')], ['Esc', t('ask.cancel')])].map((l) => l.replace('Strg+A', t('ask.ctrlA')));
    const room = Math.max(1, Math.min(14, rows() - 1 - head.length - foot.length));
    at = Math.max(0, Math.min(at, hits.length - 1)); top = Math.max(0, Math.min(top, hits.length - room, at));
    if (at >= top + room) top = at - room + 1;
    const w = Math.min(44, Math.max(8, ...hits.map((x) => width(safe(x.name))))), space = cols() - 1 - 6;
    const body = hits.slice(top, top + room).map((x, i) => {
      const here = top + i === at, name = cut(safe(x.name), Math.min(w, space)), box = ids.has(x.id) ? g('checked') : g('unchecked');
      const note = x.note && space - Math.min(w, space) > 8 ? dim(cut(x.note, space - w - 2)) : '';
      return `${here ? green(g('at')) : ' '} ${ids.has(x.id) ? green(box) : box} ${here ? bold(name) : name}${note ? ' '.repeat(Math.max(0, w - width(name)) + 2) + note : ''}`;
    });
    const rest = hits.length - room;
    return [...head, ...(body.length ? body : [`  ${t('ask.noHit')}`]), ...(rest > 0 ? [dim(`  ${top > 0 ? g('up') : ' '}${top + room < hits.length ? g('down') : ' '} ${t('ask.more', { n: rest })}`)] : []), ...foot];
  }, (k, done) => {
    const hits = shown(), page = Math.max(1, rows() - 8);
    miss = false;
    if (k.name === 'up') at--; else if (k.name === 'down' || k.name === 'tab') at++; else if (k.name === 'pageup') at -= page; else if (k.name === 'pagedown') at += page; else if (k.name === 'home') at = 0; else if (k.name === 'end') at = hits.length - 1;
    else if (k.name === 'space') { const x = hits[at]; if (x) if (!ids.delete(x.id)) ids.add(x.id); }
    else if (k.name === 'all') { const every = hits.every((x) => ids.has(x.id)); for (const x of hits) if (every) ids.delete(x.id); else ids.add(x.id); }
    else if (k.name === 'enter') { const out = list.filter((x) => ids.has(x.id)).map((x) => x.id); if (out.length) done(out); else miss = true; }
    else if (k.name === 'back') { q = [...q].slice(0, -1).join(''); at = 0; } else if (k.name === 'clear' || k.name === 'word') { q = ''; at = 0; }
    else if (k.name === 'char' || k.name === 'paste') { q += safe(k.text); at = 0; }
  }, (v) => { const names = list.filter((x) => v.includes(x.id)).map((x) => safe(x.name)); return [...wrap(title).map(bold), ...clip(wrap(names.join(', '), measure(), '  '), 4), '']; });
}

/** Ja oder nein. Enter nimmt „nein“, wenn dabei etwas verloren ginge. */
export function confirm(question: string, usual = false): Promise<boolean> {
  needTerminal(sag('ask.yesFix'));
  return prompt<boolean>(() => [...wrap(question).map(bold), '', ...keysLine([t('ask.yesKey'), t('ask.yes')], [t('ask.noKey'), t('ask.no')])],
    (k, done) => { const c = k.name === 'char' ? k.text.toLowerCase() : ''; if (c === 'j' || c === 'y') done(true); else if (c === 'n') done(false); else if (k.name === 'enter' && !usual) done(false); else if (k.name === 'enter') done(true); },
    (v) => [...wrap(question).map(bold), `  ${t(v ? 'ask.yes' : 'ask.no')}`, '']);
}

export interface AskOptions { initial?: string; /** Zeigt statt des Inhalts etwas anderes, etwa nur den Anfang eines Links */ show?(s: string): string; /** Meldung, solange das Eingegebene nicht taugt */ check?(s: string): string | undefined; /** Steht danach statt der Eingabe da */ done?(s: string): string; hint?: string }
export function ask(label: string, o: AskOptions = {}): Promise<string> {
  needTerminal();
  let s = o.initial ?? '', bad = '';
  const show = o.show ?? ((x: string) => x);
  return prompt<string>(() => {
    const text = show(s), room = cols() - 4;
    return [...wrap(label).map(bold), `${green(g('at'))} ${width(text) > room ? cut([...text].slice(-room).join(''), room) : text}${dim('▏')}`, ...(bad ? ['', ...wrap(bad, measure(), '  ')] : o.hint ? wrap(o.hint, measure(), '  ').map(dim) : [])];
  }, (k, done) => {
    if (k.name === 'enter') { bad = o.check?.(s) ?? ''; if (!bad) done(s); return; }
    bad = '';
    if (k.name === 'back') s = [...s].slice(0, -1).join(''); else if (k.name === 'clear') s = ''; else if (k.name === 'word') s = s.replace(/\S*\s*$/, '');
    else if (k.name === 'space') s += ' '; else if (k.name === 'char' || k.name === 'paste') s += k.text.replace(/[\r\n\t]+/g, ' ');
  }, (v) => [...wrap(label).map(bold), ...wrap((o.done ?? show)(v), measure(), '  '), '']);
}
/** Verdeckt: Nur dass etwas ankommt, ist zu sehen */
export const askSecret = (label: string, hint?: string): Promise<string> => ask(label, { hint, show: (s) => (io.unicode ? '•' : '*').repeat(Math.min(40, [...s].length)), done: (s) => t(s ? 'ask.entered' : 'ask.empty') });

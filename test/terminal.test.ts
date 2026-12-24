/** Was im Terminal steht: Umbruch, Breiten, Tasten, Tabellen, QR-Code und der Einladungsschirm in jeder Fenstergröße */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import jsQR from 'jsqr';
import { ago, argOf, table, when } from '../src/cli/ausgabe';
import { codeLines, linkScreen, shorten } from '../src/cli/koppeln';
import { qr, qrNeeds } from '../src/cli/qr';
import { bold, cut, io, pad, parseKeys, safe, strip, width, wrap, type Key } from '../src/cli/term';
import type { Remote } from '../src/dienst';
import { createIdentity } from 'werkbank/src/remote/identity';
import { createInvite } from 'werkbank/src/remote/pairing';
import { useLanguage } from '../src/sprache';

let c = 80, r = 24;
const screen = { isTTY: true, get columns() { return c; }, get rows() { return r; }, write: () => true } as unknown as NodeJS.WriteStream;
beforeEach(() => { Object.assign(io, { ui: screen, color: true, unicode: true }); c = 80; r = 24; useLanguage('de'); });

test('Breiten zählen Spalten, nicht Zeichen', () => {
  assert.deepEqual([width('abc'), width('äöü'), width('a\u0308'), width('日本'), width('🚀'), width(bold('fett')), width('\x1b]8;;http://x\x07Link\x1b]8;;\x07')], [3, 3, 1, 4, 2, 4, 4]);
  assert.equal(pad('日', 4), '日  '); assert.equal(safe('a\x1b[31mb\u202ec\n'), 'a[31mbc');
  assert.equal(cut('Projektname', 8), 'Projekt…'); assert.equal(cut('日本語版', 5), '日本…'); assert.equal(cut('kurz', 4), 'kurz'); assert.equal(cut('x', 0), '');
  for (let n = 1; n < 30; n++) { const s = cut('~/Projekte/kunde/website/quelle', n, true); assert.ok(width(s) <= n, `${n}: ${s}`); }
  assert.match(cut('~/Projekte/kunde/website/quelle', 20, true), /^~\/.*….*\/quelle$/);
});

test('Umbruch: Befehle bleiben ganz, Einzug stimmt, Überlanges bricht', () => {
  for (const max of [20, 30, 47, 78]) for (const color of [true, false]) {
    io.color = color;
    const l = wrap('Ändern mit `werkbank share Laptop`, trennen mit `werkbank unpair Laptop`. Sonst nichts.', max, '  ', '    ');
    for (const x of l) assert.ok(width(x) <= Math.max(max, 26 + 4), x);
    assert.ok(l[0].startsWith('  ')); for (const x of l.slice(1)) assert.ok(x.startsWith('    '));
    assert.ok(l.some((x) => strip(x).includes('werkbank unpair Laptop')));
  }
  const command = 'sudo /home/anna/.local/lib/werkbank-dienst/bin/werkbank service install --system';
  for (const color of [true, false]) { io.color = color; for (const c of [command, command.replaceAll(' ', '-')]) assert.ok(wrap(`Rufe es mit sudo auf: \`${c}\` und dann weiter`, 40, '  ').map(strip).some((x) => x.includes(c)), 'ein Befehl bleibt ganz, damit er sich kopieren lässt'); }
  assert.deepEqual(wrap('a'.repeat(25), 10), ['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaa']); assert.deepEqual(wrap('eins\nzwei', 40), ['eins', 'zwei']);
  io.color = false; useLanguage('en'); assert.deepEqual(wrap('Run `x y` now', 40), ['Run “x y” now']); useLanguage('de'); assert.deepEqual(wrap('Nimm `x y`', 40), ['Nimm „x y“']);
});

test('Tasten: Pfeile, Umlaute, Einfügen und angefangene Folgen', () => {
  const names = (s: string, final = false) => parseKeys(s, final).keys.map((k: Key) => ('text' in k ? `${k.name}:${k.text}` : k.name));
  assert.deepEqual(names('\x1b[A\x1b[B\x1bOA\x1b[1;5C\x1b[H\x1b[4~\x1b[3~'), ['up', 'down', 'up', 'right', 'home', 'end', 'delete']);
  assert.deepEqual(names('jä😀 \r\x7f\x03\x01\x15'), ['char:j', 'char:ä', 'char:😀', 'space', 'enter', 'back', 'stop', 'all', 'clear']);
  assert.deepEqual(names('\x1b[200~https://x/#a\nb\x1b[201~\r'), ['paste:https://x/#a\nb', 'enter']);
  for (const [s, rest] of [['\x1b', '\x1b'], ['a\x1b[', '\x1b['], ['\x1b[200~halb', '\x1b[200~halb']]) assert.equal(parseKeys(s).rest, rest);
  assert.deepEqual(names('\x1b', true), ['esc']); assert.deepEqual(names('\x1b[I\x1b[?1;2c'), []); // unbekannte Folgen tun nichts
});

test('Tabelle: passt in das Fenster und schneidet nur, was nachgeben darf', () => {
  const t = (max: number) => table([{ text: ['Kasse', 'Ein sehr langer Projektname'], shrink: 'end' }, { text: ['2 laufen', ''] }, { text: ['~/p/kasse', '~/projekte/kunden/website'], shrink: 'middle' }], '', max);
  assert.deepEqual(t(100), ['Kasse                         2 laufen   ~/p/kasse', 'Ein sehr langer Projektname              ~/projekte/kunden/website']);
  for (const max of [30, 40, 55]) for (const l of t(max)) assert.ok(width(l) <= max, `${max}: ${l}`);
  assert.ok(t(30).every((l) => !l.includes('2 laufe…'))); assert.deepEqual(table([{ text: ['a'] }, { text: [''] }]), ['a']); assert.deepEqual(table([{ text: [] }]), []);
});

test('Zeiten und Namen, wie man sie sagt und tippt', () => {
  const now = new Date(2026, 11, 23, 14, 0).getTime();
  assert.deepEqual([0, 60_000, 5 * 60_000, 3_600_000, 30 * 3_600_000, 3 * 86_400_000].map((d) => ago(now - d, now)), ['eben erst', 'vor 1 Minute', 'vor 5 Minuten', 'vor 1 Stunde', 'vor 30 Stunden', 'vor 3 Tagen']);
  assert.match(when(now - 3_600_000, now), /^13:00$/); assert.match(when(now - 86_400_000, now), /^Dienstag, 14:00$|^Dienstag.*14:00$/); assert.match(when(now - 20 * 86_400_000, now), /^3\. Dezember$/);
  assert.deepEqual([argOf('Laptop'), argOf('Büro-PC'), argOf('Mein PC'), argOf('a"$b')], ['Laptop', 'Büro-PC', '"Mein PC"', '"a\\"\\$b"']);
});

/* ---------------------------------------------------------------- QR-Code */

// Echte Einladungen, wie der Hub sie schreibt: ohne Zugangscode und mit dem längsten, den es gibt
const me = createIdentity(), linkWith = (code = ''): string => createInvite('https://werkbank-proxy.example.com', me, code).link, LINK = linkWith(), WITH_CODE = linkWith('Zugangs-Code!7'.repeat(5).slice(0, 64));
/** Liest den Code so, wie ihn ein Handy sieht: Zeichen für Zeichen in Bildpunkte, 1 Spalte breit und 2 hoch, in einem dunklen Terminal */
function read(lines: string[], scale = 4): string | undefined {
  const cells = lines.map((l) => { let bg = 1; const out: [number, number][] = []; for (const m of l.matchAll(/\x1b\[([\d;]*)m|([\s\S])/gu)) { if (m[1] !== undefined) bg = m[1].endsWith('48;5;16') ? 0 : 1; else out.push(m[2] === '█' ? [0, 0] : m[2] === '▀' ? [0, 1] : m[2] === '▄' ? [1, 0] : [bg, bg]); } return out; });
  const w = (cells[0].length + 12) * scale, h = (cells.length * 2 + 12) * scale, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const row = Math.floor(y / scale) - 6, v = (cells[row >> 1]?.[Math.floor(x / scale) - 6]?.[row & 1] ?? 0.1) * 255; px.set([v, v, v, 255], (y * w + x) * 4); }
  return jsQR(px, w, h)?.data;
}
test('QR-Code: liest sich in 80 und 60 Spalten, auch mit Zugangscode', () => {
  assert.equal(WITH_CODE.length - LINK.length, 93, 'Länge, Prüfsumme und 64 Zeichen');
  for (const link of [LINK, WITH_CODE]) for (const cols of [80, 60]) {
    const q = qr(link, cols, 60)!; assert.ok(q, `${link.length} Zeichen in ${cols} Spalten`);
    assert.ok(q.lines.every((l) => width(l) === q.width) && q.width <= cols);
    assert.equal(read(q.lines), link);
  }
  const need = qrNeeds(LINK), most = qrNeeds(WITH_CODE); assert.deepEqual([need, most], [{ cols: 47, rows: 24 }, { cols: 59, rows: 30 }]);
  for (const [link, n] of [[LINK, need], [WITH_CODE, most]] as const) assert.equal(read(qr(link, n.cols, n.rows)!.lines), link, 'auch mit dem kleinsten Rand');
  assert.equal(qr(LINK, need.cols - 1, 60), undefined); assert.equal(qr(LINK, 80, need.rows - 1), undefined);
  const ascii = qr(LINK, 120, 60, false)!; assert.ok(ascii.lines.every((l) => /^[\x1b\[\d;m ]+$/.test(l))); // ohne Blockzeichen: nur Hintergrundfarben
});

const remote = (link: string, left = 14 * 60_000): Remote => ({ pairing: { role: 'eingeladen', step: 'wartet', link, expires: Date.now() + left, ...(link === WITH_CODE ? { ownCode: true } : {}) } }) as unknown as Remote;
test('Einladungsschirm: Der Link ist in jeder Größe ganz da, der QR-Code nur, wenn er ganz passt', () => {
  const sizes = [[80, 24], [80, 60], [120, 30], [120, 50], [60, 50], [60, 24], [100, 34], [40, 20], [200, 60], [30, 12], [80, 40]];
  for (const lang of ['de', 'en']) for (const link of [LINK, WITH_CODE]) for (const [w, h] of sizes) {
    useLanguage(lang); c = w; r = h;
    const l = linkScreen(remote(link), { qr: true }), at = `${lang} ${w}×${h}, ${link.length}`;
    assert.equal(l.filter((x) => x === link).length, 1, at);
    const used = l.reduce((n, x) => n + Math.max(1, Math.ceil(width(x) / w)), 0);
    if (h >= 20) assert.ok(used <= h, `${at}: ${used} Zeilen`);
    for (const x of l) if (x !== link) assert.ok(width(x) <= w, `${at}: ${strip(x)}`);
    const code = l.filter((x) => x.includes('\x1b[38;5;16')).map((x) => x.slice(0, x.indexOf('\x1b[0m')));
    if (code.length) assert.equal(read(code), link, at); else assert.ok(!l.some((x) => /[▀▄█]/.test(x)));
    if (w >= 60 && h >= 50) assert.ok(code.length, `${at}: hier passt er`);
    // Der Zugangscode im Link läuft nicht ab. Das muss auch da stehen, wo es eng wird
    if (w >= 60 && h >= 24) assert.equal(/läuft nicht ab|does not expire/.test(l.map(strip).join(' ').replace(/\s+/g, ' ')), link === WITH_CODE, at);
  }
  useLanguage('de'); c = 120; r = 30; assert.ok(linkScreen(remote(LINK), { qr: true }).some((x) => x.includes('▀')), '120×30 ist die übliche Größe unter Windows');
  c = 80; r = 24; assert.match(linkScreen(remote(LINK), { qr: true }).map(strip).join(' '), /mindestens 47 Spalten und \d+ Zeilen/);
  const n = Number(/und (\d+) Zeilen/.exec(linkScreen(remote(LINK), { qr: true }).map(strip).join(' '))![1]); r = n; assert.ok(linkScreen(remote(LINK), { qr: true }).some((x) => x.includes('▀')), 'was der Hinweis nennt, reicht auch');
  assert.ok(!linkScreen(remote(LINK), { qr: false }).some((x) => x.includes('▀')));
  assert.ok(!linkScreen(remote(LINK, -1), { qr: true }).join().includes(LINK), 'ein abgelaufener Link steht nicht mehr da');
});

test('Ziffern: gut zu lesen, mit Namen, ohne Steuerzeichen des anderen', () => {
  const p = { pairing: { role: 'eingeladen', step: 'bestaetigen', code: '042917', peerName: 'Böse\x1b[2J' } } as unknown as Remote;
  for (const color of [true, false]) { io.color = color; const l = codeLines(p).map(strip).join('\n'); assert.match(l, /042 917/); assert.match(l, /Zeigt Böse\[2J dieselben Ziffern\?/); assert.match(l, /j Stimmt überein/); assert.ok(!codeLines(p).join('').includes('\x1b[2J')); }
  assert.equal(shorten('https://a.b/koppeln/#geheimgeheimgeheim'), 'https://a.b/koppeln/#••••••••••••'); assert.equal(shorten('https://a'), 'https://a');
});

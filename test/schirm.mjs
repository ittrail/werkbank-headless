// Ein Terminal für Tests: startet einen Befehl in einem Pseudoterminal und weiß, was gerade auf dem Schirm steht.
import { fork } from 'node:child_process';
import xterm from '@xterm/headless';
import nodePty from 'node-pty';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Unter Windows führt node-pty alle Terminals eines Prozesses in einer Liste, die für jedes Terminal ein anderer Thread ohne Sperre ändert, wenn es endet.
 * Enden zwei zugleich, kann der Prozess abstürzen (gemessen mit 1.1.0 und 16 Terminals: zwei von drei Läufen). Dort bekommt darum jedes seinen eigenen Prozess, wie im Dienst auch.
 */
function apart(file, args, o) {
  const p = fork(new URL('./schirm-prozess.mjs', import.meta.url), { execArgv: [] }), tell = (m) => { if (p.connected) p.send(m, undefined, undefined, () => {}); };
  let data = () => {}, exit = () => {}, over = false;
  const end = (exitCode) => { if (over) return; over = true; exit({ exitCode }); if (p.connected) p.disconnect(); p.unref(); };
  p.on('message', (m) => (m.data === undefined ? end(m.exit) : data(m.data))); p.once('exit', (code) => end(code || -1));
  tell({ start: [file, args, o] });
  return { onData: (f) => { data = f; }, onExit: (f) => { exit = f; }, write: (write) => tell({ write }), resize: (...size) => tell({ size }), kill: () => tell({ kill: true }) };
}
export class Schirm {
  constructor(file, args, { cols = 80, rows = 24, env = process.env, cwd } = {}) {
    this.term = new xterm.Terminal({ cols, rows, allowProposedApi: true, scrollback: 2000 });
    this.raw = '';
    this.pty = (process.platform === 'win32' ? apart : nodePty.spawn)(file, args, { name: 'xterm-256color', cols, rows, env, cwd });
    this.pty.onData((d) => { this.raw += d; this.term.write(d); });
    this.term.onData((d) => this.pty.write(d)); // Antworten des Terminals auf Fragen des Programms
    this.exit = new Promise((r) => this.pty.onExit((e) => { this.code = e.exitCode; setTimeout(() => r(e.exitCode), 50); }));
  }
  get buffer() { return this.term.buffer.active; }
  /** Zeilen des Schirms; mit all auch, was schon hinausgelaufen ist */
  lines(all = false) { const b = this.buffer, from = all ? 0 : b.baseY; return Array.from({ length: b.baseY + this.term.rows - from }, (_x, i) => b.getLine(from + i)?.translateToString(true) ?? ''); }
  text(all = false) { return this.lines(all).join('\n').trimEnd(); }
  /** Zellen für Bilder und den QR-Code */
  cells() {
    const b = this.buffer;
    return Array.from({ length: this.term.rows }, (_y, y) => { const l = b.getLine(b.baseY + y); return Array.from({ length: this.term.cols }, (_x, x) => { const c = l?.getCell(x); return { ch: c?.getChars() || ' ', width: c?.getWidth() ?? 1, fg: c?.isFgDefault() ? -1 : c?.getFgColor(), bg: c?.isBgDefault() ? -1 : c?.getBgColor(), bold: !!c?.isBold(), dim: !!c?.isDim() }; }); });
  }
  async until(what, ok, ms = 45_000) {
    const test = ok instanceof RegExp ? () => ok.exec(this.text()) ?? ok.exec(this.text().replace(/\s+/g, ' ')) : ok; // auch über Umbrüche hinweg
    for (const end = Date.now() + ms; ;) {
      const v = await test();
      if (v) return v;
      if (Date.now() > end) throw new Error(`Nicht erschienen: ${what}`, { cause: this });
      await wait(25);
    }
  }
  type(s) { this.pty.write(s); }
  resize(cols, rows) { this.term.resize(cols, rows); this.pty.resize(cols, rows); }
  kill() { try { this.pty.kill(); } catch { /* schon zu Ende */ } }
}

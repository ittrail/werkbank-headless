/** Ersatzprogramm für die Prüfungen des Einbaus: verhält sich nach außen wie `werkbank run`, schreibt aber nur mit, was mit ihm geschieht. */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { nodeHost } from 'werkbank/src/kern/node-host';
import type { FromHost } from 'werkbank/src/kern/terminal-host';
import { einbau } from '../../einbau';
import { until } from '../../einbau/gemeinsam';
import { fail } from '../../src/cli/ausgabe';
import { setupIo } from '../../src/cli/term';
import { Fehler } from '../../src/fehler';
import { dataDir } from '../../src/pfade';
import { useLanguage } from '../../src/sprache';
import { sag, tx } from '../../src/texte';

declare const __FASSUNG__: string;
// Nur was die Prüfungen ansehen. In der Umgebung eines Menschen können Schlüssel stehen, und die gehören in keine Datei und in keine Ausgabe
const SHOWN = ['PATH', 'HOME', 'USER', 'USERNAME', 'LANG', 'LC_CTYPE', 'WERKBANK_AUFSICHT', 'WERKBANK_DATA', 'CLAUDE_CONFIG_DIR'];
const [cmd, sub, ...flags] = process.argv.slice(2);

function run(): void {
  const dir = dataDir(), log = (e: string, more = {}): void => fs.appendFileSync(path.join(dir, 'lauf.jsonl'), JSON.stringify({ e, um: new Date().toISOString(), pid: process.pid, fassung: __FASSUNG__, ...more }) + '\n');
  // Stirbt erst nach einem Augenblick: Bis dahin sieht er für jeden Aufseher aus, als liefe er
  const lame = fs.existsSync(path.join(dir, 'lahm')); // unter Windows bekommt der Dienst seine Umgebung frisch vom System, dort sagt es eine Datei
  if (process.env.WERKBANK_LAHM || lame) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
  if (lame) process.exit(1);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Beide Module müssen sich mit der mitgelieferten Laufzeit laden lassen, und ein Terminal muss aufgehen
  const koffi = require('koffi'), pty = require('node-pty');
  const windows = process.platform === 'win32', stur = 'trap "" TERM HUP; while :; do sleep 1; done';
  // Was ein Agent im Hintergrund zurücklässt. systemd und das Job-Objekt nehmen es mit; launchd kennt nichts dergleichen, dort bliebe es wirklich liegen
  const rest = windows ? spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }) : process.platform === 'linux' ? spawn('/bin/sh', ['-c', stur], { stdio: 'ignore', detached: true }) : undefined;
  // Der Agent selbst läuft wie im echten Dienst in einem Terminalprozess des Kerns. Er überhört jedes Bitten, der Kern muss ihn also wirklich beenden
  const host = nodeHost(path.join(path.dirname(fs.realpathSync(process.argv[1])), 'terminal-host.js'));
  host.on('message', (m: FromHost) => { if (m.ev === 'started') log('agent', { agent: m.pid }); });
  host.postMessage({ op: 'spawn', file: windows ? process.execPath : '/bin/sh', args: windows ? ['-e', 'setInterval(() => {}, 1000)'] : ['-c', stur], cwd: dir, env: process.env as Record<string, string>, cols: 80, rows: 24 });
  const t = windows ? pty.spawn('cmd.exe', ['/c', 'echo /dev/con & echo fertig'], { cols: 80, rows: 24 }) : pty.spawn('/bin/sh', ['-c', 'tty; echo fertig'], { cols: 80, rows: 24 });
  let out = '';
  t.onData((d: string) => { out += d; });
  t.onExit(() => log('terminal', { ok: out.includes('/dev/') && out.includes('fertig') }));
  if (windows) net.createServer().listen(`\\\\.\\pipe\\${line(process.pid)}`); // vor dem Eintrag: Wer ihn liest, sucht sie
  log('start', { rest: rest?.pid, uid: process.getuid?.(), koffi: typeof koffi.load, env: Object.fromEntries(SHOWN.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]]))), cwd: process.cwd(), gruppen: windows ? execFileSync('whoami.exe', ['/groups'], { encoding: 'latin1' }) : '' });
  const end = (why: string): void => { log('ende', { why }); process.exit(0); };
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, () => end(s));
  if (flags.includes('--supervised') || sub === '--supervised') { process.stdin.on('data', (d) => { if (String(d).includes('stop')) end('stop'); }); process.stdin.on('end', () => end('stdin')); }
  setInterval(() => { const f = path.join(dir, 'tu'); if (fs.existsSync(f)) { const code = Number(fs.readFileSync(f, 'utf8')); fs.rmSync(f); log('absturz', { code }); process.exit(code); } }, 100);
}
/** Der Dienst, der gerade läuft, nach dem, was er mitgeschrieben hat. Seine Nummer allein sagt nichts: Windows gibt sie oft binnen Sekunden einem fremden Prozess, die Leitung verschwindet dagegen mit ihm */
const line = (pid: number): string => `werkbank-ersatz-${pid}`;
const live = (): number => {
  try { const { pid } = fs.readFileSync(path.join(dataDir(), 'lauf.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).findLast((l) => l.e === 'start'); if (process.platform !== 'win32') { process.kill(pid, 0); return pid; } return fs.readdirSync('\\\\.\\pipe\\').includes(line(pid)) ? pid : 0; } catch { return 0; }
};
async function service(): Promise<void> {
  const e = einbau()!, windows = process.platform === 'win32', before = windows ? live() : 0;
  // So verhielt sich die Befehlszeile früher, wenn jemand die Rückfrage mit n beantwortete: Erfolg gemeldet, nichts getan
  if (process.env.WERKBANK_NEIN && /^(stop|uninstall)$/.test(sub)) return;
  // Umgekehrt: Jemand anders entfernt ihn im selben Augenblick, und die Befehlszeile findet nichts mehr vor
  if (process.env.WERKBANK_SCHON_WEG && sub === 'uninstall') { await e.uninstall(); throw new Fehler(sag('einbau.nichtEingerichtet')); }
  if (sub === 'status') { if (windows && !before) process.exitCode = 3; return void process.stdout.write(JSON.stringify({ pid: live() || null, ...(await e.status()), note: ((n) => n && tx(n))((await e.status()).note) }) + '\n'); }
  if (sub === 'install') await e.install({ system: flags.includes('--system'), atLogon: flags.includes('--at-logon') }); else await e[sub as 'start']();
  // Unter Linux und macOS merkt schon der Einbau, ob der Prozess stehen bleibt. Unter Windows ist es Sache der Befehlszeile, wie im echten Programm (untilUp in src/cli/service.ts)
  if (windows && /^(install|start|restart)$/.test(sub) && !await until(() => { const now = live(); return !!now && (sub !== 'restart' || now !== before); }, 60_000)) throw new Fehler(sag('service.notUp'), sag('err.seeLogs'));
}
setupIo(); useLanguage('de');
if (cmd === 'version') process.stdout.write(__FASSUNG__ + '\n');
else if (cmd === 'run') run();
else service().catch((e: unknown) => { if (e instanceof Fehler) fail(e); else process.stderr.write(`${(e as Error).stack}\n`); process.exitCode = 1; });

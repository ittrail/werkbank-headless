/** Texte der Einrichtung: systemd-Einheit, launchd-Datei, Aufgabe unter Windows, PATH. Ob die Systeme sie so annehmen, prüft test/einbau/. */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { command, environment, inside, pathFor, person, readable, serviceName } from '../einbau/gemeinsam';
import { read, unit } from '../einbau/linux/einheit';
import { age } from '../einbau/macos/index';
import { plist } from '../einbau/macos/plist';
import { copy, discard, look } from '../einbau/ordner';
import { quote, task } from '../einbau/windows/aufgabe';
import { fromOem } from '../einbau/windows/oem';
import de from '../einbau/texte/de.json';
import en from '../einbau/texte/en.json';

const AWKWARD = `/home/a b/50% "x" $HOME\\n/ä`;
const base = { description: 'Werkbank: 100% von anna', node: '/opt/n/node', script: '/opt/n/werkbank.js', env: { PATH: '/usr/bin' }, linger: false, version: 257 };

test('Einheit: Sonderzeichen in Pfaden bleiben, was sie sind', () => {
  const u = unit({ ...base, node: AWKWARD, env: { WERKBANK_DATA: AWKWARD } });
  assert.match(u, /^ExecStart=\/usr\/bin\/env "\/home\/a b\/50%% \\"x\\" \$\$HOME\\\\n\/ä" "\/opt\/n\/werkbank\.js" run$/m);
  // In Environment= setzt systemd keine Variablen ein, dort wäre ein doppeltes $ falsch
  assert.match(u, /^Environment="WERKBANK_DATA=\/home\/a b\/50%% \\"x\\" \$HOME\\\\n\/ä"$/m);
  assert.match(u, /^Description=Werkbank: 100%% von anna$/m);
});
test('Einheit: Benutzerdienst und Systemdienst', () => {
  const mine = unit(base), system = unit({ ...base, user: 'anna' });
  assert.match(mine, /^WantedBy=default\.target$/m); assert.doesNotMatch(mine, /User=|network-online/);
  assert.match(system, /^User=anna$/m); assert.match(system, /^WantedBy=multi-user\.target$/m); 
  for (const u of [mine, system]) { assert.match(u, /^RestartPreventExitStatus=2 4$/m); assert.match(u, /^KillMode=mixed$/m); assert.match(u, /^TimeoutStopSec=25$/m); assert.doesNotMatch(u, /Protect|Private|NoNewPrivileges/); }
});
test('Terminal des Dienstes: erkannt an der Umgebung, und wo sudo sie wegnimmt, an den Vorfahren', async () => {
  const before = process.env.WERKBANK_SERVICE_PID, other = spawnSync(process.execPath, ['-e', '0']).pid;
  try {
    process.env.WERKBANK_SERVICE_PID = '4711'; assert.equal(await inside(4711), true); assert.equal(await inside(4712), false);
    // Er antwortet gerade nicht: Dann gilt die Nummer, solange es ihn gibt
    process.env.WERKBANK_SERVICE_PID = String(process.pid); assert.equal(await inside(undefined), true);
    process.env.WERKBANK_SERVICE_PID = String(other); if (process.platform !== 'win32') assert.equal(await inside(undefined), false);
    delete process.env.WERKBANK_SERVICE_PID; assert.equal(await inside(undefined), false); assert.equal(await inside(other), false);
    if (process.platform !== 'win32') assert.equal(await inside(process.ppid), true);
  } finally { if (before === undefined) delete process.env.WERKBANK_SERVICE_PID; else process.env.WERKBANK_SERVICE_PID = before; }
});
test('Einheit: Was geschrieben ist, liest die Installation genauso zurück', () => {
  const script = `${AWKWARD}/dist/werkbank.js`, env = { PATH: '/usr/bin:/a b', WERKBANK_DATA: AWKWARD, GLEICH: 'a=b' };
  assert.deepEqual(read(unit({ ...base, script, env, user: 'anna' })), { script, env: { ...env, WERKBANK_AUFSICHT: 'systemd' }, user: 'anna' });
  assert.equal(read(unit({ ...base, script }))?.user, undefined);
  // Von Hand umgeschrieben: ohne Anführungszeichen geht es auch, ein anderes Programm ist nicht unseres
  assert.equal(read('[Service]\nExecStart=/usr/bin/nice /opt/w/node/bin/node /opt/w/dist/werkbank.js run\n')?.script, '/opt/w/dist/werkbank.js');
  assert.equal(read('[Service]\nExecStart=/usr/bin/anderes run\n'), undefined); assert.equal(read(''), undefined);
});

test('Alter eines Prozesses', { skip: process.platform !== 'darwin' && 'nur macOS' }, async () => {
  const mine = await age(process.pid); assert.ok(mine !== undefined && Math.abs(mine - process.uptime()) < 5, String(mine));
  const first = await age(1); assert.ok(first !== undefined && first >= mine); assert.equal(await age(0), undefined); assert.equal(await age(NaN), undefined);
});

/* ---------------------------------------------------------------- Programmordner */

/** Ein Paket mit drei Dateien und daneben Platz für Ziele */
function pack(run: (o: { from: string; to: string; put: (file: string, text?: string) => void; all: (dir: string) => string[] }) => void): void {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-ordner-'))), from = path.join(base, 'paket'), to = path.join(base, 'ziel');
  const put = (file: string, text = 'x'): void => { const f = path.join(base, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const f of ['VERSION', 'dist/werkbank.js', 'node/bin/node']) put(`paket/${f}`);
  put('paket/INHALT', 'werkbank-dienst 1.0.0\nVERSION\ndist/werkbank.js\nnode/bin/node\n');
  try { run({ from, to, put, all: function all(dir): string[] { return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => [e.name, ...(e.isDirectory() ? all(path.join(dir, e.name)).map((x) => `${e.name}/${x}`) : [])]).sort() : []; } }); } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
test('Programmordner: kopiert, erkannt und spurlos entfernt', () => pack(({ from, to, put, all }) => {
  put('paket/notiz.txt'); assert.deepEqual(look(to), { is: 'frei' });
  copy(from, to); assert.ok(!all(to).includes('notiz.txt'), 'nur, was zum Paket gehört'); assert.deepEqual(look(to), { is: 'unser', strange: undefined });
  put('ziel/node/.DS_Store'); assert.equal((look(to) as { strange?: string }).strange, undefined);
  discard(to); assert.ok(!fs.existsSync(to));
}));
test('Programmordner: Fremdes überlebt, in unserem Ordner und erst recht in einem anderen', () => pack(({ from, to, put, all }) => {
  copy(from, to); put('ziel/dist/brief.txt', 'wichtig'); put('ziel/eigenes/liste.txt');
  assert.match((look(to) as { strange: string }).strange, /brief|liste/);
  discard(to); assert.deepEqual(all(to), ['dist', 'dist/brief.txt', 'eigenes', 'eigenes/liste.txt']);
  // Jetzt ist es keiner mehr von uns: Ein zweiter Aufruf findet nichts zu tun
  assert.equal(look(to).is, 'fremd'); discard(to); assert.equal(all(to).length, 4);
  // Eine Datei am Ort des Ordners, und eine Liste, die nicht von uns ist oder hinausführt
  put('datei'); assert.equal(look(path.join(to, '../datei')).is, 'fremd');
  for (const text of ['Inhalt: Rechnungen\nbrief.txt\n', 'werkbank-dienst 1.0.0\n../paket/VERSION\n', 'werkbank-dienst 1.0.0\n/etc/passwd\n']) { put('ziel/INHALT', text); assert.equal(look(to).is, 'fremd', text); discard(to); }
  assert.equal(all(to).length, 5); assert.ok(fs.existsSync(path.join(from, 'VERSION')));
}));
// Unter Windows eine Junction: Die darf jedes Konto anlegen, eine symbolische Verknüpfung nicht. Anderswo zählt der dritte Parameter nicht
const link = (to: string, at: string): void => fs.symlinkSync(to, at, 'junction');
test('Programmordner: Eine Verknüpfung darin wird nie verfolgt', () => pack(({ from, to, put, all }) => {
  put('fremd/brief.txt'); put('fremd/werkbank.js'); const other = path.join(to, '../fremd');
  copy(from, to); fs.rmSync(path.join(to, 'dist'), { recursive: true }); link(other, path.join(to, 'dist'));
  assert.equal((look(to) as { strange?: string }).strange, 'dist'); discard(to);
  assert.deepEqual(all(other), ['brief.txt', 'werkbank.js'], 'auch keine Datei, die zufällig so heißt wie eine von uns'); assert.deepEqual(all(to), ['dist']);
}));
test('Programmordner: Ist er selbst eine Verknüpfung, bleibt ihr Ziel, wie es ist', () => pack(({ from, to, all }) => {
  const other = path.join(to, '../woanders'), before = (copy(from, other), all(other)); link(other, to);
  assert.equal(look(to).is, 'fremd'); discard(to); assert.deepEqual(all(other), before); assert.ok(fs.lstatSync(to).isSymbolicLink());
}));
test('Programmordner: Abbruch beim Kopieren und beim Löschen lässt sich fortsetzen', () => pack(({ from, to, put, all }) => {
  fs.mkdirSync(to); put('ziel/INHALT', ''); assert.equal(look(to).is, 'unser'); discard(to); assert.ok(!fs.existsSync(to));
  copy(from, to); fs.rmSync(path.join(to, 'dist'), { recursive: true }); assert.equal(look(to).is, 'unser'); discard(to); assert.deepEqual(all(to), []);
}));
test('Meldungen von schtasks: Umlaute aus der Zeichentabelle der Eingabeaufforderung', { skip: process.platform !== 'win32' && 'nur Windows' }, () => {
  assert.equal(fromOem(spawnSync('cmd.exe', ['/d', '/c', 'echo Zugriff für Jörg'], { windowsHide: true }).stdout).trim(), 'Zugriff für Jörg'); assert.equal(fromOem(Buffer.alloc(0)), '');
});
test('Einheit: ältere Fassungen bekommen nichts, was sie nicht kennen', () => {
  const old = unit({ ...base, version: 239 });
  assert.doesNotMatch(old, /OOMPolicy|RestartSteps|RestartMaxDelaySec/);
  assert.match(unit({ ...base, version: 249 }), /^OOMPolicy=continue$/m);
  assert.match(unit(base), /^RestartMaxDelaySec=300$/m);
});
test('Einheit merkt sich, wer die Erlaubnis zum Weiterlaufen gegeben hat', () => {
  assert.match(unit({ ...base, linger: true }), /^X-WerkbankLinger=yes$/m);
  assert.doesNotMatch(unit(base), /X-Werkbank/);
});

test('launchd: gültige Datei, auch mit Sonderzeichen', (t) => {
  const p = plist({ label: 'at.ittrail.werkbank', node: '/a & b/<node>', script: '/x.js', env: { PATH: '/usr/bin' }, log: '/tmp/x.log', user: 'anna' });
  assert.match(p, /<string>\/a &amp; b\/&lt;node&gt;<\/string>/); assert.match(p, /<key>UserName<\/key><string>anna<\/string>/);
  if (process.platform !== 'darwin') return t.skip('plutil gibt es nur auf macOS');
  const r = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: p, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepEqual(j.ProgramArguments, ['/a & b/<node>', '/x.js', 'run']); assert.deepEqual(j.KeepAlive, { SuccessfulExit: false });
  assert.equal(j.ExitTimeOut, 25); assert.equal(j.EnvironmentVariables.WERKBANK_AUFSICHT, 'launchd');
});

test('Aufgabe unter Windows: Anführungszeichen und Rückstriche', () => {
  assert.equal(quote('C:\\Mein Ordner\\'), '"C:\\Mein Ordner\\\\"');
  assert.equal(quote('a"b'), '"a\\"b"'); assert.equal(quote('a\\"b'), '"a\\\\\\"b"');
  const x = task({ user: 'S-1-5-21-1', description: 'A & B', program: 'C:\\P & Q\\WerkbankDienst.exe', args: ['wache', '--daten', 'C:\\Users\\A B\\Werkbank-Dienst'] });
  assert.match(x, /<Command>C:\\P &amp; Q\\WerkbankDienst\.exe<\/Command><Arguments>wache --daten &quot;C:\\Users\\A B\\Werkbank-Dienst&quot;<\/Arguments>/);
  assert.match(x, /<ExecutionTimeLimit>PT0S</); assert.match(x, /<LogonType>InteractiveToken</); assert.match(x, /<RunLevel>LeastPrivilege</);
});

test('PATH: der Reihe nach, ohne Doppeltes, Vergängliches und Relatives', () => {
  const real = (p: string): string => (p.includes('fnm_multishells') ? '/home/a/.local/share/fnm/v22/bin' : p), p = pathFor(['/home/a/.nvm/bin:/tmp/x:.:/usr/bin/', '/run/user/1000/fnm_multishells/1_2/bin:/usr/bin:/gibt/es/nicht'], '/home/a', (x) => !x.startsWith('/gibt') && !x.startsWith('/opt') && x !== '/snap/bin' && !x.startsWith('/home/a/bin'), real);
  assert.equal(p, '/home/a/.nvm/bin:/usr/bin:/home/a/.local/share/fnm/v22/bin:/home/a/.local/bin:/usr/local/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin');
});
test('Name des Dienstes: nur, was überall geht', () => {
  const keep = process.env.WERKBANK_DIENST;
  try {
    for (const bad of ['../x', 'a b', '-x', 'a/b', 'x'.repeat(65)]) { process.env.WERKBANK_DIENST = bad; assert.throws(() => serviceName('werkbank')); }
    process.env.WERKBANK_DIENST = 'WerkbankTest'; assert.equal(serviceName('werkbank'), 'WerkbankTest');
    delete process.env.WERKBANK_DIENST; assert.equal(serviceName('werkbank'), 'werkbank');
  } finally { if (keep === undefined) delete process.env.WERKBANK_DIENST; else process.env.WERKBANK_DIENST = keep; }
});
test('Umgebung: PATH aus der Shell, keine Zugangsdaten', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-umgebung-')), shell = path.join(dir, 'shell');
  fs.mkdirSync(path.join(dir, 'werkzeug'));
  // Eine Shell, die beim Anmelden schwatzt und eigene Pfade setzt
  fs.writeFileSync(shell, `#!/bin/sh\necho Willkommen\nexport PATH="${dir}/werkzeug:$PATH" ANTHROPIC_API_KEY=geheim HTTPS_PROXY=http://a:b@proxy:1 CLAUDE_CONFIG_DIR=/c\nshift\neval "$1"\necho Tschüss\n`, { mode: 0o755 });
  const who = { ...(await person()), shell }, env = await environment(who);
  fs.rmSync(dir, { recursive: true });
  assert.ok(!env.PATH.includes('/private/var') && env.PATH.includes('/usr/bin'), env.PATH); // der Testordner ist vergänglich und fällt heraus
  assert.equal(env.CLAUDE_CONFIG_DIR, '/c'); assert.ok(!JSON.stringify(env).includes('geheim')); assert.ok(!('HTTPS_PROXY' in env)); assert.ok(!('LC_ALL' in env) || process.env.LC_ALL);
});
test('Kennt der Rechner die Sprache nicht, liest der Dienst trotzdem UTF-8, und die Sprache der Meldungen bleibt', () => {
  const after = (env: Record<string, string>, ...known: string[]): Record<string, string> => { readable(env, known); return env; }, debian = ['C', 'C.utf8', 'POSIX'];
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8' }, ...debian), { LANG: 'de_AT.UTF-8', LC_CTYPE: 'C.UTF-8' });
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8' }, ...debian, 'de_AT.utf8'), { LANG: 'de_AT.UTF-8' });
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8' }, 'C', 'en_US.utf8', 'POSIX'), { LANG: 'de_AT.UTF-8', LC_CTYPE: 'en_US.UTF-8' });
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8' }, 'C', 'POSIX'), { LANG: 'de_AT.UTF-8' }); assert.deepEqual(after({ LANG: 'de_AT.UTF-8' }), { LANG: 'de_AT.UTF-8' });
  assert.deepEqual(after({}, ...debian), { LC_CTYPE: 'C.UTF-8' }); assert.deepEqual(after({ LANG: 'C' }, ...debian), { LANG: 'C', LC_CTYPE: 'C.UTF-8' });
  // LC_ALL ginge vor LC_CTYPE. Was es für die Sprache sagt, übernimmt LANG
  assert.deepEqual(after({ LANG: 'en_US.UTF-8', LC_ALL: 'de_AT.UTF-8' }, ...debian, 'en_US.utf8'), { LANG: 'de_AT.UTF-8', LC_CTYPE: 'C.UTF-8' });
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8', LC_CTYPE: 'C.UTF-8' }, ...debian), { LANG: 'de_AT.UTF-8', LC_CTYPE: 'C.UTF-8' });
  assert.deepEqual(after({ LANG: 'de_AT.UTF-8@euro' }, 'C.utf8', 'de_AT.utf8@euro'), { LANG: 'de_AT.UTF-8@euro' });
});
test('Paket aus dem Browser am Mac: install.sh sagt vorher, dass macOS bei Apple nachfragt, und nachher, woran es liegen kann', { skip: process.platform === 'win32' }, () => {
  // Ein echtes markiertes Paket öffnete ein Fenster am Bildschirm. uname und xattr sind darum eigene, node endet, als hätte macOS es angehalten
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-marke-')), put = (f: string, body: string): void => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); };
  fs.copyFileSync('einbau/pakete/install.sh', path.join(dir, 'install.sh')); fs.writeFileSync(path.join(dir, 'SYSTEM'), 'macOS 13.5'); put('bin/uname', 'echo Darwin');
  const run = (marked: boolean, works: boolean, LC_ALL: string): string => {
    put('bin/xattr', `exit ${marked ? 0 : 1}`); put('node/bin/node', works ? 'exit 0' : 'exit 137');
    const r = spawnSync('/bin/sh', [path.join(dir, 'install.sh')], { encoding: 'utf8', env: { PATH: `${dir}/bin:/usr/bin:/bin`, LC_ALL } }); assert.equal(r.status, works ? 0 : 1); return r.stdout + r.stderr;
  };
  try {
    assert.match(run(true, true, 'de_AT.UTF-8'), /^macOS prüft[^\n]*Internet[^\n]*„node“[^\n]*„Öffnen“\.\n$/); assert.match(run(true, true, 'en_US.UTF-8'), /^macOS checks[^\n]*internet[^\n]*“node”[^\n]*\n$/);
    assert.match(run(true, false, 'de_AT.UTF-8'), /nicht gestartet[\s\S]*mit dem Internet verbunden/); assert.match(run(true, false, 'en_US.UTF-8'), /did not start[\s\S]*connected to the internet/);
    assert.equal(run(false, true, 'de_AT.UTF-8'), ''); assert.match(run(false, false, 'de_AT.UTF-8'), /^Dieses Paket läuft auf diesem Rechner nicht\. Es braucht macOS 13\.5/);
  } finally { fs.rmSync(dir, { recursive: true }); }
});
test('Aufruf zum Abschreiben: mit sudo der ganze Weg', { skip: process.platform === 'win32' }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-aufruf-')));
  fs.mkdirSync(path.join(root, 'bin')); fs.writeFileSync(path.join(root, 'bin/werkbank'), '');
  assert.equal(command('service stop', { sudo: true, root }), `sudo ${root}/bin/werkbank service stop`);
  fs.rmSync(root, { recursive: true });
});

test('Prüfungen beenden nur, was in ihrem eigenen Testordner läuft, und sonst nichts', async () => {
  const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'beenden-'))), mine = fs.mkdtempSync(path.join(at, 'frage-')), near = path.join(at, 'frage-abcdef2'), wild = path.join(at, 'frage-abcde.'); // läse man den Ordner als Muster, passte wild auf abcdef2
  for (const d of [near, wild]) fs.mkdirSync(d);
  const run = (dir: unknown): { status: number | null; out: string; err: string } => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { endIn } from ${JSON.stringify(pathToFileURL(path.resolve('test/einbau/beenden.mjs')).href)}; console.log(JSON.stringify(endIn(${JSON.stringify(dir)})));`], { encoding: 'utf8' }); return { status: r.status, out: r.stdout, err: r.stderr }; };
  try {
    for (const dir of ['', '/', '.', os.homedir(), os.tmpdir(), at, near, wild, path.join(at, 'frage-GibtEs'), path.basename(mine), undefined]) { const r = run(dir); assert.equal(r.status, 1, String(dir)); assert.match(r.err, /beendet wird nichts/, String(dir)); }
    if (process.platform === 'win32') return;
    const sleeper = (dir: string): ChildProcess => { const f = path.join(dir, 'schlaf.cjs'); fs.writeFileSync(f, 'setInterval(() => {}, 1000)'); return spawn(process.execPath, [f], { stdio: 'ignore' }); }, over = (p: ChildProcess): Promise<unknown> => (p.exitCode !== null || p.signalCode ? Promise.resolve() : new Promise((r) => p.once('exit', r)));
    const inside = sleeper(mine), outside = sleeper(near);
    try { const r = run(mine); assert.deepEqual(JSON.parse(r.out), [inside.pid], r.err); await over(inside); assert.equal(outside.exitCode ?? outside.signalCode, null); } finally { for (const p of [inside, outside]) p.kill('SIGKILL'); await Promise.all([inside, outside].map(over)); }
  } finally { fs.rmSync(at, { recursive: true, force: true }); }
});
test('Texte: beide Sprachen vollständig, gleiche Platzhalter, keine Gedankenstriche', () => {
  assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
  const marks = (s: string): string => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
  for (const k of Object.keys(de) as (keyof typeof de)[]) { assert.equal(marks(de[k]), marks(en[k]), k); assert.doesNotMatch(de[k] + en[k], /[–—]/, k); assert.equal((de[k].match(/`/g) ?? []).length % 2, 0, k); }
});

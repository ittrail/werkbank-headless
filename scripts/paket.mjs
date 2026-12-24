// Baut die Pakete nach release/: node scripts/paket.mjs [win-x64 linux-x64 linux-arm64 mac-arm64 mac-x64]
// Die Prüfungen unter test/einbau/ packen mit --dist, --fassung und --nach ein Ersatzprogramm in mehreren Fassungen ein.
//
// Jedes Paket bringt seine Node-Laufzeit und die nativen Module mit. Alles Fremde kommt mit Prüfsumme: Node gegen einbau/laufzeit.json und die
// veröffentlichte Liste, die Module gegen package-lock.json. node-pty hat für Linux keine fertige Datei und wird in einem Container mit glibc 2.28
// übersetzt (docker nötig). WerkbankDienst.exe baut csc.exe, das es nur unter Windows gibt; anderswo nimmt der Lauf build/windows/WerkbankDienst.exe.
// Mit Zugang in der Umgebung sind die Programme für Windows und macOS signiert (paket/signieren.mjs).
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deb, TAR, targz, zip } from './paket/archiv.mjs';
import { signed } from './paket/signieren.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const version = option('fassung') ?? JSON.parse(fs.readFileSync('package.json', 'utf8')).version, lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages, node = JSON.parse(fs.readFileSync('einbau/laufzeit.json', 'utf8'));
const core = path.resolve(process.env.WERKBANK_QUELLE ?? '../werkbank');
const NAME = 'werkbank-dienst', STORE = 'build/lager', OUT = option('nach') ?? 'release', GLIBC = '2.28';

const TARGETS = {
  'win-x64': { os: 'win32', cpu: 'x64', needs: 'Windows 10 x64' },
  'linux-x64': { os: 'linux', cpu: 'x64', needs: `Linux x86_64, glibc >= ${GLIBC}`, deb: 'amd64', image: 'quay.io/pypa/manylinux_2_28_x86_64', docker: 'linux/amd64' },
  'linux-arm64': { os: 'linux', cpu: 'arm64', needs: `Linux aarch64, glibc >= ${GLIBC}`, deb: 'arm64', image: 'quay.io/pypa/manylinux_2_28_aarch64', docker: 'linux/arm64' },
  'mac-arm64': { os: 'darwin', cpu: 'arm64', needs: 'macOS 13.5, Apple silicon' },
  'mac-x64': { os: 'darwin', cpu: 'x64', needs: 'macOS 13.5, Intel' },
};
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--')), targets = wanted.length ? wanted : Object.keys(TARGETS);
for (const t of targets) if (!TARGETS[t]) fail(`Unbekanntes Ziel ${t}. Es gibt: ${Object.keys(TARGETS).join(', ')}`);
function fail(text) { console.error(text); process.exit(1); }

/** Gleicher Stand, gleiches Paket: Die Zeit in den Archiven ist die des letzten Commits. */
const mtime = Number(process.env.SOURCE_DATE_EPOCH ?? run('git', ['log', '-1', '--format=%ct']).trim());
function run(file, args, o = {}) {
  const r = spawnSync(file, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...o });
  if (r.status) fail(`${file} ${args[0]}: ${r.error?.message ?? (r.stderr || r.stdout || r.status)}`);
  return r.stdout;
}

/* ---------------------------------------------------------------- Fremdes holen */

async function fetchChecked(url, file, algorithm, expected) {
  const sum = (b) => createHash(algorithm).update(b).digest(algorithm === 'sha256' ? 'hex' : 'base64');
  fs.mkdirSync(STORE, { recursive: true });
  const at = path.join(STORE, file);
  if (fs.existsSync(at) && sum(fs.readFileSync(at)) === expected) return at;
  const r = await fetch(url);
  if (!r.ok) fail(`${url}: ${r.status}`);
  const data = Buffer.from(await r.arrayBuffer());
  if (sum(data) !== expected) fail(`Die Prüfsumme von ${url} stimmt nicht. Das Paket wird nicht gebaut.`);
  fs.writeFileSync(at, data);
  return at;
}
let list;
/** Beides muss stimmen: was wir einmal festgehalten haben und was nodejs.org heute nennt */
async function runtime(file) {
  const base = `https://nodejs.org/dist/v${node.version}/`, expected = node.sha256[file];
  list ??= await (await fetch(`${base}SHASUMS256.txt`)).text();
  if (!expected || !list.split('\n').some((l) => l.trim() === `${expected}  ${file}`)) fail(`${file} steht nicht mit derselben Prüfsumme in der Liste von Node ${node.version}.`);
  return fetchChecked(base + file, file.replace('/', '-'), 'sha256', expected);
}
/** Entpackt in einen eigenen, leeren Ordner */
function unpack(archive, only = []) {
  const dir = path.join(STORE, path.basename(archive).replace(/\.(tar\.gz|tgz|zip)$/, ''));
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  run(TAR, ['-xf', archive, '-C', dir, '--strip-components=1', ...only]);
  return dir;
}
const modules = new Map();
async function npm(name) {
  const p = lock[`node_modules/${name}`];
  if (!p?.resolved || !p.integrity?.startsWith('sha512-')) fail(`${name} steht nicht in package-lock.json.`);
  if (!modules.has(name)) modules.set(name, unpack(await fetchChecked(p.resolved, `${name.replace(/[@/]/g, '_')}-${p.version}.tgz`, 'sha512', p.integrity.slice(7))));
  return modules.get(name);
}

/* ---------------------------------------------------------------- Selbst gebautes */

/** node-pty für Linux: eine Quelldatei, nur N-API, darum ohne node-gyp. libstdc++ steckt darin, glibc 2.28 gibt der Container vor. */
async function ptyFor(name, t, headers) {
  const src = await npm('node-pty'), api = await npm('node-addon-api'), out = path.resolve('build', 'pty', name), stamp = createHash('sha256').update(JSON.stringify([lock['node_modules/node-pty'].integrity, node.version, t.image, BUILD])).digest('hex');
  if (fs.existsSync(path.join(out, 'pty.node')) && fs.existsSync(path.join(out, 'stand')) && fs.readFileSync(path.join(out, 'stand'), 'utf8') === stamp) return path.join(out, 'pty.node');
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  const mount = (dir, at, ro = ':ro') => ['-v', `${path.resolve(dir)}:${at}${ro}`];
  run('docker', ['run', '--rm', '--platform', t.docker, ...mount(src, '/quelle'), ...mount(api, '/api'), ...mount(path.join(headers, 'include/node'), '/node'), ...mount(out, '/aus', ''), t.image, 'sh', '-euc', BUILD]);
  // Zeigt ein Symbol auf eine neuere glibc, startete das Modul auf älteren Systemen nicht, und das erst beim Benutzer
  const newest = fs.readFileSync(path.join(out, 'glibc'), 'utf8').trim();
  if (!newest || newest.localeCompare(GLIBC, 'en', { numeric: true }) > 0) fail(`node-pty für ${name} verlangt glibc ${newest || '?'}.`);
  fs.writeFileSync(path.join(out, 'stand'), stamp);
  return path.join(out, 'pty.node');
}
const BUILD = `g++ -shared -fPIC -O2 -std=c++20 -Wall -D_FORTIFY_SOURCE=2 -D_GLIBCXX_USE_CXX11_ABI=1 -DNODE_GYP_MODULE_NAME=pty -DUSING_UV_SHARED=1 -DUSING_V8_SHARED=1 -DV8_DEPRECATION_WARNINGS=1 -DNAPI_DISABLE_CPP_EXCEPTIONS \
  -static-libstdc++ -static-libgcc -Wl,-z,relro,-z,now -Wl,--as-needed -I/node -I/api /quelle/src/unix/pty.cc -lutil -o /aus/pty.node
strip --strip-unneeded /aus/pty.node
objdump -T /aus/pty.node | grep -o 'GLIBC_[0-9.]*' | sed s/GLIBC_// | sort -V | tail -1 > /aus/glibc
chown -R ${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0} /aus`;

/** Das Dienstprogramm für Windows, mit dem Compiler, den Windows selbst mitbringt */
function windowsHelper() {
  const out = path.resolve('build/windows/WerkbankDienst.exe');
  if (process.platform !== 'win32') return fs.existsSync(out) ? out : fail('build/windows/WerkbankDienst.exe fehlt. Es entsteht nur unter Windows: node scripts/paket.mjs win-x64');
  const csc = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const info = path.resolve('build/windows/Fassung.cs');
  const source = fs.readFileSync('einbau/windows/WerkbankDienst.cs', 'utf8').replace(/\r\n/g, '\n'), stamp = createHash('sha256').update(source).digest('hex').slice(0, 16);
  fs.writeFileSync(info, `[assembly: System.Reflection.AssemblyInformationalVersion("${stamp}")]\n[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${version}.0")]\n`);
  run(csc, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/warn:4', '/warnaserror+', '/codepage:65001', `/out:${out}`, '/r:System.ServiceProcess.dll', '/r:System.Web.Extensions.dll',
    ...['de', 'en'].map((l) => `/res:${path.resolve(`einbau/texte/${l}.json`)},${l}.json`), path.resolve('einbau/windows/WerkbankDienst.cs'), info]);
  return out;
}

const given = option('dist');
async function programFiles() {
  if (!given) run(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
  await build({ entryPoints: ['einbau/installieren.ts'], outfile: 'build/installieren.js', bundle: true, platform: 'node', target: 'node22', format: 'cjs', legalComments: 'none', external: ['koffi', 'node-pty', 'electron'], alias: { werkbank: core }, nodePaths: [path.join(root, 'node_modules')], logLevel: 'warning' });
  const dist = given ?? 'dist';
  return [...fs.readdirSync(dist).filter((f) => !f.endsWith('.map')).map((f) => file(`dist/${f}`, path.join(dist, f))), file('dist/installieren.js', 'build/installieren.js')];
}

/* ---------------------------------------------------------------- Inhalt */

const file = (to, from, mode = 0o644) => ({ path: to, mode, data: fs.readFileSync(from) });
const text = (to, s, mode = 0o644) => ({ path: to, mode, data: Buffer.from(s) });
/** Was in ein Terminal geschrieben ist, muss dort auch lesbar sein: cmd und Windows PowerShell brauchen CRLF, PowerShell 5 für Umlaute ein BOM */
const script = (to, name) => {
  const s = fs.readFileSync(`einbau/pakete/${name}`, 'utf8').replace(/\r\n/g, '\n');
  return /\.(ps1|cmd)$/.test(name) ? text(to, (name.endsWith('.ps1') ? '\ufeff' : '') + s.replace(/\n/g, '\r\n')) : text(to, s, 0o755);
};
function tree(to, dir, keep = () => true) {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).filter((f) => keep(path.relative(dir, f).replaceAll('\\', '/')))
    .map((f) => file(`${to}/${path.relative(dir, f).replaceAll('\\', '/')}`, f));
}

/** Lizenzen von allem, was im Paket steckt. Die in dist/ eingebauten Bibliotheken nennt der Bericht von esbuild. */
async function licences(nodeLicence, win, linux) {
  const meta = JSON.parse(fs.readFileSync('build/meta.json', 'utf8')), names = new Set();
  for (const out of Object.values(meta.outputs)) for (const [f, { bytesInOutput }] of Object.entries(out.inputs)) { const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f); if (m && bytesInOutput) names.add(m[1]); }
  const parts = [`Werkbank ${version}\n\n${fs.readFileSync('LICENSE', 'utf8').trim()}`, `Node.js ${node.version}\n\n${nodeLicence.trim()}`];
  // deep: @jsquash hat für jedes eingebaute Programm (MozJPEG, libwebp, …) einen eigenen Text im Unterordner
  const add = (name, dir, v, deep = false) => {
    const found = fs.readdirSync(dir, { recursive: deep }).filter((f) => /^(licen[cs]e|copying|notice)/i.test(path.basename(f)) && !/node_modules/.test(f)).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim());
    if (!found.length) fail(`${name} hat keine Lizenzdatei.`);
    parts.push(`${name} ${v}\n\n${found.join('\n\n')}`);
  };
  for (const n of [...names].sort()) add(n, path.join('node_modules', n), JSON.parse(fs.readFileSync(path.join('node_modules', n, 'package.json'), 'utf8')).version, true);
  add('node-pty', await npm('node-pty'), lock['node_modules/node-pty'].version);
  add('koffi', await npm('koffi'), lock['node_modules/koffi'].version);
  // Für Linux wird node-pty hier übersetzt, seine Kopfdateien stecken dann mit im Programm
  if (linux) add('node-addon-api (in node-pty)', await npm('node-addon-api'), lock['node_modules/node-addon-api'].version);
  if (win) parts.push(`winpty (in node-pty)\n\n${fs.readFileSync(path.join(await npm('node-pty'), 'deps/winpty/LICENSE'), 'utf8').trim()}`, `Windows Terminal: conpty.dll, OpenConsole.exe (in node-pty)\n\n${fs.readFileSync('lizenzen/windows-terminal.txt', 'utf8').trim()}`);
  return parts.map((p) => p + '\n').join(`\n${'='.repeat(100)}\n\n`);
}

async function contents(name, t, program) {
  const win = t.os === 'win32', sys = `${t.os}-${t.cpu}`, out = [...program];
  // Nicht das ganze Archiv: Darin stecken Verknüpfungen (bin/npm), und die darf unter Windows ein gewöhnliches Konto nicht anlegen
  const release = `node-v${node.version}-${win ? 'linux' : t.os}-${t.cpu}`, needed = ['LICENSE', ...(win ? [] : ['bin/node']), ...(t.os === 'linux' ? ['include/node'] : [])];
  const archive = unpack(await runtime(`${release}.tar.gz`), needed.map((f) => `${release}/${f}`));
  if (win) out.push(file('node/node.exe', await runtime('win-x64/node.exe'))); else out.push(file('node/bin/node', path.join(archive, 'bin/node'), 0o755));

  const pty = await npm('node-pty'), ready = path.join(pty, 'prebuilds', sys);
  out.push(...tree('node_modules/node-pty', pty, (f) => f === 'package.json' || (/^lib\/.*\.js$/.test(f) && !/test/i.test(f))));
  if (t.os === 'linux') out.push(file(`node_modules/node-pty/prebuilds/${sys}/pty.node`, await ptyFor(name, t, archive)));
  else out.push(...tree(`node_modules/node-pty/prebuilds/${sys}`, ready, (f) => !f.endsWith('.pdb')).map((e) => (e.path.endsWith('spawn-helper') ? { ...e, mode: 0o755 } : e)));
  out.push(...tree('node_modules/koffi', await npm('koffi'), (f) => f === 'package.json' || /^(src\/koffi\/(src\/)?)?[a-z]+\.cjs$/.test(f) && f !== 'cnoke.cjs'));
  out.push(...tree(`node_modules/@koromix/koffi-${sys}`, await npm(`@koromix/koffi-${sys}`), (f) => /^(package\.json|index\.js)$/.test(f) || f === `${t.os}_${t.cpu}/koffi.node`));

  if (win) out.push(script('bin/werkbank.cmd', 'werkbank.cmd'), script('install.ps1', 'install.ps1'), script('uninstall.ps1', 'uninstall.ps1'), file('einbau/windows/WerkbankDienst.exe', windowsHelper()));
  else out.push(script('bin/werkbank', 'werkbank'), script('install.sh', 'install.sh'), script('uninstall.sh', 'uninstall.sh'), text('SYSTEM', t.needs + '\n'));
  out.push(text('VERSION', version + '\n'), text('LIZENZEN.txt', (await licences(fs.readFileSync(path.join(archive, 'LICENSE'), 'utf8'), win, t.os === 'linux')).replace(/\r?\n/g, win ? '\r\n' : '\n')));
  // Nur was hier steht, fassen Installation und Deinstallation später an (einbau/ordner.ts)
  out.push(text('INHALT', `${NAME} ${version}\n${out.map((e) => e.path).sort().join('\n')}\n`));
  return out;
}

/** Sortiert und mit allen Ordnern davor, denn tar legt sie sonst mit den Rechten dessen an, der entpackt */
function complete(entries, base) {
  const dirs = new Set();
  for (const e of entries) for (let d = path.posix.dirname(base + e.path); d !== '.'; d = path.posix.dirname(d)) dirs.add(d);
  return [...[...dirs].map((d) => ({ path: d, mode: 0o755 })), ...entries.map((e) => ({ ...e, path: base + e.path }))].sort((a, b) => (a.path < b.path ? -1 : 1));
}
/** /usr/lib/werkbank-dienst und der Befehl in /usr/bin. Einrichten und entfernen übernehmen apt und `werkbank service`, darum ohne install.sh. */
function debian(entries, arch) {
  const files = entries.filter((e) => !/^((un)?install\.sh|SYSTEM|INHALT|LIZENZEN\.txt|dist\/installieren\.js)$/.test(e.path)).map((e) => ({ ...e, path: `usr/lib/${NAME}/${e.path}` }));
  files.push({ path: 'usr/bin/werkbank', mode: 0o777, link: `../lib/${NAME}/bin/werkbank` }, { ...entries.find((e) => e.path === 'LIZENZEN.txt'), path: `usr/share/doc/${NAME}/copyright` });
  const all = complete(files, ''), size = Math.ceil(all.reduce((a, e) => a + (e.data?.length ?? 0), 0) / 1024);
  const control = `Package: ${NAME}\nVersion: ${version}\nArchitecture: ${arch}\nMaintainer: IT-Trail GmbH\nInstalled-Size: ${size}\nDepends: libc6 (>= ${GLIBC}), libstdc++6\nRecommends: git\nSection: devel\nPriority: optional\nDescription: Werkbank ohne Fenster: Claude-Sitzungen dieses Rechners für gekoppelte Geräte\n Bietet Claude-Code-Sitzungen, Projekte und Terminals dieses Rechners einer\n Werkbank auf einem anderen PC oder der App am Handy an.\n .\n Einrichten: werkbank service install, verbinden: werkbank pair\n`;
  const common = fs.readFileSync('einbau/pakete/deb/gemeinsam.sh', 'utf8');
  const scripts = ['preinst', 'postinst', 'prerm'].map((n) => ({ path: n, mode: 0o755, data: Buffer.from(`${common}\n${fs.readFileSync(`einbau/pakete/deb/${n}`, 'utf8')}`.replace(/\r\n/g, '\n')) }));
  return deb([{ path: 'control', mode: 0o644, data: Buffer.from(control) }, ...scripts].map((e) => ({ ...e, path: `./${e.path}` })), all.map((e) => ({ ...e, path: `./${e.path}` })), mtime);
}

const program = await programFiles();
fs.mkdirSync(OUT, { recursive: true });
for (const name of targets) {
  const t = TARGETS[name], base = `${NAME}-${version}-${name}`, files = [];
  let entries = await contents(name, t, program);
  // Vor dem Packen, denn die Signatur ändert die Datei. Das Ersatzprogramm der Prüfungen bleibt unsigniert, es kostete nur Kontingent
  if (!given) try { entries = signed(t.os, entries, base); } catch (e) { fail(e.message); }
  const all = complete(entries, `${base}/`);
  files.push([`${base}.${t.os === 'win32' ? 'zip' : 'tar.gz'}`, t.os === 'win32' ? zip(all, mtime) : targz(all, mtime)]);
  if (t.deb) files.push([`${NAME}_${version}_${t.deb}.deb`, debian(entries, t.deb)]);
  for (const [f, data] of files) { fs.writeFileSync(path.join(OUT, f), data); console.log(`${f}  ${(data.length / 1048576).toFixed(1)} MB`); }
}
// Über alles, was zu dieser Fassung in release/ liegt: Windows entsteht auf einem anderen Rechner als der Rest
const done = fs.readdirSync(OUT).filter((f) => f.startsWith(NAME) && f.includes(version)).sort().map((f) => { const data = fs.readFileSync(path.join(OUT, f)); return { file: f, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }; });
fs.writeFileSync(path.join(OUT, 'SHA256SUMS'), done.map((d) => `${d.sha256}  ${d.file}\n`).join(''));
// Dasselbe mit Größe und Voraussetzung, für die Seite mit den Downloads
const system = (f) => Object.entries(TARGETS).find(([n, t]) => f.includes(`-${n}.`) || (t.deb && f.endsWith(`_${t.deb}.deb`)));
fs.writeFileSync(path.join(OUT, 'pakete.json'), JSON.stringify({ version, packages: done.map((d) => ({ ...d, system: system(d.file)?.[0], needs: system(d.file)?.[1].needs })) }, null, 2) + '\n');

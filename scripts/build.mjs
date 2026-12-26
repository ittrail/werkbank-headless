// Baut Dienst und Befehlszeile nach dist/ (esbuild). Der Kern kommt aus dem Repo werkbank daneben, WERKBANK_QUELLE zeigt notfalls woandershin.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const core = path.resolve(process.env.WERKBANK_QUELLE ?? '../werkbank'), { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (!fs.existsSync(path.join(core, 'src/kern/kern.ts'))) { console.error(`Kein Kern in ${core}. Dort muss das Repo werkbank liegen, oder WERKBANK_QUELLE zeigt darauf.`); process.exit(1); }

const common = {
  bundle: true, platform: 'node', target: 'node22', logLevel: 'warning', external: ['node-pty', 'koffi', 'electron'],
  alias: { werkbank: core }, nodePaths: [path.join(root, 'node_modules')], // die Quellen von werkbank finden ws hier
  loader: { '.wasm': 'binary' }, define: { __VERSION__: JSON.stringify(version) },
  tsconfigRaw: {}, // die Pfade dort gelten nur dem Compiler, sie zeigen auf Typen
};
if (process.argv.includes('--tests')) {
  // --tests [Name …]
  const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  fs.rmSync('dist-test', { recursive: true, force: true });
  const files = fs.readdirSync('test').filter((f) => f.endsWith('.test.ts') && (!only.length || only.some((o) => f.startsWith(o)))).map((f) => 'test/' + f);
  // Dienst und Befehlszeile liegen dabei, damit ein Test sie als eigene Prozesse starten kann
  const threads = { werkbank: 'src/cli/main.ts', dienst: 'src/dienst.ts', sperre: 'src/sperre.ts', 'vorschau-thread': 'src/vorschau-thread.ts', indexer: path.join(core, 'src/kern/indexer.ts'), zaehler: path.join(core, 'src/kern/zaehler.ts'), 'terminal-host': path.join(core, 'src/kern/terminal-host.ts') };
  if (!only.length) files.push('test/gegenstelle.ts');
  await build({ ...common, sourcemap: 'inline', entryPoints: files, outdir: 'dist-test', format: 'cjs', outExtension: { '.js': '.cjs' } });
  await build({ ...common, entryPoints: threads, outdir: 'dist-test', format: 'cjs' });
} else {
  fs.rmSync('dist', { recursive: true, force: true });
  const { metafile } = await build({
    ...common, format: 'cjs', outdir: 'dist', legalComments: 'none', metafile: true,
    entryPoints: {
      werkbank: 'src/cli/main.ts', dienst: 'src/dienst.ts', 'vorschau-thread': 'src/vorschau-thread.ts',
      indexer: path.join(core, 'src/kern/indexer.ts'), zaehler: path.join(core, 'src/kern/zaehler.ts'), 'terminal-host': path.join(core, 'src/kern/terminal-host.ts'),
    },
  });
  // Welche Bibliotheken in dist/ stecken: Daraus sammelt scripts/paket die Lizenzen ein
  fs.mkdirSync('build', { recursive: true });
  fs.writeFileSync('build/meta.json', JSON.stringify(metafile));
  if (process.platform !== 'win32') fs.chmodSync('dist/werkbank.js', 0o755);
}

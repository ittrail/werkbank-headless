// Baut das Ersatzprogramm so, wie scripts/build.mjs das echte baut: node test/einbau/ersatz.mjs <Zielordner> <Fassung> [kaputt]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const [out, version, broken] = process.argv.slice(2), core = path.resolve(process.env.WERKBANK_QUELLE ?? '../werkbank');
const r = await build({
  entryPoints: { werkbank: 'test/einbau/ersatz.ts', 'terminal-host': path.join(core, 'src/kern/terminal-host.ts') }, outdir: out, bundle: true, platform: 'node', target: 'node22', format: 'cjs', metafile: true, external: ['koffi', 'node-pty', 'electron'],
  alias: { werkbank: core }, nodePaths: [path.resolve('node_modules')], define: { __FASSUNG__: JSON.stringify(version) }, logLevel: 'warning',
  // „kaputt“ startet, sagt seine Fassung, und scheitert erst als Dienst: Daran zeigt sich, ob eine Aktualisierung zurückfindet
  ...(broken ? { banner: { js: "if (process.argv[2] === 'run') process.exit(1);" } } : {}),
});
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/meta.json', JSON.stringify(r.metafile));

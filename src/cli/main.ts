/** Einstieg der Befehlszeile (dist/werkbank.js) */
import { Fehler } from '../fehler';
import { dataDir } from '../pfade';
import { trouble } from '../stoerung';
import { sag } from '../texte';
import { main } from './aufruf';
import { fail } from './ausgabe';
import { closeKeys } from './term';

// `werkbank projects | head` schließt die Leitung vor dem Ende: kein Fehler
process.stdout.on('error', (e: NodeJS.ErrnoException) => { if (e.code === 'EPIPE') process.exit(0); });
void main(process.argv.slice(2)).catch((e: unknown) => {
  closeKeys();
  if (e instanceof Fehler) { fail(e); return e.exit; }
  const x = trouble(e, dataDir());
  if (x) { fail(new Fehler(sag('err.file', { file: x.file }), x.what)); return 1; }
  process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`);
  return 1;
}).then((code) => {
  closeKeys();
  process.exitCode = code;
  setTimeout(() => process.exit(code), 200).unref(); // falls noch etwas offen ist, das niemanden mehr betrifft
});

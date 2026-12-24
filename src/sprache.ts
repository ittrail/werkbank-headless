/** Welche Sprache dieses System spricht. Dienst und Befehlszeile fragen beide hier. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pickLang, setLang, type Lang } from 'werkbank/src/shared/i18n';
import { filesIn } from './pfade';

/** „de_AT.UTF-8“ → „de-AT“; C und POSIX sagen nichts über den Menschen */
const tag = (s: string): string => { const x = s.split(/[.@]/)[0].replace('_', '-'); return /^(c|posix)?$/i.test(x) ? '' : x; };
/** Beste zuerst, wie navigator.languages */
export function languages(env = process.env): string[] {
  const said = [env.LC_ALL || env.LC_MESSAGES || env.LANG || ''].map(tag).filter(Boolean), list = said.length ? (env.LANGUAGE ?? '').split(':').map(tag).filter(Boolean) : [];
  if (!said.length && process.platform === 'darwin') try {
    // Ein von launchd gestarteter Dienst bekommt keine Sprache mit; die Einstellung des Menschen steht hier
    said.push(...[...execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).matchAll(/"?([a-z]{2,3}(?:-[A-Za-z0-9]+)*)"?/g)].map((m) => m[1]));
  } catch { /* dann eben die von Node */ }
  return [...new Set([...list, ...said, Intl.DateTimeFormat().resolvedOptions().locale])];
}
/** Die im Dienst eingestellte Sprache; 'auto', wenn noch keine gewählt ist */
export function chosenLanguage(dir: string): string { try { return String(JSON.parse(fs.readFileSync(filesIn(dir).db, 'utf8')).settings?.language ?? 'auto'); } catch { return 'auto'; } }
export function useLanguage(wish: string): Lang { const system = languages(), l = pickLang(wish, system); setLang(l, system); return l; }

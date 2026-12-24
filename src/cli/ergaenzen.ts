/**
 * Vervollständigung für bash, zsh, fish und PowerShell. Die Shells fragen `werkbank __complete --cur=<angefangenes Wort> <Wörter davor …>`; was passt, entscheidet
 * nur dieser Code. So kennt jede Shell auch die Namen der Verbindungen und Projekte, und ein neuer Befehl braucht nirgends sonst einen Eintrag.
 */
import type { PeerInfo } from 'werkbank/src/shared/types';
import type { Projekt } from '../dienst';
import { t } from '../texte';
import { all, flagsOf, type Befehl } from './aufruf';
import { SETTINGS, withLine } from './befehle';
import { shortId, stateOf, twin } from './freigabe';
import { safe } from './term';

export const SHELLS = ['bash', 'zsh', 'fish', 'powershell'] as const;

/** Je Zeile ein Vorschlag und, nach einem Tabulator, was er tut. Nichts = die Shell bietet Dateien an */
export async function complete(argv: string[]): Promise<string[]> {
  const cur = (argv[0] ?? '').replace(/^--cur=/, ''), before = argv.slice(1), line = (a: string, about = ''): string => `${a}\t${about}`;
  const fits = (l: string[]): string[] => l.filter((x) => x.toLowerCase().startsWith(cur.toLowerCase()));
  let c: Befehl | undefined, args = 0;
  for (let i = 0; i < before.length; i++) {
    const w = before[i], f = /^-/.test(w) ? flagsOf(c).find((x) => w === `--${x.name}` || w === `-${x.short}`) : undefined;
    if (f?.value) {
      if (i < before.length - 1) { i++; continue; }
      return fits(f.name === 'projects' ? [line('all', t('share.all')), ...(c?.name === 'pair' ? [] : [line('none', t('share.none'))]), ...await names('projects')] : (f.values ?? []).map((v) => line(v)));
    }
    if (/^-/.test(w)) continue;
    const next = !c ? all().find((x) => x.name === w) : c.subs?.find((x) => x.name === w);
    if (next) c = next; else args++;
  }
  if (cur.startsWith('-')) return fits(flagsOf(c).map((f) => line(`--${f.name}`, t(f.about))));
  if (!c) return fits(all().map((x) => line(x.name, t(x.about))));
  if (c.subs) return fits(c.subs.map((x) => line(x.name, t(x.about))));
  if (args || !c.words) return c.name === 'config' && args === 1 ? fits({ connections: ['on', 'off'], language: ['auto', 'de', 'en'] }[before[before.length - 1]]?.map((x) => line(x)) ?? []) : [];
  return fits(Array.isArray(c.words) ? c.words.map((x) => line(x)) : c.words === 'settings' ? SETTINGS.map((x) => line(x.key)) : await names(c.words));
}
const names = async (what: 'peers' | 'projects' | 'hidden'): Promise<string[]> => {
  try {
    return await withLine(async (l) => {
      if (what !== 'peers') return (await l.ask<Projekt[]>('projects')).filter((p) => p.hidden === (what === 'hidden')).map((x) => `${safe(x.name)}\t`);
      const list = await l.ask<PeerInfo[]>('peers'); return list.map((p) => (twin(p, list) ? `${shortId(p, list)}\t${safe(p.name)}, ${stateOf(p)}` : `${safe(p.name)}\t`));
    });
  } catch { return []; /* Dienst läuft nicht */ }
};

export const script = (shell: string): string | undefined => (SCRIPTS as Record<string, string>)[shell];
const SCRIPTS: Record<(typeof SHELLS)[number], string> = {
  bash: `_werkbank() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" word about
  cur="\${cur//[\\"\\'\\\\]/}"
  COMPREPLY=()
  while IFS=$'\\t' read -r word about; do
    [ -n "$word" ] && COMPREPLY+=("$(printf '%q' "$word")")
  done < <(werkbank __complete "--cur=$cur" "\${COMP_WORDS[@]:1:COMP_CWORD-1}" 2>/dev/null)
}
complete -o default -F _werkbank werkbank
`,
  zsh: `#compdef werkbank
_werkbank() {
  local -a found
  local line
  while IFS= read -r line; do
    found+=("\${\${line%%$'\\t'*}//:/\\\\:}:\${line#*$'\\t'}")
  done < <(werkbank __complete "--cur=\${(Q)words[CURRENT]}" "\${(@Q)words[2,CURRENT-1]}" 2>/dev/null)
  if (( \${#found} )); then _describe -t werkbank werkbank found; else _files; fi
}
if [ "\${funcstack[1]}" = "_werkbank" ]; then _werkbank "$@"; else compdef _werkbank werkbank; fi
`,
  fish: `function __werkbank_complete
    set -l before (commandline -opc)
    set -e before[1]
    set -l cur (commandline -ct)
    werkbank __complete "--cur=$cur" $before 2>/dev/null
end
complete -c werkbank -f -a '(__werkbank_complete)'
complete -c werkbank -n '__fish_seen_subcommand_from add' -F
`,
  powershell: `Register-ArgumentCompleter -Native -CommandName werkbank -ScriptBlock {
    param($word, $ast, $cursor)
    $before = @($ast.CommandElements | Select-Object -Skip 1 | Where-Object { $_.Extent.EndOffset -lt $cursor } | ForEach-Object { $_.Extent.Text.Trim('"', "'") })
    $cur = $word.Trim('"', "'")
    & werkbank __complete "--cur=$cur" @before 2>$null | ForEach-Object {
        $value, $about = $_ -split "\`t", 2
        $text = if ($value -match '[^\\w.-]') { "'" + $value.Replace("'", "''") + "'" } else { $value }
        if (-not $about) { $about = $value }
        [System.Management.Automation.CompletionResult]::new($text, $value, 'ParameterValue', $about)
    }
}
`,
};

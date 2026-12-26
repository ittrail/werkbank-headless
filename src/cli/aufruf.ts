/** Liest Aufruf und Schalter, zeigt Hilfe und ruft den Befehl. Die Tabelle unten ist die einzige Liste der Befehle, auch für die Vervollständigung. */
import path from 'node:path';
import { Fehler } from '../fehler';
import { dataDir } from '../pfade';
import { chosenLanguage, useLanguage } from '../sprache';
import { sag, t, type Key } from '../texte';
import { data, lines, say } from './ausgabe';
import * as b from './befehle';
import { complete, script, SHELLS } from './ergaenzen';
import { invite, join } from './koppeln';
import { service, serviceCheck, type ServiceCommand } from './service';
import { bold, dim, g, io, measure, red, setupIo, wrap } from './term';

declare const __VERSION__: string;

export interface Flag { name: string; short?: string; /** Name des Werts in der Hilfe; ohne ist es ein Schalter */ value?: Key; values?: string[]; about: Key; only?: NodeJS.Platform[] }
export interface Aufruf { args: string[]; flag(name: string): string | undefined; has(name: string): boolean }
export interface Befehl {
  name: string; about: Key; long?: Key; args?: Key; /** Mindestens und höchstens so viele Argumente */ count: [number, number]; flags?: Flag[]; json?: boolean; examples?: string[];
  /** Was an der ersten Stelle stehen kann, für die Vervollständigung */
  words?: 'peers' | 'projects' | 'hidden' | 'settings' | string[]; subs?: Befehl[]; /** Alles nach dem ersten Argument ist ein Wert, auch wenn es mit - beginnt */ verbatim?: boolean;
  run?(a: Aufruf): Promise<number> | number;
}

const YES: Flag = { name: 'yes', short: 'y', about: 'flag.yes' };
const PROJECTS: Flag = { name: 'projects', value: 'flag.projectsValue', about: 'flag.projects' }, LEVEL: Flag = { name: 'level', value: 'flag.levelValue', values: ['view', 'work'], about: 'flag.level' };
const LIMITS: Flag = { name: 'limits', value: 'flag.limitsValue', values: ['on', 'off'], about: 'flag.limits' };
const NONE_TOO: Flag = { ...PROJECTS, about: 'flag.projectsNone' };
const shareFlags = (a: Aufruf) => ({ projects: a.flag('projects'), level: a.flag('level'), limits: a.flag('limits'), qr: !a.has('no-qr') });
const serviceSub = (name: ServiceCommand, flags: Flag[] = []): Befehl => ({
  name, about: `help.service_${name}` as Key, count: [0, 0], json: true, flags, run: (a) => service(name, { system: a.has('system'), atLogon: a.has('at-logon'), yes: a.has('yes') }),
});

export const COMMANDS: { title: Key; list: Befehl[] }[] = [
  { title: 'help.groupConnect', list: [
    { name: 'pair', about: 'help.pair', long: 'help.pairLong', count: [0, 0], json: true, flags: [PROJECTS, LEVEL, LIMITS, { name: 'no-qr', about: 'flag.noQr' }], examples: ['werkbank pair', 'werkbank pair --projects all --level view'], run: (a) => b.withLine((l) => invite(l, shareFlags(a))) },
    { name: 'join', about: 'help.join', long: 'help.joinLong', args: 'args.link', count: [0, 1], json: true, flags: [NONE_TOO, LEVEL, LIMITS], examples: ['werkbank join', 'werkbank join --projects none'], run: (a) => {
      // Als Argument stand der Link kurz in der Prozessliste; so verschwindet er dort wieder, wo das System es zulässt
      if (a.args[0]) process.title = 'werkbank join';
      return b.withLine((l) => join(l, a.args[0], shareFlags(a)));
    } },
    { name: 'peers', about: 'help.peers', count: [0, 0], json: true, run: () => b.peers() },
    { name: 'share', about: 'help.share', long: 'help.shareLong', args: 'args.peer', count: [0, 1], json: true, words: 'peers', flags: [NONE_TOO, LEVEL, LIMITS], examples: ['werkbank share Laptop', 'werkbank share Laptop --projects all --level work', 'werkbank share Laptop --limits off'], run: (a) => b.share(a.args[0], shareFlags(a)) },
    { name: 'rename', about: 'help.rename', args: 'args.rename', count: [2, 2], json: true, words: 'peers', run: (a) => b.rename(a.args[0], a.args[1]) },
    { name: 'unpair', about: 'help.unpair', long: 'help.unpairLong', args: 'args.peer', count: [0, 1], json: true, words: 'peers', flags: [YES], run: (a) => b.unpair(a.args[0], a.has('yes')) },
  ] },
  { title: 'help.groupHere', list: [
    { name: 'status', about: 'help.status', count: [0, 0], json: true, run: () => b.status(__VERSION__) },
    { name: 'projects', about: 'help.projects', count: [0, 0], json: true, flags: [{ name: 'all', short: 'a', about: 'flag.all' }], run: (a) => b.projects(a.has('all')) },
    { name: 'project', about: 'help.project', count: [0, 0], subs: [
      { name: 'add', about: 'help.project_add', args: 'args.folder', count: [1, 1], json: true, flags: [{ name: 'name', value: 'flag.nameValue', about: 'flag.name' }], examples: ['werkbank project add ~/projekte/kasse --name Kasse'], run: (a) => b.projectAdd(a.args[0], a.flag('name')) },
      { name: 'hide', about: 'help.project_hide', args: 'args.project', count: [1, 1], json: true, words: 'projects', run: (a) => b.projectHide(a.args[0], true) },
      { name: 'show', about: 'help.project_show', args: 'args.project', count: [1, 1], json: true, words: 'hidden', run: (a) => b.projectHide(a.args[0], false) },
    ] },
    { name: 'config', about: 'help.config', long: 'help.configLong', args: 'args.setting', count: [0, 100], json: true, words: 'settings', verbatim: true, flags: [{ name: 'reset', about: 'flag.reset' }], examples: ['werkbank config park-after 60', 'werkbank config project-folders ~/projekte ~/kunden', 'werkbank config connections off'], run: (a) => b.config(a.args[0], a.args.slice(1), a.has('reset')) },
  ] },
  { title: 'help.groupService', list: [
    { name: 'service', about: 'help.service', long: 'help.serviceLong', count: [0, 0], subs: [
      serviceSub('install', [{ name: 'system', about: 'flag.system', only: ['linux', 'darwin'] }, { name: 'at-logon', about: 'flag.atLogon', only: ['win32'] }, YES]),
      serviceSub('uninstall', [YES]), serviceSub('start'), serviceSub('stop', [YES]), serviceSub('restart', [YES]), serviceSub('status'),
    ] },
    { name: 'run', about: 'help.run', long: 'help.runLong', count: [0, 0], flags: [{ name: 'supervised', about: 'flag.supervised' }], run: (a) => foreground(a.has('supervised')) },
    { name: 'logs', about: 'help.logs', count: [0, 0], json: true, flags: [{ name: 'follow', short: 'f', about: 'flag.follow' }, { name: 'lines', short: 'n', value: 'flag.linesValue', about: 'flag.lines' }], run: (a) => {
      const n = a.flag('lines') ?? '50';
      if (!/^\d{1,6}$/.test(n)) throw new Fehler(sag('err.number', { flag: '--lines', value: n }), undefined, 2);
      return b.logs(a.has('follow'), Number(n));
    } },
    { name: 'doctor', about: 'help.doctor', count: [0, 0], json: true, run: () => b.doctor(serviceCheck, () => fromBundle(serviceBundle().examineHere())) },
    { name: 'version', about: 'help.version', count: [0, 0], json: true, run: () => { if (io.json) data({ version: __VERSION__, node: process.version, platform: `${process.platform}-${process.arch}` }); else say(`Werkbank ${__VERSION__}`); return 0; } },
    { name: 'completion', about: 'help.completion', long: 'help.completionLong', args: 'args.shell', count: [1, 1], words: [...SHELLS], examples: ['werkbank completion bash > ~/.local/share/bash-completion/completions/werkbank', 'werkbank completion zsh > ~/.zfunc/_werkbank', 'werkbank completion fish > ~/.config/fish/completions/werkbank.fish', 'werkbank completion powershell >> $PROFILE'], run: (a) => {
      const s = script(a.args[0]);
      if (!s) throw new Fehler(sag('err.shell', { shell: a.args[0], shells: SHELLS.join(', ') }), undefined, 2);
      process.stdout.write(s);
      return 0;
    } },
  ] },
];
const GLOBAL: Flag[] = [{ name: 'help', short: 'h', about: 'flag.help' }, { name: 'lang', value: 'flag.langValue', values: ['de', 'en'], about: 'flag.lang' }], JSON_FLAG: Flag = { name: 'json', about: 'flag.json' };
export const all = (): Befehl[] => COMMANDS.flatMap((x) => x.list);
export const flagsOf = (c?: Befehl): Flag[] => [...(c?.flags ?? []).filter((f) => !f.only || f.only.includes(process.platform)), ...(c?.json ? [JSON_FLAG] : []), ...GLOBAL];

/* ---------------------------------------------------------------- Vordergrund */

/** Der Dienst ist ein eigenes Bündel: Die Befehlszeile soll nicht jedes Mal den ganzen Kern laden */
const serviceBundle = (): typeof import('../dienst') => require(path.join(__dirname, 'dienst.js'));

/** Ein Fehler aus dem anderen Bündel ist dort dieselbe Klasse, hier aber eine fremde */
const fromBundle = <T>(p: Promise<T>): Promise<T> => p.catch((e: any) => { throw e?.what && 'exit' in e ? new Fehler(e.what, e.hint, NO_RETRY && e.exit === 4 ? 0 : e.exit) : e; });
/** launchd kennt „nicht noch einmal versuchen“ nur als Ausgang 0 */
const NO_RETRY = process.env.WERKBANK_AUFSICHT === 'launchd';

async function foreground(supervised: boolean): Promise<number> {
  const human = !!process.stdout.isTTY && !supervised, journal = !!process.env.JOURNAL_STREAM;
  process.stdout.on('error', () => {}); // journald oder das Terminal sind weg: kein Grund aufzuhören
  const line = (at: Date, level: string, text: string): string => `${dim(at.toTimeString().slice(0, 8))}  ${level === 'error' ? red(g('warn')) + ' ' : ''}${text}\n`;
  return fromBundle(serviceBundle().run({
    supervised, echo: human ? (l, x) => process.stdout.write(line(new Date(), l, x)) : journal ? (_l, x) => process.stdout.write(x + '\n') : undefined,
    ...(human ? { ready: (d) => {
      say(); say(t('run.hint')); say();
      let asked = 0;
      const quit = (): void => {
        const n = d.working();
        // Strg+C ist schnell gedrückt; was arbeitet, soll es nicht aus Versehen beenden
        if (n && Date.now() - asked > 5000) { asked = Date.now(); process.stdout.write(`\r${wrap(t('run.sure', { n })).join('\n')}\n`); return; }
        process.stdout.write('\r'); // über das ^C, das das Terminal hinschreibt
        d.stop();
      };
      process.on('SIGINT', quit).on('SIGTERM', d.stop).on('SIGHUP', d.stop);
      if (process.platform === 'win32') process.on('SIGBREAK', d.stop);
    } } : {}),
  }));
}

/* ---------------------------------------------------------------- Aufruf lesen */

const near = (a: string, b2: string): number => {
  let row = [...b2].map((_c, i) => i + 1);
  [...a].forEach((x, i) => { let left = i + 1, diag = i; row = [...b2].map((y, j) => { const n = Math.min(row[j] + 1, left + 1, diag + Number(x !== y)); diag = row[j]; left = n; return n; }); });
  return row[row.length - 1] ?? a.length;
};
const closest = (w: string, list: string[]): string | undefined => list.map((x) => ({ x, d: near(w, x) })).filter((x) => x.d <= Math.max(1, Math.floor(w.length / 3))).sort((p, q) => p.d - q.d)[0]?.x;
/** Ein eingefügter Link enthält das Geheimnis der Einladung. Keine Fehlermeldung wiederholt ihn, auch kein Bruchstück davon */
const brief = (s: string): string => s.replace(/[\w-]{24,}/g, '…'), isInvite = (s: string): boolean => /(?:\/koppeln|werkbank:)[^#]*(?:#|%23)/i.test(s);
const unknown = (word: string, list: string[], parent = ''): Fehler => { const c = closest(word, list); return new Fehler(sag('err.unknownCommand', { command: `${parent}${brief(word)}` }), c ? sag('err.didYouMean', { command: `werkbank ${parent}${c}` }) : sag('err.seeHelp'), 2); };

export interface Parsed { path: Befehl[]; args: string[]; flags: Map<string, string>; help: boolean }
export function parse(argv: string[]): Parsed {
  const p: Parsed = { path: [], args: [], flags: new Map(), help: false };
  let plain = false;
  if (argv.some(isInvite) && argv.find((a) => !a.startsWith('-')) !== 'join') throw new Fehler(sag('err.invite'), sag('err.inviteFix'), 2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], cur = p.path[p.path.length - 1];
    if (!plain && a === '--') { plain = true; continue; }
    if (!plain && /^-./.test(a) && !(cur?.verbatim && p.args.length > 0 && !flagsOf(cur).some((f) => `--${f.name}` === a.split('=')[0]))) {
      const [name, ...rest] = a.replace(/^--?/, '').split('='), long = a.startsWith('--'), f = flagsOf(cur).find((x) => (long ? x.name === name : x.short === name));
      if (!f) {
        if (!cur && (a === '--version' || a === '-V')) { p.path.push(all().find((c) => c.name === 'version')!); continue; }
        const c = long && closest(name, flagsOf(cur).map((x) => x.name));
        throw new Fehler(sag('err.unknownFlag', { flag: brief(a.split('=')[0]) }), c ? sag('err.didYouMean', { command: `--${c}` }) : sag('err.seeHelpOf', { command: ['werkbank', ...p.path.map((x) => x.name)].join(' ') }), 2);
      }
      let v = rest.length ? rest.join('=') : undefined;
      if (f.value && v === undefined) { v = argv[++i]; if (v === undefined || /^--/.test(v)) throw new Fehler(sag('err.flagValue', { flag: a, value: t(f.value) }), undefined, 2); }
      if (!f.value && v !== undefined) throw new Fehler(sag('err.flagNoValue', { flag: `--${f.name}` }), undefined, 2);
      if (f.values && !f.values.includes(v!)) throw new Fehler(sag('err.flagValues', { flag: `--${f.name}`, value: brief(v!), values: f.values.join(', ') }), undefined, 2);
      if (f.name === 'help') p.help = true;
      // Mehrfach genannte Projekte zählen zusammen; bei allem anderen gilt das Letzte
      p.flags.set(f.name, f.name === 'projects' && p.flags.has('projects') ? `${p.flags.get('projects')},${v}` : v ?? '');
      continue;
    }
    if (!cur) {
      if (a === 'help') { p.help = true; continue; }
      const c = all().find((x) => x.name === a);
      if (!c) throw unknown(a, all().map((x) => x.name));
      p.path.push(c);
    } else if (cur.subs) {
      const c = cur.subs.find((x) => x.name === a);
      if (!c) throw unknown(a, cur.subs.map((x) => x.name), `${cur.name} `);
      p.path.push(c);
    } else p.args.push(a);
  }
  return p;
}

/* ---------------------------------------------------------------- Hilfe */

export function overview(): void {
  say(t('help.intro')); say();
  const w = Math.max(...all().map((c) => c.name.length));
  for (const x of COMMANDS) { lines([bold(t(x.title))]); for (const c of x.list) lines(wrap(t(c.about), measure(), `  ${c.name.padEnd(w)}   `, ' '.repeat(w + 5)).map((l, i) => (i ? l : `  ${bold(c.name)}${l.slice(2 + c.name.length)}`))); say(); }
  say(t('help.more'));
}
export function helpFor(p: Befehl[]): void {
  const c = p[p.length - 1], name = ['werkbank', ...p.map((x) => x.name)].join(' ');
  lines([`${bold(name)}${c.subs ? ` <${c.subs.map((s) => s.name).join('|')}>` : c.args ? ` ${t(c.args)}` : ''}`, '']);
  say(t(c.about));
  if (c.long) { say(); say(t(c.long)); }
  if (c.subs) { say(); lines(wrapped(c.subs.map((s) => [`${s.name}${s.args ? ' ' + t(s.args) : ''}`, t(s.about)]))); }
  say(); lines([bold(t('help.flags'))]);
  lines(wrapped(flagsOf(c).map((f) => [`${f.short ? `-${f.short}, ` : ''}--${f.name}${f.value ? ` ${t(f.value)}` : ''}`, t(f.about)])));
  if (c.examples) { say(); lines([bold(t('help.examples'))]); for (const e of c.examples) lines([`  ${e}`]); }
}
/** Zwei Spalten; wo es eng ist, steht die Erklärung darunter */
function wrapped(list: [string, string][]): string[] {
  const w = Math.max(...list.map(([a]) => a.length)), narrow = w + 5 + 24 > measure();
  return list.flatMap(([a, x]) => (narrow ? [`  ${a}`, ...wrap(x, measure(), '      ')] : wrap(x, measure(), `  ${a.padEnd(w)}   `, ' '.repeat(w + 5))));
}

/* ---------------------------------------------------------------- Los */

export async function main(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), at = argv.findIndex((a) => a === '--lang' || a.startsWith('--lang=')), lang = at < 0 ? '' : argv[at].includes('=') ? argv[at].slice(7) : argv[at + 1] ?? '';
  // Sprache und Ausgang stehen vor allem anderen fest, damit auch ein falscher Aufruf in der richtigen Sprache gemeldet wird
  setupIo({ json }); useLanguage(/^(de|en)$/.test(lang) ? lang : chosenLanguage(dataDir()));
  if (argv[0] === '__complete') { for (const l of await complete(argv.slice(1))) process.stdout.write(l + '\n'); return 0; }
  const p = parse(argv), c = p.path[p.path.length - 1];
  if (!c) { overview(); return 0; }
  if (p.help) { helpFor(p.path); return 0; }
  if (!c.run) { helpFor(p.path); return 2; }
  const [min, max] = c.count, name = ['werkbank', ...p.path.map((x) => x.name)].join(' ');
  if (p.args.length < min || p.args.length > max) throw new Fehler(sag(p.args.length < min ? 'err.fewArgs' : 'err.manyArgs', { usage: `${name}${c.args ? ' ' + t(c.args) : ''}` }), sag('err.seeHelpOf', { command: name }), 2);
  return c.run({ args: p.args, flag: (n) => p.flags.get(n), has: (n) => p.flags.has(n) });
}

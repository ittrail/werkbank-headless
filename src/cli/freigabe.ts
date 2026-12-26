/** Freigaben: aus Schaltern lesen, erfragen und in Worte fassen. Einladen, Beitreten und Ändern benutzen dieselben Fragen wie die Desktop-App. */
import type { PeerInfo, ShareRule } from 'werkbank/src/shared/types';
import { showsLimits } from 'werkbank/src/shared/verbrauch';
import type { Projekt } from '../dienst';
import { Fehler } from '../fehler';
import { sag, t } from '../texte';
import { ago, argOf, when } from './ausgabe';
import { pick, select, type Choice } from './fragen';
import { interactive, safe } from './term';

/** Sucht nach dem, was ein Mensch tippt: ganzer Name, Kennung, sonst der Anfang, wenn er eindeutig ist */
export function find<T extends { id: string; name: string }>(what: string, list: T[], none: (w: string) => Fehler, many: (w: string, names: string, hits: T[]) => Fehler): T {
  const w = what.trim().toLowerCase(), hits = [list.filter((x) => x.id === what), list.filter((x) => x.name.toLowerCase() === w), list.filter((x) => x.name.toLowerCase().startsWith(w)), w.length >= 6 ? list.filter((x) => x.id.startsWith(w)) : []].find((h) => w && h.length) ?? [];
  if (hits.length === 1) return hits[0];
  throw hits.length ? many(what, hits.map((x) => safe(x.name)).join(', '), hits) : none(what);
}
/** Zwei Einträge mit demselben Namen gibt es im Alltag: dasselbe Handy nach einer Neuinstallation der App, zwei gleiche Geräte. Dann hilft nur die Kennung */
type Named = Pick<PeerInfo, 'id' | 'name'>;
export const twin = (p: Named, list: Named[]): boolean => list.some((x) => x.id !== p.id && x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
/** So viel von der Kennung, dass sie hier nur einen trifft. Weniger als sechs Zeichen nimmt find nicht an */
export function shortId(p: Named, list: Named[]): string { let n = 6; while (n < p.id.length && list.some((x) => x.id !== p.id && x.id.startsWith(p.id.slice(0, n)))) n++; return p.id.slice(0, n); }
export const labelOf = (p: Named, list: Named[]): string => safe(p.name) + (twin(p, list) ? ` (${shortId(p, list)})` : '');
/** Womit ein Befehl diese Verbindung sicher trifft */
export const argFor = (p: Named, list: Named[]): string => (twin(p, list) ? shortId(p, list) : argOf(p.name));
export const stateOf = (p: PeerInfo, on = true): string => (p.status === 'getrennt' ? t('peers.removed') : !on ? t('peers.paused') : p.status === 'verbunden' ? t('peers.on') : p.status === 'verbindet' ? t('peers.dialing') : p.status === 'versionen' ? t('peers.versions') : p.saidRemoved ? t('peers.saidRemoved') : silent(p) ? t('peers.silent') : t('peers.offlineSince', { when: when(p.lastSeen) }));
export const findPeer = (what: string, list: PeerInfo[]): PeerInfo => find(what, list, (w) => new Fehler(sag('peers.none', { name: w }), sag('peers.noneFix')), (w, names, hits) => (hits.some((x) => twin(x, hits))
  ? new Fehler(sag('peers.twins', { name: w, names: hits.map((x) => `${safe(x.name)} ${shortId(x, list)} (${stateOf(x)})`).join(', ') }), sag('peers.twinsFix', { id: shortId(hits[0], list) }))
  : new Fehler(sag('peers.many', { name: w, names }))));
export function findProject(what: string, list: Projekt[]): Projekt {
  const byRoot = list.find((p) => p.root === what);
  return byRoot ?? find(what, list, (w) => new Fehler(sag('projects.none', { name: w }), sag('projects.noneFix')), (w, names) => new Fehler(sag('projects.many', { name: w, names }), sag('projects.manyFix')));
}

/** Laufende zuerst, dann nach Namen, Ausgeblendete am Ende: So steht oben, worum es vermutlich geht */
export const sorted = (list: Projekt[]): Projekt[] => [...list].sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(b.running > 0) - Number(a.running > 0) || a.name.localeCompare(b.name));
export const noteOf = (p: Projekt): string => (p.hidden ? t('projects.hidden') : p.running ? t('projects.running', { n: p.running }) : p.lastActivity ? ago(p.lastActivity) : '');

/** Dieselbe Warnung wie in der Desktop-App, nur heißt der PC hier Rechner; ein Test hält beide gleich */
export const workWarn = (): string => t(process.platform === 'win32' ? 'share.workWarnWindows' : 'share.workWarn');

export interface ShareFlags { projects?: string; level?: string; /** Limits des Claude-Kontos: on oder off. Gefragt wird danach nie, ohne Angabe bleibt es, wie es ist */ limits?: string }
export interface ShareOptions { /** „Nichts“ steht zur Wahl: beim Beitreten und Ändern, nicht beim Einladen */ none: boolean; title: string; now?: ShareRule }
export async function askShare(flags: ShareFlags, list: Projekt[], o: ShareOptions): Promise<ShareRule> {
  const limits = flags.limits === undefined ? o.now?.limits : flags.limits === 'on', more = limits === undefined ? {} : { limits };
  // Nur der Schalter für die Limits: Projekte und Recht bleiben
  if (flags.limits !== undefined && flags.projects === undefined && flags.level === undefined && o.now && o.now.projects !== 'keine') return { ...o.now, ...more };
  const asked = flags.projects === undefined || (flags.level === undefined && flags.projects !== 'none');
  if (asked && !interactive()) throw new Fehler(sag('share.needFlags'), sag('share.needFlagsFix'), 2);
  if (flags.level !== undefined && !['view', 'work'].includes(flags.level)) throw new Fehler(sag('share.badLevel', { value: flags.level }), undefined, 2);
  let projects: ShareRule['projects'], ids: string[] = [];
  if (flags.projects !== undefined) {
    const v = flags.projects.trim();
    if (v === 'none' && !o.none) throw new Fehler(sag('share.noNone'), undefined, 2);
    projects = v === 'all' ? 'alle' : v === 'none' ? 'keine' : 'auswahl';
    if (projects === 'auswahl') ids = [...new Set(v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => findProject(x, list).id))];
    if (projects === 'auswahl' && !ids.length) throw new Fehler(sag('pair.pickFirst'), undefined, 2);
  } else {
    const choices: Choice<ShareRule['projects']>[] = [
      { value: 'alle', title: t('share.all'), hint: t('share.allHint') },
      ...(list.length ? [{ value: 'auswahl' as const, title: t('share.some'), hint: t('share.someHint') }] : []),
      ...(o.none ? [{ value: 'keine' as const, title: t('share.none'), hint: t('share.noneHint') }] : []),
    ];
    projects = await select(o.title, choices, Math.max(0, choices.findIndex((c) => c.value === o.now?.projects)));
    if (projects === 'auswahl') ids = await pick(t('share.pickTitle'), sorted(list).map((p) => ({ id: p.id, name: p.name, note: noteOf(p) })), o.now?.ids);
  }
  if (projects === 'keine') return { projects, ids: [], level: 'lesen', ...more };
  const level = flags.level ?? await select(t('share.levelTitle'), [
    { value: 'view', title: t('share.view'), hint: t('share.viewHint') }, { value: 'work', title: t('share.work'), hint: t('share.workHint'), warn: workWarn() },
  ], o.now?.level === 'arbeiten' ? 1 : 0);
  return { projects, ids, level: level === 'work' ? 'arbeiten' : 'lesen', ...more };
}

/** „Alle Projekte, auch künftige. Darf arbeiten.“ */
export function ruleText(r: ShareRule, all: number, known: ReadonlySet<string>): string {
  if (r.projects === 'keine') return t('share.sumNone');
  const n = r.projects === 'alle' ? all : r.ids.filter((id) => known.has(id)).length;
  return `${t(r.projects === 'alle' ? 'share.sumAll' : 'share.sumSome', { n })} ${t(r.level === 'arbeiten' ? 'share.theyWork' : 'share.theyView')}${showsLimits(r) ? ' ' + t('share.theyLimits') : ''}`;
}
export const ruleJson = (r: ShareRule) => ({ projects: r.projects === 'alle' ? 'all' : r.projects === 'keine' ? 'none' : 'selected', ids: r.ids, level: r.level === 'arbeiten' ? 'work' : 'view', limits: showsLimits(r) });

/** Hat seit dem Koppeln noch nie angerufen: Beide Zeiten entstehen im selben Augenblick, die zweite rückt mit der ersten Leitung weiter */
export const silent = (p: PeerInfo): boolean => (p.status === 'offline' || p.status === 'verbindet') && p.lastSeen - p.since < 10;

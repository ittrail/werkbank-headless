/** Die Befehle rund um Verbindungen, Projekte und Einstellungen. Einladen und Beitreten stehen in koppeln.ts, der Dienst selbst in service.ts. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PeerInfo } from 'werkbank/src/shared/types';
import type { Aenderung, Einstellung, Lage, Projekt } from '../dienst';
import { Fehler, isFault } from '../fehler';
import { connect, type Leitung } from '../leitung';
import { dataDir, filesIn } from '../pfade';
import { parse, type Entry } from '../protokoll';
import type { Befund } from '../pruefen';
import { sag, t, tx } from '../texte';
import { ago, data, head, hostOf, lines, plain, say, table, waiting } from './ausgabe';
import { askSecret, confirm, select } from './fragen';
import { fromStdin, saveCode } from './koppeln';
import { argFor, askShare, findPeer, findProject, labelOf, noteOf, ruleJson, ruleText, shortId, silent, sorted, stateOf, twin, type ShareFlags } from './freigabe';
import { bold, cols, dim, g, green, interactive, io, measure, red, safe, wrap } from './term';

/** Öffnet die Leitung zum Dienst, solange fn läuft */
export async function withLine<T>(fn: (l: Leitung) => Promise<T>): Promise<T> { const l = await connect(dataDir(), waiting); try { return await fn(l); } finally { l.close(); } }
const home = (p: string): string => { const h = os.homedir(); return p === h || p.startsWith(h + path.sep) ? '~' + p.slice(h.length) : p; };

/* ---------------------------------------------------------------- Lage */

/** Zwei Schilder und die Leitung dazwischen wie in der Desktop-App: Der Zustand steckt in der Form, nicht in der Farbe */
const mark = (p: PeerInfo, on: boolean): string => (on && p.status === 'verbunden' ? green(g('on')) : on && p.status === 'verbindet' ? g('dial') : dim(g('off')));

export async function status(version: string): Promise<number> {
  const s = await withLine((l) => l.ask<Lage>('status')), r = s.remote, on = r.enabled;
  if (io.json) {
    data({
      running: true, pid: s.pid, since: new Date(s.since).toISOString(), version: s.version, dataDir: s.dir, name: r.deviceName, id: r.deviceId,
      connections: { enabled: on, proxy: r.proxy, proxyStatus: { aus: 'off', verbunden: 'connected', verbindet: 'connecting', offline: 'offline' }[r.proxyStatus], ...(r.proxyError ? { problem: plain(r.proxyError) } : {}), ...(s.vault ? { vault: plain(s.vault.what) } : {}) },
      pairing: !!r.pairing, peers: r.peers.map(peerJson), projects: s.projects, hiddenProjects: s.hidden, agents: { working: s.working, open: s.open }, indexing: s.indexing, problems: s.troubles.map((x) => plain(x.text)),
    });
    return 0;
  }
  head(safe(r.deviceName));
  const host = hostOf(r.proxy), up = on && r.proxyStatus === 'verbunden';
  lines([`${up ? green(g('on')) : on && r.proxyStatus === 'verbindet' ? g('dial') : dim(g('off'))}  ${t(!on ? 'status.off' : up ? 'status.reachable' : r.proxyStatus === 'verbindet' ? 'status.dialing' : 'status.unreachable', { host })}`, '']);
  lines(table([
    { text: [t('status.running'), t('status.projects'), t('status.agents'), t('status.data')], style: dim },
    { shrink: 'end', text: [
      t('status.runningText', { since: ago(s.since), version: s.version }),
      s.indexing < 1 ? t('status.projectsReading', { n: s.projects, percent: Math.floor(s.indexing * 100) }) : s.hidden ? t('status.projectsHidden', { n: s.projects, hidden: s.hidden }) : t('status.projectsText', { n: s.projects }),
      s.open ? t('status.agentsText', { working: s.working, open: s.open }) : t('status.agentsNone'), home(s.dir),
    ] },
  ]));
  if (r.peers.length) {
    say();
    lines(table([
      { text: r.peers.map((p) => strip3(p, on)), style: (_s, i) => mark(r.peers[i], on) },
      { text: r.peers.map((p) => safe(p.name)), shrink: 'end', style: bold }, { text: r.peers.map((p) => stateOf(p, on)), shrink: 'end' },
      { text: r.peers.map((p) => (p.status === 'getrennt' ? '' : t(p.share.projects === 'keine' ? 'share.shortNone' : p.share.level === 'arbeiten' ? 'share.shortWork' : 'share.shortView'))), shrink: 'end', style: dim },
    ]));
  }
  const notes = [
    ...s.troubles.map((x) => [tx(x.text), x.copy && t('status.damagedFix', { copy: x.copy })]), s.vault && [tx(s.vault.what), s.vault.hint && tx(s.vault.hint)], !s.vault && on && r.proxyStatus === 'offline' && r.proxyError && [tx(r.proxyError)], s.root && [t('doctor.root'), t('doctor.rootFix')],
    s.version !== version && [t('status.otherVersion', { version })], r.pairing && [t('status.pairing')],
    !s.vault && (!r.peers.length ? [t('status.noPeers')] : !on && [t('status.offFix')]),
  ].filter((x): x is string[] => !!x);
  for (const n of notes) { say(); for (const x of n) if (x) say(x); }
  return 0;
}
const strip3 = (p: PeerInfo, on: boolean): string => (on && p.status === 'verbunden' ? g('on') : on && p.status === 'verbindet' ? g('dial') : g('off'));

/* ---------------------------------------------------------------- Verbindungen */

const PEER = { verbunden: 'connected', verbindet: 'connecting', offline: 'offline', versionen: 'versionMismatch', getrennt: 'removed' } as const;
const peerJson = (p: PeerInfo) => ({ id: p.id, name: p.name, kind: p.role === 'client' ? 'app' : 'werkbank', status: PEER[p.status], since: new Date(p.since).toISOString(), lastSeen: silent(p) ? null : new Date(p.lastSeen).toISOString(), proxy: p.proxy, share: ruleJson(p.share), watching: p.watching, ...(p.saidRemoved ? { saidRemoved: true } : {}) });

export async function peers(): Promise<number> {
  const [s, list] = await withLine((l) => Promise.all([l.ask<Lage>('status'), l.ask<Projekt[]>('projects')])), all = s.remote.peers, on = s.remote.enabled;
  if (io.json) { data(all.map(peerJson)); return 0; }
  if (!all.length) { say(t('status.noPeers')); return 0; }
  const known = new Set(list.map((p) => p.id)), seen = list.filter((p) => !p.hidden).length;
  all.forEach((p, i) => {
    if (i) say();
    lines([`${mark(p, on)}  ${bold(safe(p.name))}${twin(p, all) ? '  ' + dim(shortId(p, all)) : ''}${p.role === 'client' ? '  ' + dim(t('peers.app')) : ''}`]);
    say(p.watching && p.status === 'verbunden' ? t('peers.watching', { n: p.watching }) : stateOf(p, on), '     ');
    if (p.status === 'getrennt') say(t('peers.removedText', { name: argFor(p, all) }), '     ');
    else say(p.status === 'versionen' ? t('peers.versionsText') : ruleText(p.share, seen, known), '     ');
    if (p.saidRemoved) say(t('peers.saidRemovedText', { name: safe(p.name), arg: argFor(p, all) }), '     ');
    else if (on && silent(p)) say(t('peers.silentText'), '     ');
  });
  return 0;
}

/** Ohne Namen: aussuchen lassen, statt nur zu sagen, dass einer fehlt */
async function whichPeer(list: PeerInfo[], name: string | undefined, title: string): Promise<PeerInfo> {
  if (name !== undefined) return findPeer(name, list);
  if (!list.length) throw new Fehler(sag('peers.empty'), sag('status.noPeers'));
  if (!interactive()) throw new Fehler(sag('peers.needName'), sag('peers.noneFix'), 2);
  return select(title, list.map((p) => ({ value: p, title: labelOf(p, list), hint: p.status === 'getrennt' || twin(p, list) ? stateOf(p) : undefined })));
}
export const share = (name: string | undefined, flags: ShareFlags): Promise<number> => withLine(async (l) => {
  const [all, list] = await Promise.all([l.ask<PeerInfo[]>('peers'), l.ask<Projekt[]>('projects')]), p = await whichPeer(all.filter((x) => x.status !== 'getrennt'), name, t('share.which'));
  const rule = await askShare(flags, list, { none: true, title: t('share.titleFor', { name: labelOf(p, all) }), now: p.share });
  await l.ask('share', { id: p.id, rule });
  if (io.json) { data({ id: p.id, name: p.name, share: ruleJson(rule) }); return 0; }
  say(t('share.saved', { name: labelOf(p, all) }));
  say(ruleText(rule, list.filter((x) => !x.hidden).length, new Set(list.map((x) => x.id))), '  ');
  return 0;
});
export const rename = (name: string, to: string): Promise<number> => withLine(async (l) => {
  const p = findPeer(name, await l.ask<PeerInfo[]>('peers'));
  if (!to.trim()) throw new Fehler(sag('peers.emptyName'), undefined, 2);
  await l.ask('rename', { id: p.id, name: to });
  if (io.json) data({ id: p.id, name: to.trim() }); else say(t('peers.renamed', { from: safe(p.name), to: safe(to.trim()) }));
  return 0;
});
export const unpair = (name: string | undefined, yes: boolean): Promise<number> => withLine(async (l) => {
  const all = await l.ask<PeerInfo[]>('peers'), p = await whichPeer(all, name, t('unpair.which')), shown = labelOf(p, all), gone = p.status === 'getrennt';
  if (!gone && !yes) { say(t('unpair.text', { name: shown })); say(); if (!(await confirm(t('unpair.ask', { name: shown })))) { say(t('unpair.kept')); return 1; } }
  await l.ask('remove', { id: p.id });
  if (io.json) data({ id: p.id, name: p.name, removed: true }); else say(t(gone ? 'unpair.dismissed' : 'unpair.done', { name: shown }));
  return 0;
});

/* ---------------------------------------------------------------- Projekte */

export const projects = (all: boolean): Promise<number> => withLine(async (l) => {
  const list = sorted(await l.ask<Projekt[]>('projects')), hidden = list.filter((p) => p.hidden).length, shown = all ? list : list.filter((p) => !p.hidden);
  if (io.json) { data(list.map((p) => ({ id: p.id, name: p.name, folder: p.root, hidden: p.hidden, running: p.running, lastActivity: p.lastActivity ? new Date(p.lastActivity).toISOString() : null }))); return 0; }
  if (!list.length) { say(t('projects.empty')); return 0; }
  // Unter 60 Spalten bliebe vom Ordner nur ein Stummel
  lines(table([{ text: shown.map((p) => safe(p.name)), shrink: 'end', style: (s, i) => (shown[i].hidden ? dim(s) : bold(s)) }, { text: shown.map(noteOf) }, ...(cols() >= 60 ? [{ text: shown.map((p) => safe(home(p.root))), shrink: 'middle' as const, style: dim }] : [])]));
  if (!all && hidden) { say(); say(t('projects.hiddenMore', { n: hidden })); }
  return 0;
});
export const projectAdd = (folder: string, name?: string): Promise<number> => withLine(async (l) => {
  const root = path.resolve(folder);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Fehler(sag('projects.noFolder', { dir: root }));
  // Groß und klein, wie es auf der Platte steht: Unter macOS führen beide Schreibweisen zum selben Ordner
  const r = await l.ask<{ id: string; name: string }>('projectAdd', { root: fs.realpathSync.native(root), name });
  if (io.json) data(r); else say(t('projects.added', { name: safe(r.name) }));
  return 0;
});
export const projectHide = (name: string, hidden: boolean): Promise<number> => withLine(async (l) => {
  const p = findProject(name, await l.ask<Projekt[]>('projects'));
  await l.ask('projectHide', { id: p.id, hidden });
  if (io.json) data({ id: p.id, name: p.name, hidden }); else say(t(hidden ? 'projects.hiddenNow' : 'projects.shownNow', { name: safe(p.name) }));
  return 0;
});

/* ---------------------------------------------------------------- Einstellungen */

interface Setting { key: string; show(c: Einstellung): string; json(c: Einstellung): unknown; set(v: string[]): Aenderung; reset?: Aenderung }
const wrong = (k: 'park' | 'onOff' | 'language' | 'folder', value: string): Fehler => new Fehler(sag(`config.bad${k[0].toUpperCase()}${k.slice(1)}` as 'config.badPark', { value }), undefined, 2);
const folder = (d: string): string => { const f = path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir())); if (!fs.existsSync(f) || !fs.statSync(f).isDirectory()) throw wrong('folder', d); return fs.realpathSync.native(f); };
export const SETTINGS: Setting[] = [
  { key: 'name', show: (c) => safe(c.name), json: (c) => c.name, set: (v) => ({ deviceName: v.join(' ') }) },
  { key: 'connections', show: (c) => t(c.connections ? 'config.on' : 'config.off'), json: (c) => c.connections, set: () => ({}) },
  { key: 'proxy', show: (c) => hostOf(c.proxy), json: (c) => c.proxy, set: (v) => ({ proxy: v.join('') }), reset: { proxy: null } },
  { key: 'proxy-code', show: (c) => t(c.proxyCode ? 'config.codeSaved' : c.proxyOpen ? 'config.codeOpen' : 'config.codeNone'), json: (c) => c.proxyCode, set: () => ({}), reset: { code: '' } },
  { key: 'claude-path', show: (c) => (c.claudeFound ? home(c.claudeFound) : t('config.claudeMissing', { file: c.claudePath })), json: (c) => c.claudePath, set: (v) => ({ claudePath: v.join(' ') }), reset: { claudePath: null } },
  { key: 'claude-args', show: (c) => c.claudeArgs || t('config.none'), json: (c) => c.claudeArgs, set: (v) => ({ claudeArgs: v.join(' ') }), reset: { claudeArgs: null } },
  { key: 'park-after', show: (c) => (c.parkAfterMinutes ? t('config.parkAfter', { n: c.parkAfterMinutes }) : t('config.parkNever')), json: (c) => c.parkAfterMinutes, set: ([v]) => { const n = Number(v); if (!/^\d+$/.test(v ?? '') || n > 10_080) throw wrong('park', v ?? ''); return { parkAfterMinutes: n }; }, reset: { parkAfterMinutes: null } },
  { key: 'project-folders', show: (c) => c.roots.map(home).join(', ') || t('config.none'), json: (c) => c.roots, set: (v) => ({ roots: v.map(folder) }), reset: { roots: null } },
  { key: 'language', show: (c) => (c.language === 'auto' ? t('config.languageAuto') : c.language), json: (c) => c.language, set: ([v]) => { if (!/^(auto|de|en)$/.test(v ?? '')) throw wrong('language', v ?? ''); return { language: v as 'auto' }; }, reset: { language: 'auto' } },
];

export const config = (key: string | undefined, value: string[], reset: boolean): Promise<number> => withLine(async (l) => {
  const load = (): Promise<Einstellung> => l.ask<Einstellung>('config');
  if (key === undefined) {
    const c = await load();
    if (io.json) data(Object.fromEntries(SETTINGS.map((s) => [s.key, s.json(c)])));
    else { lines(table([{ text: SETTINGS.map((s) => s.key), style: bold }, { text: SETTINGS.map((s) => s.show(c)), shrink: 'end' }])); say(); say(t('config.how')); }
    return 0;
  }
  const s = SETTINGS.find((x) => x.key === key);
  let unchecked: string | undefined;
  if (!s) throw new Fehler(sag('config.unknown', { key }), sag('config.unknownFix', { keys: SETTINGS.map((x) => x.key).join(', ') }), 2);
  if (reset) { if (!s.reset) throw new Fehler(sag('config.noReset', { key }), undefined, 2); await l.ask('setup', s.reset); }
  else if (key === 'proxy-code' && (value.length || !io.json)) {
    // Als Argument stünde er in der Prozessliste und im Verlauf der Shell
    if (value.length) throw new Fehler(sag('config.codeArg'), sag('config.codeArgFix'), 2);
    const host = hostOf((await load()).proxy), code = (!process.stdin.isTTY ? await fromStdin(200) : await askSecret(t('config.codeAsk', { host }), t('config.codeHint'))).trim();
    if (code) unchecked = await saveCode(l, code, host); else await l.ask('setup', { code });
  } else if (!value.length) { const c = await load(); if (io.json) data(s.json(c)); else say(s.show(c)); return 0; }
  else if (key === 'connections') { if (!/^(on|off)$/.test(value[0]) || value.length > 1) throw wrong('onOff', value.join(' ')); await l.ask('enable', { on: value[0] === 'on' }); }
  else await l.ask('setup', s.set(value));
  const c = await load();
  if (io.json) data(s.json(c)); else say(t('config.saved', { key, value: s.show(c) }));
  if (unchecked && !io.json) say(unchecked);
  if (key === 'claude-path' && !c.claudeFound && !io.json) say(t('config.claudeWarn'));
  return 0;
});

/* ---------------------------------------------------------------- Protokoll und Prüfung */

const read = (f: string): string => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
export async function logs(follow: boolean, count: number): Promise<number> {
  const file = filesIn(dataDir()).log;
  const show = (list: Entry[]): void => {
    if (io.json) return list.forEach((e) => data({ at: new Date(e.at).toISOString(), level: e.level, text: e.text }, true));
    const today = new Date().toDateString();
    lines(list.map((e) => { const d = new Date(e.at), at = d.toDateString() === today ? d.toTimeString().slice(0, 8) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 8)}`; return `${dim(at)}  ${e.level === 'error' ? red(g('warn')) + ' ' : ''}${e.text.replace(/\n/g, '\n    ')}`; }));
  };
  let text = read(file);
  const all = parse(read(file + '.alt') + text);
  if (!all.length && !follow) { if (!io.json) say(t('log.empty')); return 0; }
  show(all.slice(-count));
  if (!follow) return 0;
  let at = Buffer.byteLength(text);
  // Fragt nach, statt zu lauschen: fs.watch übersieht auf Netzlaufwerken und beim Wechsel der Datei Änderungen
  return new Promise<number>(() => {
    setInterval(() => {
      let size: number;
      try { size = fs.statSync(file).size; } catch { return; }
      if (size < at) at = 0;
      if (size === at) return;
      const fd = fs.openSync(file, 'r'), b = Buffer.alloc(size - at);
      try { fs.readSync(fd, b, 0, b.length, at); } finally { fs.closeSync(fd); }
      const end = b.lastIndexOf(10) + 1;
      at += end; text = b.subarray(0, end).toString('utf8');
      show(parse(text));
    }, 400);
  });
}

/** Prüft im laufenden Dienst, sonst hier. extra = was nur die Befehlszeile weiß */
export async function doctor(extra: () => Promise<Befund[]>, here: () => Promise<Befund[]>): Promise<number> {
  let list: Befund[], live: Befund = { id: 'running', state: 'ok', text: sag('doctor.running') };
  if (!io.json) lines([dim(t('doctor.busy'))]);
  try { list = await withLine((l) => l.ask<Befund[]>('doctor')); } catch (e) {
    if (!(e instanceof Fehler)) throw e;
    // Nur wer gar nicht da ist, läuft nicht. Bleibt er still oder versteht er diese Befehlszeile nicht, ist das selbst ein Befund, und alles Übrige lässt sich trotzdem prüfen
    live = isFault(e, 'err.notRunning') ? { id: 'running', state: 'warn', text: sag('doctor.notRunning'), hint: sag('err.notRunningFix') } : { id: 'running', state: 'bad', text: e.what, hint: e.hint };
    list = await here();
  }
  list = [live, ...await extra(), ...list];
  const bad = list.filter((b) => b.state === 'bad').length, warn = list.filter((b) => b.state === 'warn').length;
  if (io.json) data({ ok: !bad, checks: list.map((b) => ({ id: b.id, state: b.state, text: plain(b.text), ...(b.hint ? { hint: plain(b.hint) } : {}) })) });
  else {
    say();
    for (const b of list) {
      const m = b.state === 'ok' ? green(g('ok')) : b.state === 'bad' ? red(g('no')) : bold(g('warn'));
      for (const [i, x] of wrap(tx(b.text), measure() - 2).entries()) lines([(i ? '  ' : `${m} `) + x]);
      if (b.hint) say(tx(b.hint), '  ');
    }
    say(); say(bad ? t('doctor.sumBad', { n: bad }) : warn ? t('doctor.sumWarn', { n: warn }) : t('doctor.sumOk'));
  }
  return bad ? 1 : 0;
}

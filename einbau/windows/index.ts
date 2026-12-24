/** Einrichten unter Windows. Was Dienste betrifft, macht WerkbankDienst.exe selbst: Nur dort gibt es Administratorrechte und das Kennwort. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Einbau, EinbauStatus } from '../../src/cli/service';
import { Fehler } from '../../src/fehler';
import { dataDir } from '../../src/pfade';
import { getLang } from 'werkbank/src/shared/i18n';
import { sag, t } from '../../src/texte';
import { sid } from '../../src/windows';
import { call, program, rootOf, serviceName, until, type Bestand } from '../gemeinsam';
import { task } from './aufgabe';
import { fromOem } from './oem';

const name = (): string => serviceName('Werkbank');
const exe = (): string => path.join(program().root, 'einbau', 'windows', 'WerkbankDienst.exe');
const system32 = (file: string): string => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', file);

/** Exitcodes aus WerkbankDienst.cs (Ende). Ab 11 hat das Programm dem Menschen den Grund schon gesagt, hier folgt der kurze Satz dazu. */
const ENDS: Record<number, [string, string?]> = {
  10: ['brauchtAdmin', 'brauchtAdminHilfe'], 11: ['abgebrochen'], 12: ['win.kennwortFalsch'], 13: ['win.kennwortLeer'], 14: ['win.kontoGesperrt'], 15: ['win.domaeneWeg'], 16: ['win.richtlinie'],
  17: ['fremderDienst'], 18: ['ordnerOffen'], 19: ['win.startetNicht'], 20: ['nichtEingerichtet', 'nichtEingerichtetHilfe'], 21: ['kennwortGeaendert', 'kennwortGeaendertHilfe'],
  22: ['win.wirdGeloescht'],
};
/** Das Dienstprogramm im selben Terminal: Es fragt dort nach dem Kennwort, wenn schon Administratorrechte da sind */
function helper(command: string, ...args: string[]): Promise<void> {
  return new Promise((done, fail) => {
    const p = spawn(exe(), [command, '--name', name(), '--sprache', getLang(), ...args], { stdio: 'inherit' });
    p.once('error', (e) => fail(new Fehler(sag('einbau.programmFehlt', { why: e.message }), sag('einbau.programmFehltHilfe'))));
    p.once('exit', async (code) => {
      if (!code) return done();
      // Das Fenster mit der Kennwortfrage geschlossen: Gab es den Dienst schon, war er dafür angehalten und kann ohne Kennwort nicht wieder starten
      const closed = code === 0xc000013a, now = closed ? await state().catch(() => undefined) : undefined;
      const [what, hint] = ENDS[now?.installed && now.state === 'Stopped' ? 21 : closed ? 11 : code] ?? ['allgemein'];
      fail(new Fehler(sag(`einbau.${what}`, { name: name(), code: code ?? 1 }), hint ? sag(`einbau.${hint}`) : undefined));
    });
  });
}
interface Zustand {
  installed: boolean; state?: string; account?: string; /** Einstieg des Dienstes */ script?: string; /** Datenordner von Dienst oder Aufgabe */ data?: string;
  /** unter „Programme“ liegt noch ein früheres WerkbankDienst.exe */ outdated?: boolean;
  /** Einstieg, den die Aufgabe bei der Anmeldung startet, und ob sie gerade läuft */ task?: string; watching?: boolean;
}
async function state(): Promise<Zustand> {
  const r = await call(exe(), ['zustand', '--name', name()]);
  if (r.code) throw new Fehler(sag('einbau.programmFehlt', { why: r.err.trim() || String(r.code) }), sag('einbau.programmFehltHilfe'));
  return JSON.parse(r.out) as Zustand;
}

async function mustTask(...args: string[]): Promise<void> {
  const r = await call(system32('schtasks.exe'), args, { decode: fromOem });
  if (r.code) throw new Fehler(sag('einbau.aufgabe', { why: r.err.trim() || r.out.trim() || String(r.code) }), sag('einbau.aufgabeHilfe'));
}
/** Die Aufgabe startet nur das Programm; ob es wirklich läuft, sagt dessen eigene Sperre */
async function runTask(): Promise<void> {
  await mustTask('/run', '/tn', name());
  if (!await until(async () => !!(await state()).watching, 90_000, 500)) throw new Fehler(sag('einbau.startetNicht'), sag('einbau.dateiHilfe', { file: path.join(dataDir(), 'dienst-fehler.log') }));
}

export const windows: Einbau & Bestand = {
  async services() {
    const s = await state(), script = s.installed ? s.script : s.task, env: Record<string, string> = s.data ? { WERKBANK_DATA: s.data } : {};
    return script ? [{ root: rootOf(script), where: name(), env, state: s.installed ? (s.state === 'Running' ? 'up' : s.state === 'Stopped' ? 'down' : 'trying') : s.watching ? 'up' : 'down' }] : [];
  },
  async halt() { await helper('anhalten'); },
  async install(o) {
    const { node, script, root } = program(), args = ['--node', node, '--skript', script, '--daten', dataDir()], now = await state();
    if (!o.atLogon) {
      if (now.task) throw new Fehler(sag('einbau.schonAnders', { where: name() }), sag('einbau.schonAufgabeHilfe'));
      return helper('einrichten', ...args);
    }
    if (now.installed) throw new Fehler(sag('einbau.schonAnders', { where: name() }), sag('einbau.schonDienstHilfe'));
    // schtasks liest seine Vorlage nur aus einer Datei, und nur als UTF-16
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-')), file = path.join(dir, 'aufgabe.xml');
    try {
      fs.writeFileSync(file, '\ufeff' + task({ user: sid(), description: t('einbau.win.beschreibung'), program: path.join(root, 'einbau', 'windows', 'WerkbankDienst.exe'), args: ['wache', '--name', name(), '--sprache', getLang(), ...args] }), 'utf16le');
      await mustTask('/create', '/tn', name(), '/xml', file, '/f');
    } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
    // Erst jetzt: Lehnt die Aufgabenplanung ab, läuft die bisherige weiter
    if (now.watching) await helper('anhalten');
    await runTask();
  },
  async uninstall() {
    const s = await state();
    if (s.installed) return helper('entfernen');
    if (!s.task) throw new Fehler(sag('einbau.nichtEingerichtet'), sag('einbau.nichtEingerichtetHilfe'));
    await helper('anhalten');
    await mustTask('/delete', '/tn', name(), '/f');
  },
  async start() {
    const s = await state();
    if (s.installed || !s.task) return helper('starten');
    await runTask();
  },
  async stop() { await helper('anhalten'); },
  async restart() { await windows.stop(); await windows.start(); },
  async status(): Promise<EinbauStatus> {
    const s = await state();
    if (s.installed) return { installed: true, running: s.state === 'Running', trying: !!s.state && !/^(Running|Stopped)$/.test(s.state), kind: 'windows-service', boot: true, where: name(), note: s.outdated ? sag('einbau.win.alteDatei') : undefined };
    const planned = !!s.task;
    return { installed: planned, running: !!s.watching, kind: planned ? 'logon-task' : '', boot: false, where: planned ? name() : '', note: planned ? sag('einbau.erstNachAnmeldung') : undefined };
  },
};

/** Der Text der systemd-Einheit, ohne etwas auszuführen. */
export interface Angaben {
  description: string; node: string; script: string; env: Record<string, string>;
  /** Nur beim Systemdienst: in wessen Konto er läuft */
  user?: string;
  /** Wir haben dem Konto erlaubt, ohne Anmeldung weiterzulaufen, und nehmen es beim Entfernen zurück */
  linger: boolean;
  /** Fassung von systemd: Unbekannte Angaben meldet eine ältere bei jedem Start als Fehler */
  version: number;
}
/** In Anführungszeichen: „%“ leitet in jeder Zeile einen Platzhalter ein, ein Rückstrich ein Sonderzeichen */
const quoted = (s: string): string => `"${s.replace(/[\\"]/g, '\\$&').replace(/%/g, '%%').replace(/\n/g, '\\n')}"`;
/** In ExecStart setzt systemd zusätzlich Variablen ein, aber erst hinter dem Programm */
const word = (s: string): string => quoted(s).replace(/\$/g, '$$$$');

/** Liest zurück, was unit() geschrieben hat. undefined = jemand hat ExecStart umgeschrieben, sodass kein werkbank.js mehr darin steht */
export function read(text: string): { script: string; env: Record<string, string>; user?: string } | undefined {
  const line = (k: string): string[] => [...text.matchAll(new RegExp(`^${k}=(.*)$`, 'gm'))].map((m) => m[1]);
  const words = (l: string): string[] => [...l.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((m) => m[2] ?? m[1].replace(/\\(.)/g, (_x, c: string) => (c === 'n' ? '\n' : c)).replace(/%%/g, '%'));
  const script = words(line('ExecStart').at(-1) ?? '').map((w) => w.replace(/\$\$/g, '$')).find((w) => w.endsWith('/dist/werkbank.js'));
  return script === undefined ? undefined : { script, env: Object.fromEntries(line('Environment').flatMap(words).map((w) => [w.slice(0, w.indexOf('=')), w.slice(w.indexOf('=') + 1)])), user: line('User')[0] };
}

export function unit(a: Angaben): string {
  const since = (v: number, ...lines: string[]): string[] => (a.version >= v ? lines : []);
  return [
    '[Unit]',
    `Description=${a.description.replace(/%/g, '%%')}`,
    // Ein Benutzerdienst sieht die Ziele des Systems nicht
    ...(a.user ? ['Wants=network-online.target', 'After=network-online.target'] : []),
    'StartLimitIntervalSec=0',
    ...(a.linger ? ['X-WerkbankLinger=yes'] : []),
    '',
    '[Service]',
    ...(a.user ? [`User=${a.user}`, 'WorkingDirectory=~'] : []),
    // Über env: SELinux verbietet dem System, ein Programm aus einem Benutzerordner unmittelbar zu starten (Fedora, RHEL), und systemd nimmt an dieser
    // Stelle keinen Pfad mit Anführungszeichen, Apostroph oder Rückstrich
    `ExecStart=/usr/bin/env ${word(a.node)} ${word(a.script)} run`,
    ...Object.entries({ ...a.env, WERKBANK_AUFSICHT: 'systemd' }).map(([k, v]) => `Environment=${quoted(`${k}=${v}`)}`),
    'Restart=on-failure',
    'RestartSec=2',
    ...since(254, 'RestartSteps=8', 'RestartMaxDelaySec=300'),
    // 2 = falsch aufgerufen, 4 = ein Neustart hilft nicht
    'RestartPreventExitStatus=2 4',
    'KillMode=mixed',
    'TimeoutStopSec=25',
    // Geht einem Agent der Speicher aus, soll nur sein Prozess enden und nicht der Dienst mit allen anderen
    ...since(243, 'OOMPolicy=continue'),
    'TasksMax=infinity',
    '',
    '[Install]',
    `WantedBy=${a.user ? 'multi-user.target' : 'default.target'}`,
    '',
  ].join('\n');
}

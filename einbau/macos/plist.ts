/** Der Text der launchd-Datei, ohne etwas auszuführen. */
export interface Angaben {
  label: string; node: string; script: string; env: Record<string, string>; log: string;
  /** Nur beim LaunchDaemon: in wessen Konto er läuft */
  user?: string;
}
const xml = (s: string): string => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const text = (s: string): string => `<string>${xml(s)}</string>`;

export function plist(a: Angaben): string {
  const env = { ...a.env, WERKBANK_AUFSICHT: 'launchd' };
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${text(a.label)}
${a.user ? `  <key>UserName</key>${text(a.user)}\n  <key>InitGroups</key><true/>\n` : ''}  <key>ProgramArguments</key>
  <array>${[a.node, a.script, 'run'].map((s) => `\n    ${text(s)}`).join('')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>${Object.entries(env).map(([k, v]) => `\n    <key>${xml(k)}</key>${text(v)}`).join('')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ExitTimeOut</key><integer>25</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardErrorPath</key>${text(a.log)}
</dict>
</plist>
`;
}

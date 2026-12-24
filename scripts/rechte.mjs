// node-pty 1.1.0 kommt von npm mit einem Hilfsprogramm für den Mac, dem das Recht zum Ausführen fehlt. Ohne es startet dort kein Terminal.
import fs from 'node:fs';

if (process.platform === 'darwin') for (const cpu of ['arm64', 'x64']) {
  const file = new URL(`../node_modules/node-pty/prebuilds/darwin-${cpu}/spawn-helper`, import.meta.url);
  if (fs.existsSync(file)) fs.chmodSync(file, 0o755);
}

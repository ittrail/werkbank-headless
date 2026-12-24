// Signiert die Programmdateien eines Pakets, bevor es gepackt wird und seine Prüfsumme bekommt. Ohne Zugang bleibt das Paket unsigniert, halber Zugang ist ein Fehler.
//
// Windows: Azure Artifact Signing über signtool und Microsofts Zusatzbibliothek, wenn AZURE_TENANT_ID, AZURE_CLIENT_ID und AZURE_CLIENT_SECRET gesetzt sind.
//   Adresse, Konto, Profil und Bibliothek nennen dann WERKBANK_SIGNIERENDPUNKT, WERKBANK_SIGNIERKONTO, WERKBANK_SIGNIERPROFIL und WERKBANK_SIGNIERBIBLIOTHEK, wie im Repo werkbank.
//   Signiert wird, was noch keine Signatur trägt: exe, dll, .node und die Skripte .ps1. Jede Datei zählt gegen das Kontingent im Monat.
// macOS: Developer ID und Beglaubigung durch Apple, wenn WERKBANK_SIGNATUR den Ordner mit Zertifikat und API-Schlüssel nennt. Das macht signieren-mac.sh.
//
// Was sein Hersteller signiert hat, bleibt unverändert, vor allem node. Das Zertifikat bei Azure gilt nur drei Tage, darum trägt jede Signatur einen Zeitstempel.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// paket.mjs und die Tests stehen in der Wurzel des Repos
const here = path.resolve('scripts/paket'), AZURE = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];
const ACCOUNT = { Endpoint: 'WERKBANK_SIGNIERENDPUNKT', CodeSigningAccountName: 'WERKBANK_SIGNIERKONTO', CertificateProfileName: 'WERKBANK_SIGNIERPROFIL' };
// Beim Laden herausnehmen: esbuild, csc und docker brauchen das Geheimnis nicht zu erben
const access = Object.fromEntries(AZURE.filter((n) => process.env[n]?.trim()).map((n) => [n, process.env[n].trim()]));
for (const n of AZURE) delete process.env[n];

const pe = (d) => (d.length >= 0x40 && d.toString('latin1', 0, 2) === 'MZ' && d.readUInt32LE(0x3c) + 264 <= d.length && d.toString('latin1', d.readUInt32LE(0x3c), d.readUInt32LE(0x3c) + 4) === 'PE\0\0' ? d.readUInt32LE(0x3c) + 24 : 0);
/** Trägt sie eine Signatur? Bei einem Programm steht sie in der Tabelle der Zertifikate (Verzeichnis 4), bei einem Skript als Block am Ende. undefined: lässt sich nicht signieren */
export function hasSignature(name, data) {
  if (/\.ps1$/i.test(name)) return data.includes('# SIG # Begin signature block');
  const at = /\.(exe|dll|node)$/i.test(name) && pe(data);
  if (!at) return undefined;
  const entry = at + (data.readUInt16LE(at) === 0x20b ? 112 : 96) + 4 * 8;
  return data.readUInt32LE(entry) !== 0 && data.readUInt32LE(entry + 4) !== 0;
}
const machO = (d) => d.length > 4 && [0xfeedfacf, 0xbebafeca].includes(d.readUInt32LE(0));

function tool(file, args, env, secret) {
  const r = spawnSync(file, args, { encoding: 'utf8', maxBuffer: 1 << 26, env });
  const said = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`${path.basename(file)} ${path.basename(args[0])}: ${r.error?.message ?? (secret ? said.replaceAll(secret, '…') : said)}`);
  return said;
}
const newest = (dir, below) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((v) => path.join(dir, v, below)).find((f) => fs.existsSync(f)) : undefined);
function signtool(env) {
  const at = env.WERKBANK_SIGNTOOL ?? newest(path.join(env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Windows Kits/10/bin'), 'x64/signtool.exe');
  if (!at) throw new Error('signtool.exe fehlt. Es kommt mit dem Windows SDK, WERKBANK_SIGNTOOL nennt einen anderen Ort.');
  return at;
}
/** Auf der Platte signieren und zurücklesen, denn signtool und codesign ändern die Datei selbst */
function onDisk(entries, base, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-signieren-')), at = (e) => path.join(dir, base, e.path);
  try {
    for (const e of entries) { fs.mkdirSync(path.dirname(at(e)), { recursive: true }); fs.writeFileSync(at(e), e.data, { mode: e.mode }); }
    change(dir, at);
    return entries.map((e) => ({ ...e, data: fs.readFileSync(at(e)) }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Nennt auch ohne Zugang, was dran wäre: So lässt sich die Auswahl prüfen, ohne eine Signatur zu verbrauchen */
const unsigned = (open, why) => `nicht signiert, denn ${why}. Mit Zugang wären es ${open.length} Dateien:\n${open.map((e) => `  ${e.path}`).join('\n')}`;

function windows(entries, base, { azure, env, run, log }) {
  const open = entries.filter((e) => hasSignature(e.path, e.data) === false), set = AZURE.filter((n) => azure[n]);
  if (!open.length) return entries;
  if (!set.length) { log(unsigned(open, `${AZURE.join(', ')} sind nicht gesetzt`)); return entries; }
  const missing = [...AZURE.filter((n) => !azure[n]), ...[...Object.values(ACCOUNT), 'WERKBANK_SIGNIERBIBLIOTHEK'].filter((n) => !env[n])];
  if (missing.length) throw new Error(`Zum Signieren fehlt ${missing.join(' und ')}.`);
  const sign = signtool(env), dlib = env.WERKBANK_SIGNIERBIBLIOTHEK;
  const done = onDisk(open, base, (dir, at) => {
    // Nur der Zugang aus der Umgebung darf antworten, sonst sucht die Bibliothek reihum nach irgendeiner Anmeldung auf diesem PC
    const account = path.join(dir, 'konto.json'), files = open.map(at), others = ['ManagedIdentity', 'WorkloadIdentity', 'SharedTokenCache', 'VisualStudio', 'VisualStudioCode', 'AzureCli', 'AzurePowerShell', 'AzureDeveloperCli', 'InteractiveBrowser'];
    fs.writeFileSync(account, JSON.stringify({ ...Object.fromEntries(Object.entries(ACCOUNT).map(([what, name]) => [what, env[name]])), ExcludeCredentials: others.map((n) => `${n}Credential`) }));
    run(sign, ['sign', '/v', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256', '/dlib', dlib, '/dmdf', account, ...files], { ...env, ...azure }, azure.AZURE_CLIENT_SECRET);
    run(sign, ['verify', '/pa', '/tw', ...files], env);
  });
  for (const e of done) { if (!hasSignature(e.path, e.data)) throw new Error(`${e.path} trägt nach dem Signieren keine Signatur.`); log(`signiert: ${e.path}`); }
  return entries.map((e) => done.find((d) => d.path === e.path) ?? e);
}

function mac(entries, base, { env, run, log }) {
  const open = entries.filter((e) => e.data && machO(e.data));
  if (!env.WERKBANK_SIGNATUR) { log(unsigned(open, 'WERKBANK_SIGNATUR nennt keinen Ordner')); return entries; }
  if (process.platform !== 'darwin') throw new Error('Pakete für macOS lassen sich nur auf einem Mac signieren.');
  const done = onDisk(entries, base, (dir) => log(run('/bin/bash', [path.join(here, 'signieren-mac.sh'), path.join(dir, base), path.resolve('build/beglaubigung', `${base}.json`)], env)));
  return entries.map((e, i) => (open.includes(e) ? done[i] : e));
}

/** Dieselben Einträge, die Programmdateien darin signiert */
export function signed(system, entries, base, o = {}) {
  const how = { azure: access, env: process.env, run: tool, log: console.log, ...o };
  return system === 'win32' ? windows(entries, base, how) : system === 'darwin' ? mac(entries, base, how) : entries;
}

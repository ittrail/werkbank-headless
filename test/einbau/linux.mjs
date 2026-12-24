// Prüft die Pakete unter Linux in Containern mit echtem systemd: node test/einbau/linux.mjs <Ordner mit den Fassungen 1.0.1, 1.0.2, 1.0.3> [amd64|arm64 …] [debian:12 …]
// 1.0.3 startet als Dienst nicht: Daran zeigt sich, ob eine Aktualisierung zur bisherigen Fassung zurückfindet.
// Mit --echt ist der Ordner der eines fertigen Pakets (release/): Dann läuft echt.mjs darin mit dem echten Programm, in Containern ganz ohne Netz.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const real = process.argv.includes('--echt'), [release, ...rest] = process.argv.slice(2).filter((a) => a !== '--echt'), here = import.meta.dirname;
const archs = rest.filter((a) => /^(amd64|arm64)$/.test(a)), bases = rest.filter((a) => a.includes(':'));
const docker = (args, o = {}) => spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 26, ...o });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let failed = 0, passed = 0;
// Die Container laufen mit vollen Rechten und fahren ihr systemd herunter. Auf Docker Desktop verloren in derselben Minute alle Container ihre Ordner von C:, vermutlich deswegen.
// Darum nur in einer Linux-VM, die niemand sonst benutzt, etwa colima mit eigenem Profil
const host = docker(['info', '--format', '{{.OperatingSystem}}']).stdout?.trim() ?? '';
if (!host || /docker desktop/i.test(host)) { console.error(host ? 'Nicht auf Docker Desktop: Diese Prüfung kann dort allen anderen Containern den Zugriff auf ihre Ordner nehmen. Nimm eine eigene Linux-VM.' : 'Docker antwortet nicht.'); process.exit(2); }

async function machine(base, arch) {
  const label = `${base} ${arch}`, tag = `wb-einbau-${base.replace(/[^a-z0-9.]/g, '-')}-${arch}`, c = tag, cpu = arch === 'amd64' ? 'x64' : 'arm64';
  const check = (what, ok, more = '') => { if (ok) passed++; else failed++; console.log(`${ok ? '  ok  ' : 'FEHLER'} [${label}] ${what}${ok || !more ? '' : `\n${String(more).trim().split('\n').map((l) => `         ${l}`).join('\n')}`}`); return ok; };
  // docker ohne buildx übergeht --platform und nimmt stillschweigend die eigene Architektur. Der Digest ihres Abbilds lässt ihm keine Wahl
  const m = docker(['manifest', 'inspect', base]), digest = m.status ? '' : JSON.parse(m.stdout).manifests?.find((x) => x.platform.architecture === arch && x.platform.os === 'linux')?.digest;
  if (!digest) return check('Basis finden', false, m.stderr);
  const from = `${base.replace(/:[^/:]*$/, '')}@${digest}`, p = docker(['pull', '-q', '--platform', `linux/${arch}`, from]);
  if (p.status) return check('Basis holen', false, p.stderr);
  const b = docker(['build', '-q', '--platform', `linux/${arch}`, '--build-arg', `BASIS=${from}`, '--build-arg', `EMULIERT=${cpu === process.arch ? '' : 'ja'}`, '-t', tag, here]);
  if (b.status) return check('Abbild bauen', false, b.stderr);
  const is = docker(['image', 'inspect', '--format', '{{.Architecture}}', tag]).stdout.trim();
  if (is !== arch) return check('Abbild hat die richtige Architektur', false, is);
  docker(['rm', '-f', c]);
  const start = docker(['run', '-d', '--name', c, '--platform', `linux/${arch}`, '--privileged', '--cgroupns=private', '--tmpfs', '/run', '--tmpfs', '/run/lock', ...(real ? ['--network', 'none', '-v', `${here}:/pruefung:ro`] : []), '-v', `${path.resolve(release)}:/pakete:ro`, tag]);
  if (start.status) return check('Container starten', false, start.stderr);
  const root = (cmd) => { const r = docker(['exec', c, 'sh', '-c', cmd]); return { code: r.status, out: r.stdout, all: r.stdout + r.stderr }; };
  // Über SSH, denn so meldet sich ein Mensch an einem Rechner ohne Bildschirm an, mit denselben Rechten und derselben mageren Umgebung
  const anna = (cmd) => root(`ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -i /root/schluessel anna@localhost ${JSON.stringify(`export LANG=de_AT.UTF-8; ${cmd}`).replace(/[$`]/g, '\\$&')}`);
  const up = async () => { for (let i = 0; i < 120; i++) { if (/running|degraded/.test(root('systemctl is-system-running').out) && !anna('true').code) return true; await wait(500); } return false; };
  const runs = () => root('cat /home/anna/.local/share/werkbank/lauf.jsonl 2>/dev/null').out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)), starts = () => runs().filter((l) => l.e === 'start');
  const next = async (n) => { for (let i = 0; i < 100; i++) { if (starts().length >= n) return starts().at(-1); await wait(300); } return undefined; };
  const agentOf = async (pid) => { for (let i = 0; i < 40; i++) { const a = runs().find((l) => l.e === 'agent' && l.pid === pid); if (a) return a.agent; await wait(250); } return undefined; };
  const alive = (pid) => !root(`kill -0 ${pid}`).code;
  const status = (as = anna, w = '~/.local/bin/werkbank') => { const r = as(`${w} service status`); try { return JSON.parse(r.out); } catch { return { fehler: r.all }; } };
  const tgz = (v) => `/pakete/${v}/werkbank-dienst-${v}-linux-${cpu}.tar.gz`, unpacked = (v) => `~/Downloads/werkbank-dienst-${v}-linux-${cpu}`;
  const get = (v) => anna(`mkdir -p ~/Downloads && tar -xzf ${tgz(v)} -C ~/Downloads`);

  try {
    const cpuName = root('uname -m').out.trim();
    check(`läuft als ${cpuName}`, cpuName === (arch === 'amd64' ? 'x86_64' : 'aarch64'));
    if (!check('systemd läuft', await up(), root('systemctl list-units --failed --no-legend; systemctl is-system-running').all)) return;

    if (real) {
      const inside = (end) => fs.readdirSync(release).find((f) => f.endsWith(end)), file = inside(`-linux-${cpu}.tar.gz`), pkg = !/rocky|alma/.test(base) && `--deb=/pakete/${inside(`_${arch}.deb`)}`, dir = `~/${file?.replace('.tar.gz', '')}`;
      anna(`tar -xzf /pakete/${file} -C ~`);
      for (const [system, how] of [['', 'tar.gz, Benutzerdienst'], [' --system', 'tar.gz, Systemdienst'], ...(pkg ? [[` ${pkg}`, '.deb, Benutzerdienst'], [` --system ${pkg}`, '.deb, Systemdienst']] : [])]) {
        const r = anna(`${dir}/node/bin/node /pruefung/echt.mjs ${dir}${system}`);
        console.log(r.all.split('\n').slice(0, -2).map((l) => l.replace(/^( {2}ok {2}|FEHLER) /, `$1 [${label}, ${how}] `)).join('\n'));
        const [, good, bad] = /(\d+) gut, (\d+) Fehler/.exec(r.all) ?? [0, 0, 1];
        passed += Number(good); failed += Number(bad);
      }
      return;
    }

    /* ------------------------------------------------ Benutzerdienst aus dem tar.gz */
    get('1.0.1');
    let r = anna(`${unpacked('1.0.1')}/install.sh`);
    check('install.sh', !r.code && /1\.0\.1 ist installiert/.test(r.all), r.all);
    check('nennt den fehlenden PATH oder den Befehl', /\.local\/bin/.test(r.all) || /`?werkbank service install`?/.test(r.all), r.all);
    check('Befehl startet', anna('~/.local/bin/werkbank version').out.trim() === '1.0.1');
    r = anna('~/.local/bin/werkbank service install');
    if (!check('service install', !r.code, r.all + anna('journalctl --user -u werkbank -n 20 --no-pager').all)) return;
    let s = status(), first = await next(1);
    check('läuft als Benutzerdienst', s.installed && s.running && s.kind === 'systemd-user', JSON.stringify(s));
    check('koffi lädt, läuft als anna', first?.koffi === 'function' && first.uid === Number(anna('id -u').out), JSON.stringify(first));
    await wait(800);
    check('ein Terminal geht auf (node-pty)', runs().some((l) => l.e === 'terminal' && l.ok), JSON.stringify(runs().filter((l) => l.e === 'terminal')));
    // Nur C.utf8 ist hier da, die Sitzung sagt aber de_AT. So kommt an, was jemand in einem Terminal des Dienstes tippt, und zum Vergleich ohne die Ergänzung. Einzeln, mit Pausen wie an der Tastatur:
    // Was in einem Stück kommt, liest bash an der Umwandlung vorbei. Ohne inputrc, denn die von Rocky schaltet sie ab, und Debian hat in kleinen Installationen keine
    const typed = (env) => { const sh = `(sleep 1; for x in 'echo ' Z ü r; do printf %s "$x"; sleep 0.3; done; printf '\\r'; sleep 0.5; printf 'exit\\r'; sleep 0.3) | env -i HOME=/tmp TERM=xterm INPUTRC=/dev/null PATH=/usr/bin:/bin ${env} script -qec 'bash --norc --noprofile' /dev/null`;
      return anna(`echo ${Buffer.from(sh).toString('base64')} | base64 -d > /tmp/tippen && bash /tmp/tippen`).out.replace(/\x1b\[[?\d;]*[a-zA-Z]|\r/g, '').split('\n')[1]; }, { LANG, LC_CTYPE } = first?.env ?? {}, good = typed(`LANG=${LANG} LC_CTYPE=${LC_CTYPE}`), without = typed('LANG=de_AT.UTF-8');
    check('kennt der Rechner die Sprache nicht, kommt ein getipptes ü trotzdem an', LANG === 'de_AT.UTF-8' && LC_CTYPE === 'C.UTF-8' && good === 'Zür', JSON.stringify([LANG, LC_CTYPE, good]));
    check('… ohne die Ergänzung käme es nicht an', !!without && without !== 'Zür', JSON.stringify(without));
    check('PATH aus der interaktiven Shell', first?.env.PATH.includes('/home/anna/werkzeug/bin') && first.env.PATH.includes('/home/anna/.local/bin'), first?.env.PATH);
    check('ohne Linger steht der Hinweis im Status', s.boot || /enable-linger anna/.test(s.note ?? ''), JSON.stringify(s));
    const unitFile = '/home/anna/.config/systemd/user/werkbank.service';
    check('Einheit ist nur für anna lesbar', root(`stat -c %a ${unitFile}`).out.trim() === '600');
    r = anna(`systemd-analyze --user verify ${unitFile} 2>&1 | grep -i werkbank; journalctl --user --no-pager 2>/dev/null | grep -iE 'werkbank.service.*(unknown|ignoring|invalid)'`);
    check('systemd versteht jede Zeile der Einheit', !r.out.trim(), r.out);
    root('loginctl enable-linger anna');

    const agent1 = await agentOf(first.pid);
    root(`kill -9 ${first.pid}`);
    let second = await next(2);
    check('nach kill -9 läuft er wieder', !!second && second.pid !== first.pid && alive(second.pid), anna('systemctl --user status werkbank --no-pager').all);
    check('der alte Agent und sein Hintergrundprozess sind weg', !!agent1 && !alive(agent1) && !alive(first.rest), JSON.stringify([agent1, first.rest]));

    root('su anna -c "echo 4 > /home/anna/.local/share/werkbank/tu"'); await wait(5000);
    check('Exitcode 4: kein Neustart', starts().length === 2 && !status().running, JSON.stringify(status()));
    r = anna('~/.local/bin/werkbank service start'); let third = await next(3);
    check('service start', !r.code && alive(third?.pid), r.all);
    const agent3 = await agentOf(third?.pid);
    r = anna('~/.local/bin/werkbank service stop');
    check('service stop endet sauber, ohne Reste', !r.code && runs().at(-1).e === 'ende' && runs().at(-1).why === 'SIGTERM' && !alive(third.pid) && !!agent3 && !alive(agent3) && !alive(third.rest), r.all + JSON.stringify(runs().at(-1)));
    anna('~/.local/bin/werkbank service start'); await next(4);

    docker(['restart', '-t', '40', c]);
    check('Neustart des Rechners: beendet sauber', runs().filter((l) => l.e === 'ende').length === 2, JSON.stringify(runs().slice(-2)));
    let after;
    for (let i = 0; i < 100 && !(after = starts()[4]); i++) await wait(300);
    check('Neustart des Rechners: läuft ohne Anmeldung', !!after && alive(after.pid), root('loginctl list-users; systemctl status user@1000 --no-pager').all);
    await up();

    get('1.0.2');
    r = anna(`${unpacked('1.0.2')}/install.sh`);
    const updated = await next(6);
    check('Aktualisieren bei laufendem Dienst', !r.code && /1\.0\.2/.test(r.all) && updated?.fassung === '1.0.2' && alive(updated.pid) && !alive(after.pid), r.all + JSON.stringify(updated));
    get('1.0.3');
    r = anna(`${unpacked('1.0.3')}/install.sh`);
    const back = starts().at(-1);
    check('eine kaputte Fassung: zurück zur bisherigen', !!r.code && /bisherige/.test(r.all) && back.fassung === '1.0.2' && alive(back.pid) && anna('~/.local/bin/werkbank version').out.trim() === '1.0.2', r.all + JSON.stringify(back));
    check('kein .neu und .alt übrig', root('ls /home/anna/.local/lib').out.trim() === 'werkbank-dienst', root('ls /home/anna/.local/lib').out);

    // Ein Systemdienst daneben wäre ein zweiter Dienst im selben Datenordner
    r = anna('sudo ~/.local/bin/werkbank service install --system');
    check('daneben kein Systemdienst', !!r.code && /schon anders/.test(r.all), r.all);
    r = anna('sudo ~/.local/bin/werkbank service install');
    check('nicht als root', !!r.code && /~?\/?.*werkbank service install --system/.test(r.all), r.all);

    r = anna(`~/.local/lib/werkbank-dienst/uninstall.sh`);
    check('uninstall.sh', !r.code, r.all);
    r = root(`ls -d /home/anna/.local/lib/* /home/anna/.local/bin/* /home/anna/.config/systemd/user/* /home/anna/.config/systemd/user/*/* 2>/dev/null; pgrep -u anna -fa '[w]erkbank|[w]hile :'`);
    check('nichts bleibt liegen', !r.out.trim(), r.out);
    check('der Datenordner bleibt', starts().length > 0);

    /* ------------------------------------------------ Systemdienst: .deb, sonst tar.gz mit sudo */
    root('rm -rf /home/anna/.local/share/werkbank; loginctl disable-linger anna');
    const debs = !/rocky|alma/.test(base), deb = (v) => `/pakete/${v}/werkbank-dienst_${v}_${arch}.deb`, w = debs ? 'werkbank' : '~/.local/bin/werkbank';
    if (debs) {
      root('apt-get update -qq');
      r = root(`DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.1')}`);
      check('apt install', !r.code && anna('werkbank version').out.trim() === '1.0.1', r.all);
    } else { r = anna(`${unpacked('1.0.1')}/install.sh`); check('install.sh ein zweites Mal', !r.code, r.all); }
    r = anna(`sudo ${w} service install --system`);
    if (!check('service install --system', !r.code, r.all + root('journalctl -u werkbank -n 20 --no-pager').all)) return;
    first = await next(1);
    s = status(anna, w);
    check('Systemdienst läuft im Konto von anna', s.kind === 'systemd-system' && s.running && s.boot && first.uid !== 0 && first.env.HOME === '/home/anna' && first.env.USER === 'anna', JSON.stringify([s, first?.uid, first?.env.HOME]));
    check('ihre Sprache auch', first.env.LANG === 'de_AT.UTF-8', String(first.env.LANG));
    check('PATH auch hier aus ihrer Shell', first.env.PATH.includes('/home/anna/werkzeug/bin'), first.env.PATH);
    check('systemd versteht jede Zeile', !root('systemd-analyze verify /etc/systemd/system/werkbank.service 2>&1 | grep -i werkbank').out.trim(), root('systemd-analyze verify /etc/systemd/system/werkbank.service 2>&1').all);
    r = anna(`${w} service stop`);
    check('ohne sudo: sagt, wie es geht', !!r.code && /sudo/.test(r.all) && alive(first.pid), r.all);
    docker(['restart', '-t', '40', c]);
    for (let i = 0; i < 100 && !(after = starts()[1]); i++) await wait(300);
    check('Neustart des Rechners', !!after && alive(after.pid), root('systemctl status werkbank --no-pager').all);
    await up();
    if (debs) {
      // Aus einem Terminal des Dienstes endete dpkg mit ihm, mitten im Auspacken. su stellt den Aufruf in eine andere Steuergruppe, dann zeigen es noch die Vorfahren. Unter Ubuntu setzt es dabei die Sprache des Systems
      for (const [how, cmd] of [['apt aktualisiert', `apt-get install -y ${deb('1.0.2')}`], ['apt entfernt', 'apt-get remove -y werkbank-dienst'], ['apt mit su dazwischen', `su -c 'LANG=de_AT.UTF-8 apt-get install -y ${deb('1.0.2')}'`]]) {
        r = root(`echo $$ > "/sys/fs/cgroup$(systemctl show -p ControlGroup werkbank | cut -d= -f2)/cgroup.procs" && export DEBIAN_FRONTEND=noninteractive LANG=de_AT.UTF-8 && ${cmd}`);
        check(`${how} aus einem Terminal des Dienstes: lehnt ab, und Paket und Dienst bleiben ganz`, !!r.code && /Terminal läuft im Dienst/.test(r.all) && alive(after.pid) && anna('werkbank version').out.trim() === '1.0.1' && root("dpkg-query -W -f '${Status}' werkbank-dienst").out.trim() === 'install ok installed', r.all);
      }
      r = root(`DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.2')}`);
      const n = await next(3);
      check('apt aktualisiert den laufenden Dienst', !r.code && n?.fassung === '1.0.2' && alive(n.pid) && !alive(after.pid), r.all);
      r = root('apt-get purge -y werkbank-dienst'); await wait(500);
      const left = root(`ls -d /usr/lib/werkbank-dienst /usr/bin/werkbank /etc/systemd/system/werkbank.service /etc/systemd/system/*/werkbank.service /run/werkbank-dienst.laeuft 2>/dev/null; pgrep -fa '[d]ist/|[w]hile :'`).out;
      check('apt purge lässt nichts liegen', !r.code && !left.trim(), r.all + left);

      // Dasselbe Paket mit einem Benutzerdienst: apt läuft als root und muss den Dienst von anna trotzdem finden
      root(`rm -rf /home/anna/.local/share/werkbank; loginctl enable-linger anna; DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.1')}`);
      r = anna('werkbank service install'); first = await next(1);
      root(`DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.2')}`);
      const user = await next(2);
      check('apt aktualisiert einen Benutzerdienst', user?.fassung === '1.0.2' && alive(user.pid) && !alive(first.pid), r.all + JSON.stringify(user));
      r = root('apt-get purge -y werkbank-dienst'); await wait(500);
      check('apt purge entfernt auch ihn', !root(`ls ${unitFile} 2>/dev/null; pgrep -fa '[d]ist/|[w]hile :'`).out.trim(), r.all);
    } else {
      r = anna(`sudo ${w} service uninstall`); await wait(500);
      check('service uninstall', !r.code && !root(`ls /etc/systemd/system/werkbank.service 2>/dev/null; pgrep -fa '[d]ist/|[w]hile :'`).out.trim(), r.all);
    }

    /* ------------------------------------------------ Mehrere Konten, fremde Einrichtung, Abbruch */
    const clean = () => root(`for u in anna berta; do id $u >/dev/null 2>&1 && su $u -c 'export XDG_RUNTIME_DIR=/run/user/$(id -u); systemctl --user disable --now werkbank'; done; systemctl disable --now werkbank; rm -rf /etc/systemd/system/werkbank.service /home/*/.config/systemd/user/* /home/*/.local /usr/local/lib/werkbank-dienst* /usr/local/bin/werkbank; systemctl daemon-reload; dpkg --purge werkbank-dienst 2>/dev/null; true`);
    const unitOf = (u = 'anna') => root(`cat "$(getent passwd ${u} | cut -d: -f6)/.config/systemd/user/werkbank.service" 2>/dev/null`).out, points = (text) => { const m = /^ExecStart=(?:\/usr\/bin\/env )?"([^"]+)"/m.exec(text); return !text || (!!m && !root(`test -x "${m[1]}"`).code); };
    clean(); root('loginctl enable-linger anna'); get('1.0.1'); get('1.0.2');

    // Als root installiert, eingerichtet von Anna: Beim Aktualisieren und Entfernen ist wieder root am Zug
    anna(`sudo ${unpacked('1.0.1')}/install.sh`); r = anna('/usr/local/bin/werkbank service install'); first = await next(1);
    check('aus /usr/local: service install', !r.code && first?.fassung === '1.0.1', r.all);
    r = anna(`sudo ${unpacked('1.0.2')}/install.sh`); await wait(3000);
    check('sudo install.sh aktualisiert auch den Dienst, den ein Benutzer daraus eingerichtet hat', starts().at(-1)?.fassung === '1.0.2' && alive(starts().at(-1).pid), `${r.all}\nEs läuft weiter ${starts().at(-1)?.fassung}, Laufzeit: ${root(`readlink /proc/${first?.pid}/exe`).out}`);
    r = anna('sudo /usr/local/lib/werkbank-dienst/uninstall.sh'); await wait(500);
    const pointless = !points(unitOf());
    if (pointless) { root(`kill -9 ${starts().at(-1).pid}`); await wait(12_000); }
    check('sudo uninstall.sh lässt keinen Dienst zurück, dessen Programm fehlt', !pointless, `${r.all}\n${anna('systemctl --user show werkbank -p ActiveState,SubState,NRestarts,ExecMainStatus').out}`);
    clean();

    // Die Einrichtung gehört zu dem Programm, aus dem sie stammt
    if (debs) {
      root(`DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.1')}; rm -rf /home/anna/.local/share/werkbank`);
      r = anna('/usr/bin/werkbank service install'); first = await next(1);
      anna(`${unpacked('1.0.2')}/install.sh`);
      check('eine zweite Installation nach ~/.local lässt den Dienst aus dem .deb laufen', alive(first?.pid) || alive(starts().at(-1)?.pid), JSON.stringify(starts()));
      r = anna('~/.local/lib/werkbank-dienst/uninstall.sh'); await wait(500);
      check('uninstall.sh in ~/.local entfernt nicht den Dienst, der aus dem .deb läuft', /\/usr\/lib\/werkbank-dienst/.test(unitOf()) && alive(starts().at(-1).pid), r.all);
      clean();

      // Bricht apt mitten im Auspacken ab, bleibt die alte Fassung. Dann muss sie auch wieder laufen
      root(`DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.1')}; rm -rf /home/anna/.local/share/werkbank`); anna('werkbank service install'); first = await next(1);
      r = root(`head -c 30000000 ${deb('1.0.2')} > /tmp/halb.deb; dpkg -i /tmp/halb.deb; echo "Ausgang $?"; ls -l /run/werkbank-dienst.laeuft`); await wait(4000);
      check('ein abgebrochenes .deb lässt die alte Fassung stehen', anna('werkbank version').out.trim() === '1.0.1', r.all);
      check('… und den Dienst, der vorher lief, wieder laufen', !!starts().at(-1) && alive(starts().at(-1).pid), `${r.all}\n${anna('systemctl --user is-active werkbank').out}`);
      clean();

      // Zwei Konten, eines davon gerade nicht angemeldet
      root(`id berta >/dev/null 2>&1 || useradd -m -s /bin/bash berta; loginctl enable-linger berta; sleep 2; DEBIAN_FRONTEND=noninteractive apt-get install -y ${deb('1.0.1')}`);
      const berta = (cmd) => root(`cd /; runuser -u berta -- env HOME=/home/berta LANG=de_AT.UTF-8 XDG_RUNTIME_DIR=/run/user/$(id -u berta) ${cmd}`);
      anna('werkbank service install'); r = berta('werkbank service install'); await wait(1500);
      check('zwei Konten, jedes mit seinem Dienst', !!unitOf() && !!unitOf('berta') && ['anna', 'berta'].every((u) => !root(`pgrep -u ${u} -f '[d]ist/werkbank.js run'`).code), r.all);
      root('loginctl disable-linger berta; loginctl terminate-user berta'); await wait(2000);
      r = root('apt-get purge -y werkbank-dienst'); await wait(500);
      check('apt purge entfernt den Dienst des angemeldeten Kontos', !unitOf(), r.all);
      check('… und lässt auch beim abgemeldeten keinen zurück, dessen Programm fehlt', points(unitOf('berta')), unitOf('berta').split('\n').filter((l) => /^ExecStart/.test(l)).join());
      clean();
    }

    // Heimordner, wie sie niemand beim Testen wählt
    for (const [user, dir, label] of [['joerg', '/home/Jörg Muster', 'Ordner mit Leerzeichen und Umlaut'], ['pat', `/home/Pat O'Neill "100%" $x`, 'Ordner mit Apostroph, Anführungszeichen, Prozent und Dollar']]) {
      const esc = dir.replace(/["$]/g, '\\$&');
      root(`useradd -m -d "${esc}" -s /bin/bash ${user}; loginctl enable-linger ${user}; sleep 2; echo '${user} ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/${user}`);
      const as = (cmd) => root(`cd /; runuser -u ${user} -- env HOME="${esc}" USER=${user} LANG=de_AT.UTF-8 XDG_RUNTIME_DIR=/run/user/$(id -u ${user}) PATH=/usr/bin:/bin sh -c ${JSON.stringify(cmd).replace(/[$`]/g, '\\$&')}`);
      const hers = () => root(`cat "${esc}/.local/share/werkbank/lauf.jsonl" 2>/dev/null`).out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.e === 'start');
      r = as(`mkdir "$HOME/Mein Download"; for v in 1.0.1 1.0.2; do tar -xzf /pakete/$v/werkbank-dienst-$v-linux-${cpu}.tar.gz -C "$HOME/Mein Download"; done; "$HOME/Mein Download/werkbank-dienst-1.0.1-linux-${cpu}/install.sh"`);
      if (!check(`${label}: install.sh`, !r.code, r.all)) continue;
      r = as('"$HOME/.local/bin/werkbank" service install'); await wait(1000);
      if (check('… Benutzerdienst läuft', !r.code && hers().length === 1 && alive(hers()[0].pid), r.all + root('journalctl -n 15 --no-pager | grep -i werkbank').out)) {
        r = as(`"$HOME/Mein Download/werkbank-dienst-1.0.2-linux-${cpu}/install.sh"`); await wait(500);
        check('… Aktualisieren', !r.code && hers().at(-1)?.fassung === '1.0.2' && alive(hers().at(-1).pid), r.all);
      }
      r = as('"$HOME/.local/bin/werkbank" service uninstall');
      check('… service uninstall, auch wenn er nie gestartet ist', !r.code && !unitOf(user), r.all); root(`rm -f "${esc}/.config/systemd/user/werkbank.service"; rm -rf "${esc}/.config/systemd/user/default.target.wants"`);
      const n = hers().length; r = as('sudo "$HOME/.local/bin/werkbank" service install --system'); await wait(1000);
      check('… Systemdienst läuft im richtigen Konto', !r.code && hers().length === n + 1 && alive(hers().at(-1).pid) && hers().at(-1).uid === Number(root(`id -u ${user}`).out) && hers().at(-1).env.HOME === dir, r.all + root('systemctl status werkbank --no-pager | tail -5').out);
      check('… und nach sudo gehört in diesem Ordner nichts root', !root(`find "${esc}" -user root`).out.trim(), root(`find "${esc}" -user root`).out);
      r = as('sudo "$HOME/.local/bin/werkbank" service uninstall; "$HOME/.local/lib/werkbank-dienst/uninstall.sh"');
      check('… uninstall.sh', !r.code && !root(`ls -A "${esc}/.local/lib" "${esc}/.local/bin" /etc/systemd/system/werkbank.service 2>/dev/null | grep werkbank`).out.trim(), r.all);
    }

    // Nur anfassen, was uns gehört
    clean(); const home = '/home/anna', put = (dir) => anna(`rm -rf ${dir}; mkdir -p ${dir} && echo wichtig > ${dir}/brief.txt`), kept = (dir) => root(`cat ${dir}/brief.txt`).out.trim() === 'wichtig';
    for (const file of ['install.sh', 'uninstall.sh']) { put('~/Papiere'); r = anna(`WERKBANK_ZIEL=${home}/Papiere ${unpacked('1.0.1')}/${file}`); check(`${file} lässt einen fremden Zielordner in Ruhe und sagt es`, !!r.code && kept(`${home}/Papiere`) && /(bleibt dort|dort bleibt) alles, wie es ist/i.test(r.all.replace(/\s+/g, ' ')), r.all); }
    put('~/.local/lib/werkbank-dienst.alt'); r = anna(`${unpacked('1.0.1')}/install.sh`);
    check('auch einen, der nur so heißt wie unsere Ablage', !!r.code && kept(`${home}/.local/lib/werkbank-dienst.alt`), r.all); anna('rm -rf ~/.local/lib/werkbank-dienst.alt');
    anna(`${unpacked('1.0.1')}/install.sh; echo wichtig > ~/.local/lib/werkbank-dienst/brief.txt`); r = anna(`${unpacked('1.0.2')}/install.sh`);
    check('Fremdes im Programmordner: Aktualisieren lehnt ab, bevor etwas geschieht', !!r.code && kept(`${home}/.local/lib/werkbank-dienst`) && anna('~/.local/bin/werkbank version').out.trim() === '1.0.1', r.all);
    r = anna('~/.local/lib/werkbank-dienst/uninstall.sh');
    check('… Entfernen nimmt nur das Eigene mit', !r.code && root(`find ${home}/.local/lib -type f`).out.trim() === `${home}/.local/lib/werkbank-dienst/brief.txt`, r.all + root(`find ${home}/.local/lib -type f | head`).out);
    // Ein Unterordner, der woandershin zeigt, und dort liegen Dateien, die so heißen wie unsere
    anna(`rm -rf ~/.local/lib/werkbank-dienst; ${unpacked('1.0.1')}/install.sh; cd ~/.local/lib/werkbank-dienst && mv node_modules ~/woanders && ln -s ~/woanders node_modules`);
    const beyond = () => root(`cd ${home}/woanders && find . -type f -exec sha256sum {} + | sort`).out, full = beyond(); r = anna(`${unpacked('1.0.2')}/install.sh`);
    check('ein Unterordner als Verknüpfung nach außen: Aktualisieren lehnt ab, dort fehlt nichts', !!r.code && full.includes('koffi') && beyond() === full, r.all);
    r = anna('~/.local/lib/werkbank-dienst/uninstall.sh');
    check('… Entfernen nimmt das Programm mit, dort fehlt nichts', !r.code && beyond() === full && root(`ls -A ${home}/.local/lib/werkbank-dienst`).out.trim() === 'node_modules', r.all); anna('rm -rf ~/woanders ~/.local/lib/werkbank-dienst');
    clean();

    // Die Befehlszeile meldet Erfolg, aber der Dienst läuft noch: Verlassen darf sich die Installation nur auf das, was ist
    root('loginctl enable-linger anna; rm -rf /home/anna/.local/share/werkbank'); anna(`${unpacked('1.0.1')}/install.sh; ~/.local/bin/werkbank service install`); first = await next(1);
    for (const file of ['Downloads/werkbank-dienst-1.0.2-linux-' + cpu + '/install.sh', '.local/lib/werkbank-dienst/uninstall.sh']) {
      r = anna(`WERKBANK_NEIN=1 ~/${file}`);
      check(`${path.basename(file)}: Der Dienst ist trotz Erfolgsmeldung nicht angehalten, also bleibt alles`, !!r.code && alive(first.pid) && starts().length === 1 && anna('~/.local/bin/werkbank version').out.trim() === '1.0.1', r.all);
    }
    // Aus einem Terminal des Dienstes, erkannt an der Umgebung und, wo sudo sie wegnimmt, an seiner Steuergruppe
    const into = `echo $$ > "/sys/fs/cgroup$(cut -d: -f3- /proc/${first.pid}/cgroup)/cgroup.procs"`;
    for (const file of ['Downloads/werkbank-dienst-1.0.2-linux-' + cpu + '/install.sh', '.local/lib/werkbank-dienst/uninstall.sh']) for (const [how, run] of [['Umgebung', () => anna(`WERKBANK_SERVICE_PID=${first.pid} ~/${file}`)], ['Steuergruppe', () => root(`${into} && cd / && runuser -u anna -- env HOME=/home/anna LANG=de_AT.UTF-8 XDG_RUNTIME_DIR=/run/user/$(id -u anna) /home/anna/${file}`)]]) {
      r = run();
      check(`${path.basename(file)} aus einem Terminal des Dienstes (${how}): lehnt ab, und er läuft weiter`, !!r.code && /Terminal läuft im Dienst/.test(r.all.replace(/\s+/g, ' ')) && alive(first.pid) && starts().length === 1 && anna('~/.local/bin/werkbank version').out.trim() === '1.0.1', r.all);
    }
    // Umgekehrt meldet sie einen Fehler, weil der Dienst inzwischen schon weg ist: Dann darf auch das Programm gehen
    r = anna('WERKBANK_SCHON_WEG=1 ~/.local/lib/werkbank-dienst/uninstall.sh');
    check('Entfernen, und der Dienst verschwindet währenddessen: Das Programm geht trotzdem', !r.code && anna('ls -d ~/.local/lib/werkbank-dienst').code && !alive(first.pid), r.all);
    anna(`${unpacked('1.0.1')}/install.sh; ~/.local/bin/werkbank service install`); await next(2);
    // Ein Dienst, der nur immer wieder zu starten versucht: Die neue Fassung kann genau das beheben
    root(`sed -i 's/^Environment="WERKBANK_AUFSICHT.*/&\\nEnvironment="WERKBANK_LAHM=1" "WERKBANK_DATA=\\/gibt\\/es\\/nicht"/' ${unitFile}`); anna('systemctl --user daemon-reload; systemctl --user restart werkbank'); await wait(3000);
    // Mehrmals: Zwischen zwei Abstürzen ist er immer wieder kurz da, und keiner dieser Augenblicke darf als „läuft“ gelten
    const tries = ['1.0.2', '1.0.1', '1.0.2', '1.0.1', '1.0.2'].map((v) => { r = anna(`${unpacked(v)}/install.sh`); return !r.code && anna('~/.local/bin/werkbank version').out.trim() === v; });
    check('ein Dienst, der schon vorher nicht starten konnte, verhindert die Aktualisierung nicht', tries.every(Boolean), tries.join() + r.all + anna('systemctl --user is-active werkbank').out);
    clean();

    // Einen fremden Befehl gleichen Namens lässt install.sh stehen. Installiert ist trotzdem, also endet es gut, sonst bricht „install.sh && …“ dort ab
    clean(); anna('mkdir -p ~/.local/bin && printf "#!/bin/sh\\necho fremd\\n" > ~/.local/bin/werkbank && chmod +x ~/.local/bin/werkbank'); r = anna(`${unpacked('1.0.1')}/install.sh`);
    check('ein fremder Befehl werkbank bleibt, wie er ist', anna('~/.local/bin/werkbank').out.trim() === 'fremd' && /gehört nicht zu diesem Programm/.test(r.all.replace(/\s+/g, ' ')), r.all);
    check('… und install.sh endet mit 0, denn installiert ist', r.code === 0, `Ausgang ${r.code}`);
    anna('~/.local/lib/werkbank-dienst/uninstall.sh'); check('… uninstall.sh lässt ihn auch stehen', anna('~/.local/bin/werkbank').out.trim() === 'fremd'); clean();

    // Volle Platte: Vorher steht das Programm nirgends, nachher auch nicht, und da steht ein Satz
    root('mkdir -p /home/anna/klein; mountpoint -q /home/anna/klein || mount -t tmpfs -o size=40m tmpfs /home/anna/klein; chown anna /home/anna/klein');
    r = anna(`WERKBANK_ZIEL=/home/anna/klein/werkbank-dienst ${unpacked('1.0.1')}/install.sh`);
    check('volle Platte beim Installieren: ein Satz statt eines Fehlerberichts von Node', !!r.code && !/^\s+at /m.test(r.all), r.all.split('\n').slice(0, 6).join('\n'));
    check('… und der Platz ist wieder frei', !root('ls -A /home/anna/klein').out.trim(), root('ls -A /home/anna/klein; df -h /home/anna/klein').out);
    root('umount /home/anna/klein');

    // Mitten im Installieren weggerissen: Der nächste Anlauf kommt durch
    root('rm -rf /home/anna/.local/share/werkbank'); anna(`${unpacked('1.0.1')}/install.sh`); anna('~/.local/bin/werkbank service install'); await next(1);
    for (const s of ['0.3', '0.8', '1.5', '2.2', '3']) anna(`timeout -s KILL ${s} ${unpacked('1.0.2')}/install.sh`);
    r = anna(`${unpacked('1.0.2')}/install.sh; ~/.local/bin/werkbank service start`); await wait(500);
    check('nach fünf weggerissenen Anläufen steht die neue Fassung ganz da und läuft', starts().at(-1)?.fassung === '1.0.2' && alive(starts().at(-1).pid) && root('ls /home/anna/.local/lib').out.trim() === 'werkbank-dienst', r.all + root('ls /home/anna/.local/lib').out);
  } finally { if (!process.env.BEHALTEN) docker(['rm', '-f', c]); }
}

/** Ohne systemd, und ganz ohne glibc: Es kommt ein Satz, mit dem man etwas anfangen kann. */
function without(arch) {
  const cpu = arch === 'amd64' ? 'x64' : 'arm64', dir = `werkbank-dienst-1.0.1-linux-${cpu}`;
  for (const [base, cmd, expected] of [
    ['debian:12', `cd /tmp && tar -xzf /pakete/1.0.1/${dir}.tar.gz && useradd -m anna && chmod -R a+rX /tmp/${dir} && su anna -c "/tmp/${dir}/install.sh && ~/.local/bin/werkbank service install"`, /kein systemd[\s\S]*werkbank run/],
    ['alpine:3.23', `cd /tmp && tar -xzf /pakete/1.0.1/${dir}.tar.gz && LANG=de_AT.UTF-8 ${dir}/install.sh`, /läuft auf diesem Rechner nicht[\s\S]*glibc >= 2\.28/],
  ]) {
    docker(['pull', '-q', '--platform', `linux/${arch}`, base]);
    const r = docker(['run', '--rm', '--platform', `linux/${arch}`, '-v', `${path.resolve(release)}:/pakete:ro`, base, 'sh', '-c', cmd]), all = r.stdout + r.stderr, ok = r.status !== 0 && expected.test(all);
    if (ok) passed++; else failed++;
    console.log(`${ok ? '  ok  ' : 'FEHLER'} [${base} ${arch}] ohne systemd: verständliche Meldung${ok ? '' : `\n${all}`}`);
  }
}

for (const arch of archs.length ? archs : ['arm64', 'amd64']) {
  for (const base of bases.length ? bases : ['debian:12', 'ubuntu:24.04', 'rockylinux/rockylinux:8']) await machine(base, arch);
  if (!bases.length && !real) without(arch);
}
console.log(`${passed} gut, ${failed} Fehler`);
process.exitCode = failed ? 1 : 0;

#!/bin/bash
# Prüft den Dienst auf einem System mit SELinux (enforcing), in einer eigenen VM auf dem Mac: selinux.sh <Ordner mit Fassung 1.0.1> [Vorlage]
# Ein Container teilt sich den Kern mit seinem Rechner und kennt darum kein SELinux; hier startet auch wirklich der ganze Rechner neu.
set -u
release=$(cd "$1" && pwd) vorlage=${2:-template:almalinux-9} vm=wb-selinux
# Ein eigener Ordner, der danach ganz verschwindet. Kurz, denn darin liegen Sockets, und deren Pfade dürfen nicht lang sein
LIMA_HOME=$(mktemp -d "$HOME/.wbl-XXXX") && export LIMA_HOME || exit 1
gut=0 schlecht=0
satz() { if [ "$2" = 0 ]; then gut=$((gut + 1)); echo "  ok   $1"; else schlecht=$((schlecht + 1)); echo "FEHLER $1"; printf '%s\n' "${3:-}" | sed 's/^/         /'; fi; }
in_vm() { limactl shell --workdir / "$vm" bash -lc "$1" 2>&1 </dev/null; }
trap 'limactl delete -f "$vm" >/dev/null 2>&1; rm -rf "$LIMA_HOME"' EXIT
limactl start --name "$vm" --tty=false --cpus 2 --memory 2 --disk 12 --mount-none "$vorlage" >/dev/null 2>&1 || { echo "VM startet nicht"; exit 1; }

system=$(in_vm '. /etc/os-release; echo $PRETTY_NAME')
r=$(in_vm 'getenforce'); [ "$r" = Enforcing ]; satz "SELinux ist scharf ($system)" $? "$r"
r=$(in_vm 'sudo ausearch --version'); satz 'das Protokoll von SELinux ist lesbar' $? "$r"
limactl copy "$release"/1.0.1/werkbank-dienst-1.0.1-linux-arm64.tar.gz "$vm":/tmp/w.tar.gz
r=$(in_vm 'cd /tmp && tar -xzf w.tar.gz && ./werkbank-dienst-1.0.1-linux-arm64/install.sh'); satz 'install.sh' $? "$r"
nummer='pgrep -u $(id -u) -f "dist/werkbank.js.* run" | head -1'

for art in '' '--system'; do
  was=${art:-Benutzerdienst} sudo=${art:+sudo}
  r=$(in_vm "$sudo ~/.local/bin/werkbank service install $art"); satz "$was: service install" $? "$r"
  [ -n "$art" ] || in_vm 'sudo loginctl enable-linger $(id -un)' >/dev/null
  r=$(in_vm "ps -o user=,label= -p \$($nummer)"); [[ $r == *unconfined* ]]; satz "$was: läuft ohne Beschränkung im eigenen Konto ($r)" $? "$r"
  if [ -n "$art" ]; then
    # Gegenprobe: Ohne den Umweg über /usr/bin/env startet nichts aus dem Benutzerordner, solange SELinux scharf ist, und sonst schon. Fällt sie um, kann der Umweg weg
    in_vm 'printf "[Service]\nType=oneshot\nUser=$(id -un)\nExecStart=$HOME/.local/lib/werkbank-dienst/node/bin/node --version\n" | sudo tee /etc/systemd/system/wb-probe.service >/dev/null; sudo systemctl daemon-reload' >/dev/null
    r=$(in_vm 'sudo systemctl start wb-probe; echo "scharf: $?"; sudo journalctl -u wb-probe --no-pager -o cat | tail -4; sudo setenforce 0; sudo systemctl start wb-probe; echo "offen: $?"; sudo setenforce 1; sudo rm /etc/systemd/system/wb-probe.service')
    [[ $r != *"scharf: 0"* && $r == *"offen: 0"* ]]; satz "Gegenprobe: ohne /usr/bin/env verhindert SELinux den Start" $? "$r"
  fi
  alt=$(in_vm "$nummer"); start=$(in_vm 'cat /proc/sys/kernel/random/boot_id')
  limactl stop "$vm" >/dev/null 2>&1; limactl start --tty=false "$vm" >/dev/null 2>&1
  [ "$start" != "$(in_vm 'cat /proc/sys/kernel/random/boot_id')" ] && neu=$(in_vm "$nummer") && [ -n "$neu" ]; satz "$was: läuft nach einem Neustart des Rechners" $? "vorher $alt, nachher ${neu:-nichts}"
  r=$(in_vm 'sudo ausearch -m avc -ts boot 2>&1 | grep -iE "werkbank|node" | head -3'); [ -z "$r" ]; satz "$was: SELinux hat nichts abgelehnt" $? "$r"
  r=$(in_vm "$sudo ~/.local/bin/werkbank service uninstall"); satz "$was: service uninstall" $? "$r"
done
echo "$gut gut, $schlecht Fehler"
[ "$schlecht" = 0 ]

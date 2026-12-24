#!/bin/sh
set -e
# Eingerichtete Dienste, die aus diesem Paket laufen: einer des Systems und je Benutzer höchstens einer. Dienste aus einer Installation
# nach ~/.local bleiben unberührt.
liste=/run/werkbank-dienst.laeuft
einer() { # <uid> <name> <befehl …>
  u=$1 n=$2; shift 2
  runuser -u "$n" -- env XDG_RUNTIME_DIR="/run/user/$u" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$u/bus" "$@"
}
unser() { case $1 in */usr/lib/werkbank-dienst/*) ;; *) false ;; esac; }
dienste() { # <is-active|is-enabled>
  [ -d /run/systemd/system ] || return 0
  if systemctl -q "$1" werkbank.service 2>/dev/null && unser "$(systemctl show -p ExecStart werkbank.service)"; then echo system; fi
  loginctl list-users --no-legend 2>/dev/null | while read -r u n _; do
    [ "$u" != 0 ] || continue
    if einer "$u" "$n" systemctl --user -q "$1" werkbank.service 2>/dev/null && unser "$(einer "$u" "$n" systemctl --user show -p ExecStart werkbank.service)"; then echo "$u $n"; fi
  done
}
# Auch ein abgemeldetes Konto kann einen Dienst aus diesem Paket eingerichtet haben; seinen Verwalter kann man dann nicht fragen, die Datei liegt aber da.
# Gelöscht wird im Namen des Kontos: In seinen Ordnern könnte root einer Verknüpfung folgen.
reste() {
  getent passwd | while IFS=: read -r n _ u _ _ h _; do
    f=$h/.config/systemd/user/werkbank.service
    if [ "$u" -ge 500 ] && [ "$u" -lt 65534 ] && [ -f "$f" ] && grep -q '^ExecStart=.*"/usr/lib/werkbank-dienst/' "$f"; then
      runuser -u "$n" -- rm -f "$f" "$h/.config/systemd/user/default.target.wants/werkbank.service" || true
      einer "$u" "$n" systemctl --user daemon-reload 2>/dev/null || true
    fi
  done
}
# Läuft dieser Aufruf in einem Terminal eines dieser Dienste (Zeilen wie von dienste)? Dann bräche ihn das Anhalten mittendrin ab: Das Paket bliebe halb
# ausgepackt, und niemand startete den Dienst wieder. Gefragt werden alle Vorfahren, denn su stellt einen Prozess in eine andere Steuergruppe.
drinnen() {
  while read -r u n; do
    if [ "$u" = system ]; then g=$(systemctl show -p ControlGroup werkbank.service); else g=$(einer "$u" "$n" systemctl --user show -p ControlGroup werkbank.service </dev/null); fi
    g=${g#ControlGroup=}
    [ -n "$g" ] || continue
    p=$$
    while [ "${p:-0}" -gt 1 ]; do
      if cut -d: -f3- "/proc/$p/cgroup" 2>/dev/null | grep -Fqx -- "$g"; then return 0; fi
      p=$(sed -n 's/^PPid:[[:space:]]*//p' "/proc/$p/status" 2>/dev/null)
    done
  done
  return 1
}
vonaussen() {
  if dienste is-active | drinnen; then
    case ${LC_ALL:-${LC_MESSAGES:-${LANG:-}}} in
      de*) echo 'Dieses Terminal läuft im Dienst von Werkbank und endet, sobald er anhält. Das Paket bliebe halb installiert, und der Dienst bliebe aus. Geändert wurde nichts. Ruf es von außen auf: am Rechner selbst oder über SSH.' ;;
      *) echo 'This terminal runs inside the Werkbank service and ends as soon as it stops. The package would be left half installed and the service would stay off. Nothing was changed. Run it from outside: at the computer itself or over SSH.' ;;
    esac >&2
    exit 1
  fi
}
alle() { # <start|stop> für jede Zeile in $liste
  while read -r u n; do
    if [ "$u" = system ]; then systemctl "$1" werkbank.service || true; else einer "$u" "$n" systemctl --user "$1" werkbank.service || true; fi
  done < "$liste"
}

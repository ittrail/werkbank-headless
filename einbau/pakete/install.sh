#!/bin/sh
# Installiert Werkbank nach ~/.local, mit sudo für alle Konten nach /usr/local. Ein zweiter Aufruf aus einem neueren Paket aktualisiert.
# Installs Werkbank to ~/.local, with sudo for all accounts to /usr/local. Running it again from a newer package updates it.
d=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd -P) || exit 1
sag() { case ${LC_ALL:-${LC_MESSAGES:-$LANG}} in de*) echo "$1" ;; *) echo "$2" ;; esac; }
# Der Browser markiert, was er lädt, und tar gibt die Marke weiter. Dann fragt macOS vor dem ersten Start bei Apple nach, und dieser Aufruf steht so lange still
marke=
if [ "$(uname -s)" = Darwin ] && xattr -p com.apple.quarantine "$d/node/bin/node" >/dev/null 2>&1; then
  marke=1
  sag 'macOS prüft dieses Paket jetzt bei Apple. Dafür braucht der Mac dieses eine Mal Internet. Fragt ein Fenster, ob du „node“ öffnen möchtest, und steht darin, dass Apple keine Malware gefunden hat, wähle „Öffnen“.' \
    'macOS checks this package with Apple now. The Mac needs internet for this, just this once. If a window asks whether you want to open “node” and says that Apple found no malware, choose “Open”.'
fi
if ! m=$("$d/node/bin/node" --version 2>&1); then
  if [ "$marke" ]; then
    sag 'macOS hat „node“ aus diesem Paket nicht gestartet. Ist der Mac mit dem Internet verbunden? Ruf install.sh dann noch einmal auf. Gemeldet wurde:' \
      'macOS did not start “node” from this package. Is the Mac connected to the internet? Then run install.sh again. Reported:' >&2
  else
    sag "Dieses Paket läuft auf diesem Rechner nicht. Es braucht $(cat "$d/SYSTEM"). Gemeldet wurde:" "This package does not run on this machine. It needs $(cat "$d/SYSTEM"). Reported:" >&2
  fi
  echo "$m" >&2
  exit 1
fi
exec "$d/node/bin/node" "$d/dist/installieren.js" "$@"

#!/bin/sh
# Entfernt Dienst und Programm. Einstellungen und Verbindungen bleiben liegen. / Removes service and program, keeps settings and connections.
d=$(CDPATH='' cd -P -- "$(dirname -- "$0")" && pwd -P) || exit 1
exec "$d/node/bin/node" "$d/dist/installieren.js" --entfernen "$@"

#!/bin/sh
# Packt das Ersatzprogramm in den drei Fassungen ein, mit denen linux.mjs und macos.mjs prüfen: fassungen.sh <Ordner> <Ziel …>
set -e
out=$1; shift
for v in 1.0.1 1.0.2 1.0.3; do
  node test/einbau/ersatz.mjs "build/ersatz/$v" "$v" $([ "$v" != 1.0.3 ] || echo kaputt)
  node scripts/paket.mjs "$@" --dist="build/ersatz/$v" --fassung="$v" --nach="$out/$v"
done

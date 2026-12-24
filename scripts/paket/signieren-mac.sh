#!/bin/bash
# Signiert die Programmdateien eines ausgepackten macOS-Pakets und lässt sie von Apple beglaubigen: signieren-mac.sh <Paketordner> <Bericht.json>
# Aufgerufen von scripts/paket/signieren.mjs. Braucht im Ordner WERKBANK_SIGNATUR (Rechte 700): developer-id-application.p12, .p12-pass, env.sh und den API-Schlüssel, auf den env.sh zeigt.
# Das Zertifikat kommt in einen eigenen Schlüsselbund, der danach verschwindet. Dafür läuft alles, was signiert, in einem eigenen Heimordner: Dort steht die Suchliste,
# und die des Benutzers samt seinem Anmelde-Schlüsselbund bleibt unberührt. Von Schlüssel und Kennwort steht nie etwas in einer Ausgabe oder in einem Argument.
set -euo pipefail
set +x
ordner=$(cd "$1" && pwd) bericht=$2 sig=${WERKBANK_SIGNATUR:?WERKBANK_SIGNATUR fehlt}
kennung=at.ittrail.werkbank-dienst
for f in developer-id-application.p12 .p12-pass env.sh; do [ -s "$sig/$f" ] || { echo "$sig/$f fehlt" >&2; exit 1; }; done
liste() { security list-keychains -d user; security default-keychain -d user; }
vorher=$(liste) heim=$(mktemp -d)
bund="$heim/bau.keychain-db"
trap 'security delete-keychain "$bund" 2>/dev/null || true; rm -rf "$heim"; [ "$(liste)" = "$vorher" ] || echo "Achtung: Die Suchliste der Schlüsselbunde hat sich geändert" >&2' EXIT
chmod 700 "$heim"; mkdir -p "$heim/Library/Preferences"
dort() { env HOME="$heim" CFFIXED_USER_HOME="$heim" "$@"; }

# Kennwörter gehen über die Eingabe, nie als Argument: Argumente sieht jeder Prozess auf diesem Mac
kw=$(openssl rand -hex 24) pw=$(cat "$sig/.p12-pass")
case $pw in *[!0-9A-Za-z_+/=.-]*) echo "Das Kennwort in .p12-pass enthält ein Zeichen, das security -i nicht als Ganzes liest" >&2; exit 1;; esac
printf '%s\n' "create-keychain -p $kw $bund" "set-keychain-settings -lut 7200 $bund" "unlock-keychain -p $kw $bund" "import $sig/developer-id-application.p12 -k $bund -P $pw -T /usr/bin/codesign" \
  "set-key-partition-list -S apple-tool:,apple:,codesign: -s -k $kw $bund" "list-keychains -d user -s $bund" "default-keychain -d user -s $bund" | dort security -i > /dev/null 2>&1 || true
unset kw pw
# In diesem Schlüsselbund steht nur das eine Zertifikat. Sein Name endet mit der Kennung des Teams, und genau die muss nachher in jeder Signatur stehen
wer=$(dort security find-identity -v -p codesigning "$bund" | sed -nE 's/^ *[0-9]+\) ([0-9A-F]{40}) "Developer ID Application: .*\(([0-9A-Z]{10})\)"$/\1 \2/p' | head -1)
[ -n "$wer" ] || { echo "Im Schlüsselbund steht kein gültiges Zertifikat „Developer ID Application“, oder ihm fehlt die Kette" >&2; exit 1; }
team=${wer#* } wer=${wer% *}

# Was der Hersteller mit seiner eigenen Developer ID signiert hat, bleibt, wie es ist
fremd='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' unser="anchor apple generic and certificate leaf[subject.OU] = \"$team\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
alle=() neu=0
while IFS= read -r f; do
  file -b "$f" | grep -q '^Mach-O' || continue
  alle+=("$f")
  if codesign --verify --strict -R="$fremd" "$f" 2>/dev/null; then echo "bleibt:   ${f#"$ordner"/}"; continue; fi
  name=$(basename "$f"); dort codesign --force --sign "$wer" --keychain "$bund" --timestamp --options runtime --identifier "$kennung.${name%.node}" "$f" 2>/dev/null || { echo "codesign scheitert an ${f#"$ordner"/}:" >&2; dort codesign --force --sign "$wer" --keychain "$bund" --timestamp --options runtime --identifier "$kennung.${name%.node}" "$f"; exit 1; }
  codesign --verify --strict -R="$unser" "$f"; neu=$((neu+1)); echo "signiert: ${f#"$ordner"/}"
done < <(find "$ordner" -type f | sort)
[ "$neu" -gt 0 ] || { echo "Nichts zu signieren gefunden" >&2; exit 1; }

# Apple nimmt zip, pkg und dmg, aber kein tar.gz. Beglaubigt werden die Dateien darin, das zip ist nur der Umschlag
ditto -c -k --keepParent "$ordner" "$heim/paket.zip"
# env.sh nennt auch das Kennwort des Zertifikats, notarytool braucht davon nur die drei Angaben zum API-Schlüssel
( set +u; . "$sig/env.sh" >/dev/null; printf '%s\n%s\n%s\n' "$APPLE_API_KEY" "$APPLE_API_KEY_ID" "$APPLE_API_ISSUER" ) > "$heim/api"
{ read -r datei; read -r id; read -r aussteller; } < "$heim/api"; rm "$heim/api"
api=(--key "$datei" --key-id "$id" --issuer "$aussteller")
xcrun notarytool submit "$heim/paket.zip" "${api[@]}" --wait --timeout 45m --output-format json > "$heim/antwort.json" || { echo "notarytool: $(head -c 2000 "$heim/antwort.json")" >&2; }
nr=$(plutil -extract id raw "$heim/antwort.json" 2>/dev/null || true) stand=$(plutil -extract status raw "$heim/antwort.json" 2>/dev/null || true)
[ -n "$nr" ] || { echo "Apple hat die Einreichung nicht angenommen" >&2; exit 1; }
mkdir -p "$(dirname "$bericht")"; xcrun notarytool log "$nr" "${api[@]}" "$bericht" > /dev/null
echo "Beglaubigung $nr: $stand"
[ "$stand" = Accepted ] || { cat "$bericht" >&2; exit 1; }
# Apple kennt danach jede dieser Dateien an ihrem Fingerabdruck. Anheften lässt sich das Ergebnis nur an .app, .pkg und .dmg
for f in "${alle[@]}"; do
  for i in 1 2 3 4 5 6; do codesign --verify --strict --check-notarization -R=notarized "$f" 2>/dev/null && continue 2; sleep 10; done
  echo "Apple kennt ${f#"$ordner"/} nach der Beglaubigung nicht" >&2; exit 1
done
echo "beglaubigt: ${#alle[@]} Dateien"

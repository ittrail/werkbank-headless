# Werkbank ohne Fenster

Ein Rechner ohne Bildschirm wird zur Quelle für deine [Werkbank](https://github.com/ittrail/werkbank). Der Dienst findet dort die Sitzungen von [Claude Code](https://code.claude.com) und Projekte und führt Terminals und Agents aus. Bedient wird er von einer Werkbank auf einem anderen PC oder von der App am Handy. Für beide sieht er aus wie jeder andere PC.

Er läuft auf Windows 10 und 11 (x64), Linux mit glibc ab 2.28 (x64 und arm64, etwa Debian 10, Ubuntu 20.04 oder RHEL 8) und macOS ab 13.5. Claude Code muss auf dem Rechner installiert und in deinem Konto angemeldet sein.

Das ist ein unabhängiges Projekt. Es gehört nicht zu Anthropic und wird von Anthropic nicht unterstützt.

**Website:** <https://werkbank.ittrail.at> · **English:** [README.md](README.md) · [Sicherheit](SECURITY.md) · [Mitarbeiten](CONTRIBUTING.md) · [Änderungen](CHANGELOG.md)

```console
$ werkbank status
Büro-Server
■━■  Erreichbar über werkbank-proxy.ittrail.cloud

Gestartet   vor 3 Tagen, Version 1.3.0
Projekte    3, dazu 1 ausgeblendet
Agents      2 offen, davon 1 bei der Arbeit
Daten       /home/anna/.local/share/werkbank

■━■   Laptop   Verbunden   darf arbeiten
■━■   Handy    Verbunden   darf arbeiten
```

## Vorweg: ob Claude nachfragt

Claude fragt, bevor es Befehle ausführt oder Dateien ändert. Die Fragen erscheinen auf dem Gerät, von dem aus du den Dienst bedienst, und die Sitzung wartet auf deine Antwort. Sollen Agents ohne Rückfrage arbeiten, gib das ein:

```sh
werkbank config claude-args --dangerously-skip-permissions
```

Sie haben dann alle Rechte deines Kontos. **Bis Version 1.2.1 war das die Voreinstellung.** Aktualisierst du von dort, bleibt deine Einstellung, wie sie ist. So bringst du Claude dazu, zu fragen:

```sh
werkbank config claude-args --permission-mode default
```

## Installieren

Jedes Paket bringt alles mit, was es braucht. Nachgeladen wird nichts. Es gibt sie bei den [Releases](https://github.com/ittrail/werkbank-headless/releases). Unter Windows und macOS sind die Programme darin von der IT-Trail GmbH signiert, Node von seinem Hersteller. Die Archive selbst und die Pakete für Linux tragen keine Signatur. Vergleiche darum nach dem Herunterladen die Prüfsumme mit `SHA256SUMS`.

**Linux und macOS**
```sh
tar xzf werkbank-dienst-<Version>-<System>.tar.gz
./werkbank-dienst-<Version>-<System>/install.sh
```
Installiert nach `~/.local`, mit `sudo` für alle Konten nach `/usr/local`. Unter Debian und Ubuntu geht auch `sudo apt install ./werkbank-dienst_<Version>_<amd64|arm64>.deb`.

Hast du das Paket auf dem Mac mit dem Browser geladen, prüft macOS beim ersten Aufruf bei Apple, ob die Programme beglaubigt sind. Dafür braucht der Mac dieses eine Mal Internet. Dabei kann ein Fenster fragen, ob du „node“ wirklich öffnen möchtest. Steht darin, dass Apple keine Malware gefunden hat, wähle „Öffnen“. `install.sh` sagt es dir vorher und wartet so lange.

**Windows**, in einem entpackten Paket und ohne Administratorrechte:
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```
Installiert nach `%LOCALAPPDATA%\Programs\werkbank-dienst`. Der Befehl `werkbank` geht in jedem Terminal, das du danach öffnest.

Zum Aktualisieren rufst du die Installation aus dem neuen Paket auf. Verbindungen und Einstellungen bleiben. `uninstall.sh` und `uninstall.ps1` entfernen Dienst und Programm, den Datenordner lassen sie liegen.

## Zum ersten Mal verbinden

```sh
werkbank service install   # im Hintergrund laufen, auch nach einem Neustart
werkbank doctor            # passt alles? Sonst steht da, was zu tun ist
werkbank pair              # Handy oder anderen PC einladen
```

1. `pair` fragt, welche Projekte die andere Seite sieht und ob sie nur ansehen oder auch arbeiten darf.
2. Danach stehen ein QR-Code und ein Link auf dem Schirm. Scanne den Code mit der App am Handy, oder öffne den Link auf dem anderen PC. Er gilt 15 Minuten und für genau eine Verbindung.
3. Beide Seiten zeigen sechs Ziffern. Vergleiche sie und bestätige auf beiden Seiten. Erst dann ist etwas zu sehen.

Ist das Fenster für den QR-Code zu klein, steht der Link allein da und daneben, wie groß es sein müsste. Schließt du das Terminal, gilt die Einladung nicht mehr.

**Hast du die Einladung auf dem anderen PC erstellt,** nimmst du sie hier mit `werkbank join` an und fügst den Link ein, wenn der Befehl danach fragt.

**Zwei Dienste miteinander zu verbinden bringt nichts.** Ein Dienst lässt sich bedienen, ruft aber selbst niemanden an. Auf einer der beiden Seiten braucht es eine Werkbank mit Fenster oder die App.

**Proxy:** Er vermittelt die Verbindung. Voreingestellt ist der öffentliche Proxy, den die IT-Trail GmbH betreibt. Er bleibt bis auf Weiteres online, kann aber jederzeit offline gehen. Eine Garantie für den Betrieb gibt es nicht. Wer unabhängig sein will, betreibt einen eigenen mit [werkbank-proxy](https://github.com/ittrail/werkbank-proxy). Für den öffentlichen ist nichts einzutragen: Sein Zugangscode ist eingebaut, gehört zu diesem Proxy und ist kein Geheimnis. Meldet Werkbank, dass er deine Fassung nicht mehr annimmt, installiere die neueste.

**Anderer Proxy, eigener Zugangscode:** Einen anderen Proxy stellst du mit `werkbank config proxy https://…` ein. Verlangt er einen Zugangscode, bekommst du ihn vom Betreiber. `pair` fragt von selbst danach, wenn er fehlt oder nicht stimmt. Eintragen und ändern lässt er sich mit `werkbank config proxy-code`. Der Befehl fragt ihn verdeckt ab und fragt den Proxy gleich, ob er stimmt. Einladungen über diesen Proxy enthalten ihn, damit die andere Seite ihn nicht auch noch eintippen muss. Er läuft nicht ab, anders als die Einladung: Schick solche Links nur Leuten, die den Proxy benutzen dürfen.

## Als Dienst

Der Dienst läuft in deinem Konto, nie als root oder SYSTEM. Dort ist Claude angemeldet, und dort liegen deine Projekte.

| System | `werkbank service install` | Alternative |
|---|---|---|
| Windows | Windows-Dienst, startet mit dem PC. Windows verlangt dafür das Kennwort deines Kontos und Administratorrechte. Werkbank reicht das Kennwort nur weiter und behält es nicht. | `--at-logon`: Aufgabe bei der Anmeldung, ohne Kennwort. Der Weg für Konten mit PIN oder Passkey. |
| Linux | Benutzerdienst von systemd, läuft auch ohne Anmeldung | `sudo werkbank service install --system`: startet mit dem Rechner und läuft trotzdem in deinem Konto |
| macOS | startet, sobald du dich am Bildschirm anmeldest | `sudo werkbank service install --system`: startet mit dem Mac |

**macOS mit `--system`:** Die Anmeldung von Claude liegt auf dem Mac im Schlüsselbund, und den kann ein Dienst ohne Anmeldung am Bildschirm nicht öffnen. Melde dich darum einmal über SSH mit `claude auth login` an. Dann liegt die Anmeldung in einer Datei, die nur dein Konto lesen kann. `werkbank doctor` sagt dir, ob das nötig ist.

**Umlaute unter Linux:** Meldest du dich über SSH an, kommt oft die Sprache deines eigenen Rechners mit. Kennt der andere sie nicht, ergänzt `service install` für den Dienst `LC_CTYPE=C.UTF-8`, damit Umlaute in seinen Terminals richtig ankommen.

**Ohne systemd,** etwa in einem Container, startest du `werkbank run`. Es bleibt im Vordergrund und endet sauber bei SIGTERM.

Beim Beenden und Neustarten enden auch die Agents darin. Arbeiten gerade welche, fragt der Befehl vorher. Ihre Sitzungen lassen sich danach fortsetzen.

**Vom Handy oder einem anderen PC aus:** Ein Terminal, das du dort öffnest, läuft im Dienst und endet mit ihm. `werkbank service restart` geht trotzdem, der Dienst kommt nach ein paar Sekunden von selbst wieder. `stop`, `install` und `uninstall`, das Aktualisieren und das Entfernen lehnt Werkbank dort ab, auch mit `apt`: Der Dienst bliebe aus, und du kämst nicht mehr an den Rechner. Ruf sie am Rechner selbst oder über SSH auf.

Hast du Werkbank erst mit `werkbank run` ausprobiert und das Terminal ist noch offen, fragt `service install`, ob es diesen Dienst beenden darf.

**Verbrauch, Limits und Zeitpläne** stehen auf den Geräten, von denen aus du den Dienst bedienst. Der Dienst zählt die Tokens in den Verläufen auf seinem Rechner und reicht die Limits des Claude-Kontos weiter, das dort angemeldet ist. Bleibt eine Sitzung an einem Limit stehen, kannst du sie danach weiterarbeiten lassen, und Aufträge können zu festen Zeiten von selbst starten. Beides geschieht im Dienst, dein PC oder Handy darf dann aus sein.

## Befehle

Jeder Befehl erklärt sich mit `--help`. Die Ausgabe ist deutsch oder englisch wie dein System, sonst `--lang de|en`.

| Befehl | tut |
|---|---|
| `werkbank status` | zeigt, ob der Dienst läuft und wer verbunden ist |
| `werkbank pair [--projects all\|<Namen>] [--level view\|work] [--limits on\|off] [--no-qr]` | lädt ein Handy oder einen anderen PC ein |
| `werkbank join` | nimmt eine Einladung an |
| `werkbank peers` | zeigt alle Verbindungen und was sie dürfen |
| `werkbank share [<Name>]` | ändert, was eine Verbindung sehen und tun darf; gilt sofort. `--limits on\|off` zeigt oder verbirgt die Limits deines Claude-Kontos |
| `werkbank rename <Name> <neuer Name>` | gibt einer Verbindung einen anderen Namen |
| `werkbank unpair [<Name>]` | trennt eine Verbindung, für beide Seiten |
| `werkbank projects [--all]` | zeigt, was dieser Rechner anbietet |
| `werkbank project add <Ordner> [--name <Name>]` | nimmt einen Ordner als Projekt auf |
| `werkbank project hide\|show <Name>` | blendet ein Projekt aus und wieder ein |
| `werkbank config [<Einstellung> [<Wert>]]` | zeigt und ändert Einstellungen, `--reset` stellt die Vorgabe wieder her |
| `werkbank service install\|uninstall\|start\|stop\|restart\|status` | richtet den Dienst ein und steuert ihn |
| `werkbank run` | läuft in diesem Terminal statt als Dienst |
| `werkbank logs [-f] [-n <Zahl>]` | zeigt das Protokoll |
| `werkbank doctor` | prüft Claude, Proxy, Zugangscode, Schlüssel, Rechte, Terminal, Uhrzeit und Dienst |
| `werkbank completion bash\|zsh\|fish\|powershell` | gibt die Vervollständigung für deine Shell aus |

**In Skripten:** Mit `--json` kommt die Ausgabe als JSON, Fehler auch. Was nachfragt, braucht dann seine Schalter, etwa `--projects` und `--level`, oder `--yes`. Koppeln geht nur in einem Terminal, weil dort jemand die Ziffern vergleichen muss. Ausgang: 0 gut, 1 ging nicht oder jemand hat Nein gesagt, 2 falsch aufgerufen, 3 der Dienst läuft nicht. `werkbank run` endet mit 4, wenn ein neuer Versuch nichts ändern würde, und mit 5, wenn ihn sein Aufseher gleich neu starten soll.

**Einstellungen:** `name`, `connections`, `proxy`, `proxy-code`, `claude-path`, `claude-args`, `park-after`, `project-folders`, `language`. Was sie bedeuten, steht in `werkbank config --help`.

## Sicherheit

**Was offen ist.** Nach der Installation sind Verbindungen aus. Der Dienst öffnet keinen Port, weder im Netz noch auf 127.0.0.1. Er verbindet sich selbst zum Proxy, und der sieht nur verschlüsselte Daten.

**Was die sechs Ziffern leisten.** Wer den Link abfängt, kann sich damit melden, aber nicht unbemerkt dazwischensetzen: Dann stimmen die Ziffern nicht überein. Vergleiche sie also wirklich, am besten am Telefon oder nebeneinander. Überspringen lassen sie sich nicht.

**Wer arbeiten darf, darf alles, was dein Konto darf.** Die Auswahl der Projekte begrenzt, was die andere Seite sieht. Sie sperrt niemanden ein: Wer hier ein Terminal bedient, kommt an jede Datei deines Kontos, auch an den Schlüssel dieser Werkbank. Gib dieses Recht dir selbst und Menschen, denen du deinen entsperrten Rechner überlassen würdest. Für alle anderen gibt es „nur ansehen“.

**„Trust this folder?“** Diese Frage stellt Claude beim ersten Start in einem Ordner mit Git. Der Dienst beantwortet sie nie für dich. Die Sitzung wartet, bis du sie im Terminal deiner Werkbank oder am Handy beantwortest.

**Wo die Schlüssel liegen.** Unter Windows verschlüsselt sie DPAPI mit deinem Windows-Konto, wie in der Desktop-App. Unter Linux und macOS liegt der Schlüssel dazu in der Datei `schluessel` im Datenordner, lesbar nur für dein Konto. Einen Schlüsselbund kann ein Dienst nicht öffnen, solange ihn kein Mensch entsperrt. Das schützt vor anderen Konten und davor, dass jemand nur die Datei mit den Verbindungen kopiert. Es schützt nicht vor root und nicht vor jemandem, der den ganzen Datenordner hat, zum Beispiel aus einer Datensicherung. Ist ein Rechner verloren oder eine Sicherung in fremden Händen, trenne die Verbindung auf der anderen Seite. Fehlt die Datei nach dem Zurückspielen einer Sicherung, sagt `werkbank status`, wie es weitergeht.

**Link und QR-Code** stehen nur in dem Terminal, das die Einladung gestartet hat, und verschwinden nach der Kopplung vom Schirm. Sie stehen nie im Protokoll. Zwei Ausnahmen hast du selbst in der Hand:
- `werkbank pair --json` gibt den Link aus. Wer die Ausgabe mitschreibt, hat ihn damit auch.
- `werkbank join <Link>` schreibt den Link in den Verlauf deiner Shell, und er steht kurz in der Prozessliste. Ohne Argument fragt `join` danach. Unter Linux und macOS nimmt `werkbank join -` ihn auch von stdin.

**Das Protokoll** nennt keine Namen, Ordner, Ziffern, Links und Inhalte. Es ist in der Größe begrenzt.

## Dateien

| System | Datenordner |
|---|---|
| Windows | `%USERPROFILE%\Werkbank-Dienst` |
| Linux, macOS | `~/.local/share/werkbank`, oder unter `$XDG_DATA_HOME` |

`WERKBANK_DATA` legt einen anderen Ordner fest. Der Ordner der Desktop-App ist ein eigener, beide können nebeneinander laufen und sehen dieselben Claude-Sitzungen. Was gerade in der anderen läuft, erscheint als „läuft in einem anderen Terminal“.

Ist eine Datei mit Einstellungen oder Verbindungen beschädigt, startet der Dienst trotzdem und hebt das Original daneben auf. `werkbank status` weist darauf hin, bis du es löschst.

## Die Repos

| Repo | Inhalt |
|---|---|
| [werkbank](https://github.com/ittrail/werkbank) | Das Programm mit Fenster und der Kern, den dieser Dienst mitbenutzt |
| **werkbank-headless** (dieses) | Der Dienst ohne Fenster für Windows, macOS und Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | Der Vermittler, über den die Geräte einander finden |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | Der gemeinsame Rust-Kern der beiden Apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | Die App für iPhone und iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | Die App für Android |

## Aus dem Quelltext bauen

Du brauchst Node.js 24 oder neuer, in den Paketen steckt 24.24. Ältere Fassungen sind nicht vorgesehen: Mit 22.14 übersieht der Dienst unter Windows eine Verknüpfung auf den Ordner der Desktop-App, und gleich nach einem harten Beenden kann er seine eigenen Dateien manchmal nicht öffnen. Der Kern kommt aus dem Quelltext von `werkbank`, der darum daneben liegen muss. Ein `npm ci` dort ist nicht nötig. Liegt er woanders, zeigt `WERKBANK_QUELLE` beim Bauen dorthin.

```sh
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-headless.git
cd werkbank-headless
npm ci
npm run build                      # nach dist/
node dist/werkbank.js run          # in diesem Terminal ausprobieren
```

| Befehl | Zweck |
|---|---|
| `npm run typecheck`, `npm test` | Typen und Einheiten |
| `npm run praxis` | Echter Dienst, echter Proxy, zweiter Kern als Gegenstelle. Braucht [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) daneben, gebaut mit `npm ci && npm run build` |
| `node scripts/paket.mjs win-x64` | Das Paket für dieses System, nach `release/`. Ohne Ziel baut es alle fünf. `linux-*` braucht Docker, `win-x64` braucht Windows |

Die Pakete sind unsigniert, solange die Angaben zum Signieren nicht in der Umgebung stehen ([docs/DIENST.md](docs/DIENST.md), „Signieren“). Die Tests kommen nicht über diesen Rechner hinaus: `test/nur-lokal.cjs` beendet jeden Prozess, der etwas anderes als localhost anwählt.

Der Bauplan mit den Gründen steht in [docs/DIENST.md](docs/DIENST.md), das Protokoll und die Kopplung in `docs/VERBINDUNGEN.md` im Repo `werkbank`.

## Lizenz

[MIT](LICENSE). Die Pakete enthalten auch Software unter anderen Lizenzen: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

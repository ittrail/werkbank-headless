# Werkbank ohne Fenster: der Dienst

Ein Rechner ohne Bildschirm wird zur Werkbank-Quelle. Der Dienst findet dort Claude-Sitzungen und Projekte, führt Terminals und Agents aus und bietet das alles über die bestehenden Verbindungen an (`werkbank/docs/VERBINDUNGEN.md`). Bedient wird er von einer Werkbank auf einem anderen PC oder von der App am Handy. Für beide sieht er aus wie jeder andere PC.

## Grundsätze
- **Kein zweites Protokoll, keine zweite Freigabe.** Der Dienst nimmt den Kern (`werkbank/src/kern`, Vertrag in `werkbank/docs/KERN.md`) und den Hub, wie sie sind. Er öffnet keinen Port nach außen und keinen auf 127.0.0.1.
- **Er läuft als der Mensch, nicht als root oder SYSTEM.** Claude ist in dessen Konto angemeldet, die Verläufe liegen in dessen Ordner, und wer „arbeiten“ darf, darf alles, was dieses Konto darf.
- **Nichts ist offen, bis jemand koppelt.** Nach der Installation sind die Verbindungen aus. `werkbank pair` oder `werkbank join` schaltet sie ein.
- **Er lässt sich bedienen, ruft aber selbst niemanden an** (`dials: false`). An ihm sitzt niemand, der etwas von drüben sehen wollte. Wen es gibt, erfährt er, sobald sich eine Werkbank oder die App bei ihm meldet. Zwei Dienste miteinander zu koppeln bringt darum nichts: Beide warten, und jeder zeigt den anderen als still. Nach dem Koppeln wartet die Befehlszeile sechs Sekunden auf den ersten Anruf und sagt sonst, woran es liegen kann; `peers` sagt dasselbe, solange noch nie einer kam. Meldet nur der Proxy eine Trennung und kann sie nicht belegen, zeigt `peers` das als seine Behauptung; der Eintrag bleibt.
- **Beide Menschen vergleichen sechs Ziffern**, auch hier. Es gibt keinen Schalter, der das überspringt.

## Bausteine
| Datei | Inhalt |
|---|---|
| `src/dienst.ts` | Hauptprogramm des Dienstes: `Umgebung` für den Kern, Sperre gegen zwei Dienste im selben Datenordner, Herunterfahren |
| `src/tresor.ts` | verschlüsselt Schlüssel und Passwörter: Windows DPAPI (koffi), sonst AES-256-GCM mit eigener Schlüsseldatei |
| `src/leitung.ts` | örtliche Steuerleitung zwischen CLI und Dienst |
| `src/rechte.ts`, `src/macos.ts`, `src/windows.ts` | wer außer diesem Konto an eine Datei kommt: Rechtebits, Zugriffslisten auf macOS und Windows |
| `src/stoerung.ts` | macht aus einem Fehler des Systems einen Satz: welche Datei, warum, was tun |
| `src/cli/*` | Befehle, Ausgabe, Fragen, QR-Code |
| `src/texte/{de,en}.json` | alle Texte. Unter `instead` stehen eigene Fassungen für Meldungen des Kerns, die für ein Fenster unter Windows geschrieben sind; `npm test` meldet, wenn eine fehlt |
| `einbau/{windows,linux,macos}` | Dienst einrichten, starten, entfernen; Pakete |

Den Kern bindet `package.json` als `"werkbank": "file:../werkbank"` ein; esbuild bündelt dessen Quellen mit. Liegt der Kern woanders, zeigt die Umgebungsvariable `WERKBANK_QUELLE` beim Bauen dorthin.

## Tresor
- Windows: DPAPI mit dem Konto des Benutzers. Derselbe Schutz wie in der Desktop-App.
- Linux und macOS: ein zufälliger Schlüssel in `<Daten>/schluessel` (0600, Ordner 0700). Ein Dienst ohne Anmeldung kann keinen Schlüsselbund öffnen, den ein Mensch erst entsperren müsste. Das schützt gegen andere Konten und gegen eine kopierte `remote.json`, nicht gegen jemanden mit root oder mit dem ganzen Datenordner. Das steht so in der README. Sind die Rechte weiter offen, verweigert der Dienst die Verbindungen und sagt, wie man es behebt.
- Lässt sich der gespeicherte Schlüssel nicht mehr entschlüsseln (Datei `schluessel` fehlt, Datenordner von einem anderen Windows-Konto), bleiben die Verbindungen zu. Ein neuer Schlüssel löst alle Kopplungen, darum entsteht er nur, wenn jemand Verbindungen eigens mit `config connections off` und `on` neu einschaltet. `pair`, `join` und ein bloßes `on` lehnen ab und sagen das. Liegt die alte Datei wieder da, genügt ein Neustart des Dienstes. Ein Zugangscode, der mit der verlorenen Datei verschlüsselt war, ist ebenfalls neu einzutragen; `status` sagt es.

## Steuerleitung
Named Pipe `\\.\pipe\werkbank-<Prüfsumme des Datenordners>` oder Unix-Socket `<Daten>/dienst.sock` (0600), zeilenweise JSON. In `<Daten>/dienst.token` stehen ein Geheimnis (32 Byte, nur für dieses Konto lesbar, bei jedem Start neu) und die Adresse der Leitung. Vor dem ersten Befehl beweisen beide Seiten mit HMAC-SHA256 über zwei frische Zufallswerte, dass sie es kennen. Das Geheimnis selbst geht nie über die Leitung: Eine Pipe mit diesem Namen könnte unter Windows auch ein anderes Konto anlegen, solange der Dienst nicht läuft. Ist der Name belegt, hängt er einen zufälligen an; die Befehlszeile liest die Adresse aus der Datei. Ist der Pfad des Sockets zu lang für das System, liegt er in `$XDG_RUNTIME_DIR` oder im Temp-Ordner in einem Verzeichnis mit 0700.
Zeilen sind begrenzt: vor dem Ausweis 1 KB, Befehle 1 MB, Antworten 32 MB.
Hält jemand die Adresse offen und bleibt still, ist meist der Rechner ausgelastet. Nach 5 Sekunden sagt die Befehlszeile auf stderr, dass sie weiter wartet, nach 60 gibt sie auf. Umgekehrt lässt ihr der Dienst 30 Sekunden für den Ausweis. Ist kein Dienst da, steht das sofort fest.
Ein Befehl, der etwas ändert, meldet erst dann Erfolg, wenn es auf der Platte steht. Sonst gilt die Änderung im laufenden Dienst, der Befehl endet mit 1 und sagt es, und der Kern versucht weiter, sie zu speichern.
Befehle: `status`, `pair{share}`, `join{link,share}`, `confirm{same}`, `cancel`, `peers`, `share{id,rule}`, `rename{id,name}`, `remove{id}`, `projects`, `projectAdd`, `projectHide`, `config`, `setup{…}`, `access{code}`, `enable{on}`, `doctor`, `watch` (Strom von `RemoteState`), `stop`.

## Datenordner
- Er und alles Geheime darin sind nur für dieses Konto da. Unter Windows führt der ganze Pfad auch durch einen verschlossenen Ordner; darum zählen dort die Rechte jeder Datei darin. Der Start macht zu weite eng, `doctor` nennt sie im laufenden Betrieb. Auf macOS zählen dabei auch Zugriffslisten: Der Dienst nimmt sie vom Ordner und von seinen eigenen Dateien, ein bloßes Verbot darf bleiben.
- Der Ordner der Desktop-App ist tabu, auch über eine Verknüpfung oder anders geschrieben.
- Was ein weggerissener Start liegen ließ (`.schluessel.<uuid>`, `.dienst.token.<uuid>`), räumt der nächste weg, sobald er die Sperre hat.
- Eine beschädigte `werkbank.json` oder `remote.json` hält den Dienst nicht auf. Das Original bleibt als `….defekt-<Zeit>` liegen, `status` und `doctor` weisen darauf hin, bis es jemand löscht. Regeln dazu in `werkbank/docs/KERN.md`.
- Ins Protokoll kommen von einem Fehler des Systems nur Kennung, Aufruf und Stapel. Heim-, Daten- und Projektordner werden wörtlich ersetzt, bevor die allgemeinen Muster für Pfade greifen, unter Windows mit beiden Schrägstrichen und in jeder Groß- und Kleinschreibung. Steht ein Pfad ohne Anführungszeichen im Satz, reicht er bis zum Wort nach dem letzten Schrägstrich der Zeile: Lieber verschwindet ein Wort zu viel als ein Ordnername zu wenig.

## Befehle
Englische Befehlswörter, Ausgabe in der Sprache des Systems (de/en, `--lang`). Jeder Befehl hat `--help` und, wo es Daten gibt, `--json`. Exitcodes: 0 gut, 1 ging nicht, 2 falsch aufgerufen, 3 Dienst läuft nicht. Auch wer eine Rückfrage mit Nein beantwortet, bekommt 1: Sonst tauschte `install.sh` das Programm unter einem Dienst aus, der weiterläuft. `run` kennt dazu 4: So kann der Dienst hier nie starten (Datenordner belegt, fremd oder ohne Rechte, ein Ordner am Platz einer Datei, ein Dateisystem ohne Sperren), ein neuer Versuch hilft nicht. systemd und der Windows-Dienst starten ihn dann nicht noch einmal. Eine volle Platte beim Start endet mit 1: Sobald Platz ist, kommt er von selbst wieder.

| Befehl | tut |
|---|---|
| `werkbank status` | Läuft der Dienst, seit wann, Name, Proxy, Verbindungen, laufende Agents |
| `werkbank pair [--projects all\|<Name,…>] [--level view\|work] [--no-qr]` | Einladung: zeigt **QR-Code, Link und Restzeit**, dann die sechs Ziffern und fragt „Stimmt überein?“ |
| `werkbank join [<Link>]` | nimmt eine Einladung an, die an einem anderen PC erstellt wurde. Ohne Link fragt der Befehl danach, `join -` liest ihn von stdin (Linux und macOS) |
| `werkbank peers`, `share <Name>`, `rename <Name> <neu>`, `unpair <Name>` | Verbindungen ansehen, Freigabe ändern, umbenennen, trennen |
| `werkbank projects`, `project add <Ordner> [--name]`, `project hide\|show <Name>` | was dieser Rechner anbietet |
| `werkbank config [<Schlüssel> [<Wert>]]` | Name, Verbindungen an oder aus, Proxy und Zugangscode, Claude-Pfad und -Argumente, Parken nach Minuten, Projektordner, Sprache |
| `werkbank service install\|uninstall\|start\|stop\|restart\|status` | als Dienst einrichten |
| `werkbank run` | im Vordergrund laufen (so starten ihn auch systemd, launchd und der Windows-Dienst) |
| `werkbank logs [-f]`, `doctor`, `version` | nachsehen, prüfen |
| `werkbank completion bash\|zsh\|fish\|powershell` | Vervollständigung mit Tab, auch für Namen von Projekten und Gegenstellen |

**„Trust this folder?“** fragt Claude beim ersten Start in einem Ordner mit Git. Der Dienst beantwortet das nie. Die Sitzung hat noch keine Statusdatei und gilt solange als offen und arbeitend: Sie wird nicht geparkt, `service stop` fragt vorher, und die Frage steht im Terminal der Gegenstelle.

**Fragen statt raten:** Ohne `--projects` und `--level` fragt `pair` in einem Terminal nach, mit demselben Warntext wie die Desktop-App. Ohne Terminal (Skript, Pipe) ist das ein Fehler mit Hinweis. Die Ziffern lassen sich nur in einem Terminal bestätigen. `join` fragt nach dem Link, wenn er fehlt, damit er nicht in der Befehlsgeschichte stehen muss.

**QR-Code:** Inhalt ist genau der Magic Link. Halbblöcke (▀▄█) mit vier Modulen Rand, in engen Fenstern bis hinunter zu einem, dunkel auf hell unabhängig vom Farbschema des Terminals; ohne UTF-8 in ASCII. Passt er nicht in Breite oder Höhe, steht statt eines zerrissenen Codes nur der Link und der Hinweis, das Fenster größer zu machen. Auf die Platte und ins Protokoll kommt er nie, und nach der Kopplung verschwindet er vom Bildschirm.

**Zugangscode des Proxys:** Am Standardproxy meldet sich Werkbank mit dem eingebauten öffentlichen Code an (`accessFor`). Er gehört zu diesem öffentlichen Proxy und ist kein Geheimnis. Den Proxy betreibt die IT-Trail GmbH; er bleibt bis auf Weiteres online, kann aber jederzeit offline gehen, eine Garantie für den Betrieb gibt es nicht. `config` zeigt dort beim Zugangscode „nicht nötig“. Lehnt er ihn ab, ist die Fassung zu alt (`remote.relayCodeExpired`): `pair`, `status` und `doctor` raten zur neuesten, und niemand wird nach einem Code gefragt. Ein eigener geht auch dort vor; nimmt der Proxy ihn nicht mehr an, entfernt ihn `pair` nach einer leeren Eingabe.

Hat der Betreiber eines anderen Proxys einen gesetzt, fragt `werkbank config proxy-code` ihn verdeckt ab (`hub.setup({ code })`, leer entfernt ihn); angezeigt wird nur, ob einer gespeichert ist. Vor dem Speichern meldet sich der Dienst mit einem Wegwerf-Ausweis und diesem Code beim Proxy an: Einen falschen lehnt der Befehl ab, statt einen richtigen damit zu überschreiben. Ohne Code oder mit einem falschen antwortet der Proxy mit 4008; `pair` fragt dann gleich danach, `join`, `status` und `doctor` sagen, woran es liegt. Im Magic Link und im QR-Code reist er mit (`…~<Code>`), das macht der Hub. Am Standardproxy ist es immer der öffentliche, nie der eigene. Ob ein eigener darin steckt, sagt `pairing.ownCode`, und nur dann warnt `pair` davor, den Link weiterzugeben. Beide sind damit länger: Der QR-Code muss auch dann passen (Code bis 64 Zeichen).

`doctor` prüft und sagt, was zu tun ist: Claude gefunden und angemeldet, Proxy erreichbar, Proxy nimmt diesen Rechner an (auch bevor Verbindungen an sind), Tresor geht, Rechte der Dateien, Terminal startet, Dienst eingerichtet, Uhrzeit. Er legt dabei nichts an, auch keinen Schlüssel. Mit sudo aufgerufen lehnt er ab, wenn kein Dienst antwortet: Geprüft würde sonst das Konto von root.
Sonst liefert `doctor --json` immer `checks`, auch wenn der Dienst nicht antwortet oder sich der Aufseher des Systems nicht fragen lässt; beides ist selbst ein Befund (`running`, `service`). Kam etwas nur nicht rechtzeitig (Claude und Terminal 30 Sekunden), ist das eine Warnung mit der Zeit darin und heißt nicht kaputt: Ob ein Programm hängt oder der Rechner ausgelastet ist, lässt sich nicht unterscheiden. Eine Frist zählt nur, solange der Prozess selbst drankommt (`src/frist.ts`): Unter Windows steht er, während das System ein Programm startet und prüft.

Lässt sich der Aufseher nicht fragen, sagt `service status` trotzdem, was der Dienst selbst antwortet, und `service stop` beendet ihn über die Steuerleitung. In `service status --json` ist `installed` dann `null`, und `problem` nennt den Grund.

## Als Dienst
- **Windows:** ein echter Windows-Dienst (`Werkbank`), startet mit dem PC, auch ohne Anmeldung. Er läuft im Konto des Benutzers; dafür verlangt Windows dessen Kennwort. `service install` fragt es verdeckt ab, reicht es nur an den Dienstmanager weiter und behält es nicht. Es steht nie in einer Befehlszeile. Der Dienst selbst ist ein kleines C#-Programm (`einbau/windows/WerkbankDienst.cs`, .NET Framework, mit `csc` gebaut), das `werkbank run` startet, überwacht, bei Absturz mit wachsendem Abstand neu startet und beim Stoppen sauber beendet. Ohne Kennwort (Konto mit PIN oder Passkey): `service install --at-logon` als Aufgabe bei der Anmeldung.
- **Linux:** systemd. Als Benutzerdienst mit `loginctl enable-linger`, damit er ohne Anmeldung läuft; mit `sudo werkbank service install --system` als Systemdienst mit `User=`. Einheit mit `Restart=on-failure`, `KillMode=mixed`, ohne Härtung, die Claude den Zugriff auf seine Projekte nähme.
- **macOS:** LaunchAgent im Konto des Benutzers; `sudo werkbank service install --system` legt einen LaunchDaemon mit `UserName` an, der ohne Anmeldung läuft. Auf macOS liegt die Anmeldung von Claude im Schlüsselbund, und den kann ein LaunchDaemon nicht öffnen (geprüft). Wer sich einmal über SSH mit `claude auth login` anmeldet, hat sie in einer Datei, und die liest er. `doctor` sagt, ob das nötig ist. Was der Dienst vor seinem eigenen Protokoll meldet, steht in `~/Library/Logs`, beim LaunchDaemon in `/Library/Logs`.

Ein Neustart des Dienstes beendet die Agents darin. `stop`, `restart` und `uninstall` sagen vorher, wie viele gerade arbeiten, und fragen.

**Aufruf aus einem Terminal des Dienstes** (vom Handy, von einer Gegenstelle, von einem Agent): Mit dem Dienst endet auch der Aufruf, unter Windows durch das Auftragsobjekt, unter Linux durch `KillMode=mixed`, unter macOS mit dem Terminal. Anhalten und danach selbst wieder starten geht von dort nicht.
- Erkannt wird es an `WERKBANK_SERVICE_PID`. Der Dienst gibt die Variable über `terminalEnv` an seine Terminals, verglichen wird sie mit der Nummer, die er über die Steuerleitung nennt. Wo sudo sie wegnimmt, zählen die Vorfahren des Prozesses und unter Linux die Steuergruppe (`inside` in `einbau/gemeinsam.ts`).
- `restart` geht: Unter Windows und macOS beendet sich der Dienst mit Ausgang 5, und sein Aufseher startet ihn sofort wieder. Unter Linux führt systemd den Neustart allein zu Ende.
- `stop`, `install`, `uninstall`, `install.sh`, `install.ps1` und ihre Gegenstücke lehnen ab, bevor sich etwas ändert, und nennen den Weg von außen. Das `.deb` tut es in `preinst` und `prerm`, dpkg lässt dann die alte Fassung stehen.

Stürzt der Dienst bei jedem Start ab, antwortet er nicht, aber der Aufseher versucht es weiter. `stop` hält auch dann den Aufseher an.

Kann er beim Start eine Datei nicht lesen, weil sie gerade ein anderes Programm festhält (Virenschutz, Datensicherung), endet er mit 1, und der Aufseher versucht es wieder. Fehlen die Rechte, endet er mit 4.

Läuft in einem Terminal schon `werkbank run`, fragt `install`, ob es ihn beenden darf, und `start` lehnt ab: Neben ihm käme der eingerichtete nicht hoch. `stop` beendet auch ihn. Kommt der neue Dienst nicht hoch, nimmt `install` die Einrichtung wieder zurück, wenn es vorher keine gab. Nicht hoch heißt: Nach 30 Sekunden antwortet er nicht, und der Aufseher meldet auch keinen laufenden Prozess. Solange der Prozess lebt, wird bis zu 3 Minuten gewartet, mit einer Zeile, die das sagt.

## Pakete
Jedes Paket bringt seine eigene Node-Laufzeit und die nativen Module mit, nichts wird nachgeladen.
- Windows x64: ZIP und `install.ps1`; Programm nach `%LOCALAPPDATA%\Programs\werkbank-dienst`, `werkbank` in den PATH des Benutzers. Gibt es den Befehl schon, wird nichts überschrieben.
- Linux x64 und arm64: `.tar.gz` mit `install.sh` (nach `~/.local`) und `.deb`. glibc ab 2.28.
- macOS arm64 und x64: `.tar.gz` mit `install.sh`.
Dazu `SHA256SUMS` und für die Seite mit den Downloads `pakete.json`: Dateiname, Größe, SHA-256, System und Voraussetzung. Beide nennen alles, was zu dieser Fassung in `release/` liegt, auch von einem anderen Rechner dorthin Kopiertes.

### Signieren
`scripts/paket.mjs` signiert, bevor es packt und die Prüfsummen bildet. Ohne Zugang in der Umgebung baut es unsigniert und nennt die Dateien, die dran wären. Was sein Hersteller signiert hat, bleibt Zeichen für Zeichen, wie es ist: `node`, unter Windows auch `conpty.dll` und `OpenConsole.exe`. Die Ersatzprogramme der Prüfungen signiert es nie.

**Windows:** Azure Artifact Signing. Neun Dateien je Bau: `WerkbankDienst.exe`, fünf aus node-pty, eine aus koffi, `install.ps1` und `uninstall.ps1`. Sie zählen gegen das Kontingent im Monat, darum nur für endgültige Fassungen. Zugang: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` und `AZURE_CLIENT_SECRET`, nur für diesen einen Aufruf gesetzt. Dazu nennen `WERKBANK_SIGNIERENDPUNKT`, `WERKBANK_SIGNIERKONTO` und `WERKBANK_SIGNIERPROFIL` Adresse, Konto und Zertifikatsprofil und `WERKBANK_SIGNIERBIBLIOTHEK` den Pfad zu `Azure.CodeSigning.Dlib.dll` (NuGet-Paket Microsoft.ArtifactSigning.Client). Es sind dieselben Namen wie im Repo `werkbank`; fehlt einer, bricht der Bau ab. `signtool.exe` findet das Skript im Windows SDK, `WERKBANK_SIGNTOOL` nennt einen anderen Ort.

**macOS:** `WERKBANK_SIGNATUR=<Ordner mit Zertifikat und API-Schlüssel> node scripts/paket.mjs mac-arm64 mac-x64`, nur auf einem Mac. `signieren-mac.sh` legt für das Zertifikat „Developer ID Application“ aus diesem Ordner einen eigenen Schlüsselbund in einem eigenen Heimordner an und löscht beides danach. Signiert werden `pty.node`, `spawn-helper` und `koffi.node`, mit Hardened Runtime und ohne Ausnahme. Danach beglaubigt Apple alle Programme des Pakets, auch `node`; der Bericht liegt in `build/beglaubigung/`.
- Anheften (`stapler`) geht nur bei `.app`, `.pkg` und `.dmg`, nicht bei einzelnen Programmen und nicht bei `.tar.gz`. macOS fragt darum beim ersten Aufruf bei Apple nach. Das betrifft nur Pakete mit der Markierung „aus dem Internet“: Der Browser setzt sie, und `tar` gibt sie auf macOS 27 an alles weiter, was es auspackt. Die installierte Fassung trägt sie nicht mehr.
- Beim ersten Aufruf eines markierten Pakets kann macOS fragen, ob man „node“ öffnen will (gesehen auf 27.2: „Apple hat sie auf Malware überprüft und keine gefunden“). `install.sh` steht so lange still und sagt vorher, warum. Über SSH kam die Frage nicht, in einem abgelösten Lauf ohne Terminal schon. Prüfläufe nehmen darum unmarkierte Pakete, sonst wartet am Bildschirm des Macs ein Fenster.
- Ein `.pkg` ließe sich anheften, braucht aber ein eigenes Zertifikat „Developer ID Installer“.
- Apples Zwischenzertifikat „Developer ID Certification Authority“ (G2) findet `codesign` nur über die echte Suchliste, nicht im eigenen Schlüsselbund. Ohne es endet das Signieren mit `errSecInternalComponent`. Es ist öffentlich, gilt bis 17.9.2031 und gehört auf dem Mac, der baut, in den System-Schlüsselbund, ohne Vertrauenseinstellung:

```bash
# Hinzufügen
sudo security import /Applications/Xcode.app/Contents/SharedFrameworks/DVTFoundation.framework/Versions/A/Resources/DeveloperIDCA-G2.cer -k /Library/Keychains/System.keychain
# Entfernen
sudo security delete-certificate -Z 5B45F61068B29FCC8FFFF1A7E99B78DA9E9C4635 /Library/Keychains/System.keychain
```

SHA-256 `F16CD3C54C7F83CEA4BF1A3E6A0819C8AAA8E4A1528FD144715F350643D2DF3A`, SHA-1 `5B45F61068B29FCC8FFFF1A7E99B78DA9E9C4635`.

### Inhalt

Jedes ZIP und `.tar.gz` enthält die Liste `INHALT`. Installieren und Entfernen fassen nur an, was darin steht: Liegt im Zielordner etwas Fremdes, lehnt die Installation ab, beim Entfernen bleibt es liegen. Beide halten vorher jeden Dienst an, der aus diesem Ordner läuft, mit `sudo` auch die der anderen Konten. Sagt jemand auf die Rückfrage Nein, bleibt das Programm unverändert. Ein Dienst aus einem anderen Ordner (`.deb` neben `~/.local`) bleibt unberührt.

## Neben der Desktop-App
Läuft auf demselben PC auch die Desktop-App, haben beide getrennte Datenordner: `~/Werkbank` und unter Windows `~/Werkbank-Dienst`, sonst `${XDG_DATA_HOME:-~/.local/share}/werkbank`. Sie sehen dieselben Claude-Sitzungen; was in der anderen läuft, erscheint als „läuft in einem anderen Terminal“.

## Prüfen
- Einheiten: Tresor, Steuerleitung, Befehlszeile, QR (erzeugt und mit einem Leser wieder gelesen), Dienstdateien.
- `test/lebenslauf.test.ts`: der Dienst als eigener Prozess und was ihm im Datenordner begegnet: fremder Inhalt, fehlende Rechte, volle Platte, Ende im falschen Augenblick.
- `test/praxis.mjs`: echter Dienst + echter Proxy + zweiter Kern als Gegenstelle: koppeln, Projekte sehen, Terminal, Datei hin und her, Rechte wechseln, Leitung kappen, Dienst neu starten, trennen. Auf macOS, Linux (Container, x64 und arm64) und Windows.
- Paket: auf einem leeren System auspacken, `doctor`, koppeln, neu starten.

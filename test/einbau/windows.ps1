# Prüft den Dienst unter Windows mit eigenem Namen (WerkbankTest) in einem Wegwerf-Ordner und räumt danach alles weg.
#
#   powershell -ExecutionPolicy Bypass -File test\einbau\windows.ps1 -Pakete build\pruefung                 ohne Administratorrechte: Installation, Start bei der Anmeldung
#   powershell -ExecutionPolicy Bypass -File test\einbau\windows.ps1 -Pakete build\pruefung -Dienst         Terminal „Als Administrator“: nur der echte Windows-Dienst
#
#   powershell -ExecutionPolicy Bypass -File test\einbau\windows.ps1 -Echt release\werkbank-dienst-…-win-x64.zip   ohne Administratorrechte: das echte Programm mit install.ps1,
#                                                                                                             ein arbeitender Agent (Attrappe), Rückfragen, zweites Terminal, Rechte, Exitcodes
#
# -Dienst legt für die Prüfung ein eigenes Konto „WerkbankTest“ mit zufälligem Kennwort an und löscht es wieder, samt Profil. Das eigene Konto,
# sein Kennwort und eine vorhandene Werkbank bleiben unberührt. Den PATH des Benutzers ändert nur install.ps1 im Teil -Echt; er wird vorher in eine
# Datei gesichert und danach Zeichen für Zeichen verglichen. Bricht der Lauf ab, räumt ein Aufruf mit -NurAufraeumen auf, auch den PATH.
# -Protokoll schreibt die Ausgabe auch in eine Datei, in UTF-8. Tee-Object läse sie in der Zeichentabelle der Eingabeaufforderung und verlöre Zeichen.
param([string]$Pakete, [string]$Echt, [switch]$Dienst, [switch]$NurAufraeumen, [string]$Protokoll)
$ErrorActionPreference = 'Stop'
$name = 'WerkbankTest'; $kontrolle = "$name-Kontrolle"; $ordner = "$env:SystemDrive\WerkbankTest"; $hand = "$env:TEMP\wb hand"; $sicherung = "$env:TEMP\$name-PATH.txt"
# Als Text gälte der Name der Gruppe, und der heißt auf einem deutschen Windows „Administratoren“
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$utf8 = New-Object Text.UTF8Encoding $false; $uhr = [Diagnostics.Stopwatch]::StartNew()
if ($Protokoll) { $Protokoll = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Protokoll); [IO.File]::WriteAllText($Protokoll, '', (New-Object Text.UTF8Encoding $true)) }
function Write-Zeile([string]$text, [string]$farbe) {
  if ($farbe) { Write-Host $text -ForegroundColor $farbe } else { Write-Host $text }
  if ($Protokoll) { [IO.File]::AppendAllText($Protokoll, ($text -replace '\r?\n', "`r`n") + "`r`n", $utf8) }
}
# Node schreibt UTF-8, auch umgeleitet. Die Einstellung gilt für das ganze Terminal, also am Ende zurück
$zeichen = [Console]::OutputEncoding; try { [Console]::OutputEncoding = $utf8 } catch { }
function Stop-Lauf([int]$code) { try { [Console]::OutputEncoding = $zeichen } catch { }; exit $code }

$script:gut = 0; $script:schlecht = 0; $script:lage = $false
# $ja ist eine Bedingung oder mehrere mit Namen; dann steht bei einem Fehler da, welche nicht stimmte. Dazu die Lage, denn danach räumt der Lauf alles weg
function Test-Satz([string]$was, $ja, $mehr = '') {
  $falsch = @(if ($ja -is [Collections.IDictionary]) { $ja.Keys | Where-Object { -not $ja[$_] } } elseif (-not $ja) { '' })
  $was += " ($([int]$uhr.Elapsed.TotalSeconds) s)"
  if (-not $falsch.Count) { $script:gut++; Write-Zeile "  ok   $was"; return }
  $script:schlecht++; Write-Zeile "FEHLER $was" 'Red'
  foreach ($f in $falsch) { if ($f) { Write-Zeile "       falsch: $f" 'Red' } }
  if ("$mehr".Trim()) { Write-Zeile "$mehr".Trim() }
  if ($script:lage) { try { Show-Lage } catch { Write-Zeile "       Die Lage ließ sich nicht ganz lesen: $_" } }
}
# Was der Dienst, seine Protokolle und Windows gerade über ihn sagen. Von lauf.jsonl nur, was geschah, nicht die Umgebung
function Show-Lage {
  $d = Get-CimInstance Win32_Service -Filter "Name='$name'"; $k = Get-Item "HKLM:\SYSTEM\CurrentControlSet\Services\$name" -ErrorAction SilentlyContinue
  Write-Zeile "       Dienst: $(if ($d) { "$($d.State), Prozess $($d.ProcessId), letzter Exitcode $($d.ExitCode)/$($d.ServiceSpecificExitCode)" } else { 'keiner' })$(if ($k) { ", Eintrag in der Registrierung, DeleteFlag=$($k.GetValue('DeleteFlag'))" })"
  foreach ($p in Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$ordner\*" -or $_.ExecutablePath -like "$env:ProgramFiles\$name-Dienst\*" }) { Write-Zeile "       Prozess: $($p.ProcessId) unter $($p.ParentProcessId), $($p.Name), seit $($p.CreationDate.ToString('HH:mm:ss'))" }
  foreach ($z in Get-Lauf $daten | Select-Object -Last 8) { Write-Zeile "       lauf.jsonl: $($z | Select-Object e, um, pid, fassung, why, code, ok, agent | ConvertTo-Json -Compress)" }
  if (Test-Path "$daten\dienst-fehler.log") { foreach ($z in Get-Content "$daten\dienst-fehler.log" -Encoding UTF8 -Tail 10) { Write-Zeile "       dienst-fehler.log: $z" } }
  $e = @(Get-Hinweise) + @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager'; StartTime = $begonnen } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match $name })
  foreach ($z in $e | Sort-Object TimeCreated | Select-Object -Last 10) { Write-Zeile "       Ereignis $($z.Id) um $($z.TimeCreated.ToString('HH:mm:ss')): $($z.Message -replace '\s+', ' ')" }
}
$begonnen = Get-Date # Einträge früherer Läufe bleiben im Ereignisprotokoll
function Get-Hinweise { try { Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = $name; StartTime = $begonnen } -ErrorAction Stop } catch { } } # nichts eingetragen, oder die Quelle gibt es nicht
# Die Fristen sind großzügig, denn auf einem ausgelasteten PC dauert ein einziger Prozessstart bis zu zehn Sekunden, und das Ersatzprogramm braucht mehrere
function Wait-Bis([scriptblock]$ja, [int]$sekunden = 300) { $ende = (Get-Date).AddSeconds($sekunden); while ((Get-Date) -lt $ende) { if (& $ja) { return $true }; Start-Sleep -Milliseconds 300 }; return $false }
function Get-Lauf([string]$daten) { $f = "$daten\lauf.jsonl"; if (Test-Path $f) { @(Get-Content $f -Encoding UTF8 | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json }) } else { @() } }
function Get-Start([string]$daten) { , @(Get-Lauf $daten | Where-Object { $_.e -eq 'start' }) } # mit Komma: Ein einzelner Eintrag käme sonst ohne seine Liste an, und der hat kein Count
# Lässt das Ersatzprogramm mit diesem Ausgang enden. Erst schreiben, dann umbenennen: Eine noch leere Datei läse es als 0
function Set-Ausgang([int]$code) { [IO.File]::WriteAllText("$daten\tu.neu", "$code"); [IO.File]::Move("$daten\tu.neu", "$daten\tu") }
# Der Agent im Terminalprozess und was er im Hintergrund zurücklässt. Erst warten, bis es beide gibt: Sonst bewiese ihr Fehlen nichts
function Get-Kinder([string]$daten, $start) {
  Wait-Bis { @(Get-Lauf $daten | Where-Object { $_.e -eq 'agent' -and $_.pid -eq $start.pid }).Count -ge 1 } | Out-Null; $a = @(Get-Lauf $daten | Where-Object { $_.e -eq 'agent' -and $_.pid -eq $start.pid })
  if ($a) { @{ pid = $a[0].agent; um = $a[0].um }, @{ pid = $start.rest; um = $start.um } } else { , @(@{ pid = -1 }) }
}
function Test-Weg($kinder) { $kinder[0].pid -gt 0 -and -not @($kinder | Where-Object { Test-Lebt $_ }).Count }
# Die Nummer allein sagt nichts: Windows gibt sie oft binnen einer Minute einem fremden Prozess. Der hat aber erst begonnen, als sie schon im Protokoll stand
function Test-Lebt($wer) { $p = Get-Process -Id $wer.pid -ErrorAction SilentlyContinue; [bool]$p -and -not ($p.StartTime -and $p.StartTime.ToUniversalTime() -gt ([DateTime]$wer.um).ToUniversalTime()) }
# Windows PowerShell macht aus jeder Zeile auf stderr einen Fehler; hier zählen nur Text und Exitcode
function Invoke-Still([scriptblock]$tun) { $alt = $ErrorActionPreference; $ErrorActionPreference = 'Continue'; try { $text = (& $tun 2>&1 | Out-String); return @{ code = $LASTEXITCODE; text = $text } } finally { $ErrorActionPreference = $alt } }
# WerkbankDienst.exe ist kein Konsolenprogramm. In einem Block aufgerufen, wartet PowerShell nicht auf sein Ende und liefert den Exitcode des vorigen Programms
function Invoke-Dienstprogramm([string]$datei, [string]$was, [int]$sekunden = 300) {
  $i = New-Object Diagnostics.ProcessStartInfo $datei, $was -Property @{ UseShellExecute = $false; RedirectStandardOutput = $true; RedirectStandardError = $true; StandardErrorEncoding = $utf8 }
  $t = [Diagnostics.Stopwatch]::StartNew(); $p = [Diagnostics.Process]::Start($i); $aus = $p.StandardOutput.ReadToEndAsync(); $fehler = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($sekunden * 1000)) { $p.Kill(); return @{ code = -1; text = "nach $sekunden s noch nicht fertig" } }
  return @{ code = $p.ExitCode; aus = $aus.Result; text = "Exitcode $($p.ExitCode) nach $([int]$t.Elapsed.TotalSeconds) s. $($fehler.Result)".Trim() }
}

function Get-Pfad { [string][Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames') }
# Stellt den gesicherten PATH nur her, wenn seither nichts außer unserem Eintrag dazukam: Sonst ginge verloren, was ein anderes Programm inzwischen eingetragen hat
function Restore-Pfad {
  if (-not (Test-Path $sicherung)) { return $true }
  $vorher = [IO.File]::ReadAllText($sicherung); $jetzt = Get-Pfad; $rest = ($jetzt -split ';' | Where-Object { $_ -ne "$hand\Prögramm\bin" }) -join ';'
  if ($jetzt -cne $rest) {
    $u = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true); $gleich = $rest.TrimEnd(';') -ceq $vorher.TrimEnd(';')
    $u.SetValue('Path', $(if ($gleich) { $vorher } else { $rest }), $u.GetValueKind('Path')); $u.Close(); [Environment]::SetEnvironmentVariable('WERKBANK_PFAD', $null, 'User')
    Write-Zeile 'Der Eintrag im PATH war noch da und ist jetzt entfernt.'
  }
  if ((Get-Pfad) -cne $vorher) { Write-Zeile "Der PATH ist anders als vor der Prüfung. So war er: $sicherung" 'Red'; return $false }
  Remove-Item $sicherung; return $true
}
# Was sonst ein Mensch tippt, schreibt ein zweiter Prozess in die Konsole des Programms, | steht für die Eingabetaste. Tastendrücke an das vorderste Fenster könnten in einem fremden landen
$tippen = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes(@'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class Tippen {
  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode, Size = 20)] public struct Taste { [FieldOffset(0)] public ushort Art; [FieldOffset(4)] public int Unten; [FieldOffset(8)] public ushort Mal; [FieldOffset(14)] public char Zeichen; }
  [DllImport("kernel32")] static extern bool FreeConsole();
  [DllImport("kernel32")] static extern bool AttachConsole(int pid);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string n, uint a, uint t, IntPtr s, uint w, uint f, IntPtr v);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr h, Taste[] t, int n, out int w);
  [DllImport("kernel32")] static extern bool GetConsoleScreenBufferInfo(IntPtr h, [Out] short[] stand);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr h, StringBuilder t, int n, int ort, out int gelesen);
  // Solange hier jemand am Fenster hängt, bleibt es nach dem Ende des Programms lesbar. Kennwörter stehen nie darin, die Eingabe ist verdeckt
  public static string In(int pid, string text) {
    System.Diagnostics.Process p; try { p = System.Diagnostics.Process.GetProcessById(pid); } catch (ArgumentException) { return ""; }
    FreeConsole();
    for (int i = 0; !AttachConsole(pid); i++) { if (i > 2400 || p.HasExited) return ""; System.Threading.Thread.Sleep(100); }
    System.Threading.Thread.Sleep(1000);
    var h = CreateFileW("CONIN$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); int w;
    foreach (char c in text) WriteConsoleInputW(h, new[] { new Taste { Art = 1, Unten = 1, Mal = 1, Zeichen = c } }, 1, out w);
    p.WaitForExit(300000);
    h = CreateFileW("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); var stand = new short[11]; var alles = new StringBuilder();
    if (GetConsoleScreenBufferInfo(h, stand)) for (int z = 0; z <= stand[3]; z++) { var b = new StringBuilder(stand[0] + 1); int n; ReadConsoleOutputCharacterW(h, b, stand[0], z << 16, out n); alles.Append(b.ToString(0, Math.Min(n, b.Length)).TrimEnd()).Append('\n'); }
    return alles.ToString().Trim();
  }
}
"@
[IO.File]::WriteAllText($env:WB_FENSTER, [Tippen]::In([int]$env:WB_ZIEL, "$env:WB_TEXT".Replace('|', "`r")))
'@))
# Liefert den Schreiber zurück; ist er fertig, steht in $fenster, was am Ende im Fenster zu lesen war
$fenster = "$env:TEMP\$name-Fenster.txt"
function Send-Text([int]$prozess, [string]$text) {
  Remove-Item $fenster -ErrorAction SilentlyContinue
  $env:WB_ZIEL = $prozess; $env:WB_TEXT = $text; $env:WB_FENSTER = $fenster
  Start-Process powershell.exe "-NoProfile -EncodedCommand $tippen" -WindowStyle Hidden -PassThru
  $env:WB_ZIEL = $null; $env:WB_TEXT = $null; $env:WB_FENSTER = $null
}
function Get-Fenster($schreiber) { if (-not $schreiber.WaitForExit(120000)) { $schreiber.Kill() }; if (Test-Path $fenster) { [IO.File]::ReadAllText($fenster); Remove-Item $fenster } }
function Invoke-Skript([string]$datei, [string[]]$mehr = @()) { Invoke-Still { powershell.exe -NoProfile -ExecutionPolicy Bypass -File $datei @mehr } }

# Das Profil des Testkontos, auch das eines früheren Laufs, dessen Konto es nicht mehr gibt: genau dieser Ordner, und nur, wenn kein anderes Konto dahintersteht
$profilListe = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList'
# Was hier passt, wird mit Administratorrechten gelöscht. Fehlt der Name, passt darum nichts; ein leeres Muster träfe jeden Ordner
function Test-Profilpfad([string]$o) { [bool]$name -and $o -match ('^' + [regex]::Escape("$env:SystemDrive\Users\$name") + '(\.[^\\]+)?$') }
function Get-Profile {
  foreach ($k in Get-ChildItem $profilListe | Where-Object { $_.PSChildName -match '^S-1-5-21-[\d-]+$' -and (Test-Profilpfad $_.GetValue('ProfileImagePath')) }) {
    $wer = Get-LocalUser -SID $k.PSChildName -ErrorAction SilentlyContinue
    if (-not $wer -or $wer.Name -eq $name) { @{ sid = $k.PSChildName; ort = $k.GetValue('ProfileImagePath') } }
  }
}
function Get-Profilordner { @(Get-ChildItem "$env:SystemDrive\Users" -Directory -Force | Where-Object { Test-Profilpfad $_.FullName } | ForEach-Object { $_.FullName }) }
function Test-Geladen([string]$wer) { [Microsoft.Win32.Registry]::Users.GetSubKeyNames() -contains $wer }
# Was sich nicht löschen ließ, zuerst der Inhalt. Verknüpfungen werden nicht betreten
function Get-Rest([string]$o) {
  foreach ($e in [IO.Directory]::GetFileSystemEntries($o)) { $a = [IO.File]::GetAttributes($e); if (($a -band [IO.FileAttributes]::Directory) -and -not ($a -band [IO.FileAttributes]::ReparsePoint)) { Get-Rest $e } else { $e } }
  $o
}
# Neuere Windows schreiben „*1“ vor den Pfad (gesehen auf 10.0.26200), ältere nicht
function Get-BeimNeustart { @((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager').PendingFileRenameOperations) -replace '^\*\d+(?=\\\?\?\\)', '' }
# rd folgt keiner Verknüpfung. Was Windows noch offen hält, merkt es wie ein Installationsprogramm zum Löschen beim nächsten Neustart vor
function Remove-Baum([string]$o) {
  cmd.exe /d /c "rd /s /q `"$o`" 2>nul"
  if (-not (Test-Path $o)) { return }
  if (-not ('Beim.Neustart' -as [type])) { Add-Type -Namespace Beim -Name Neustart -MemberDefinition '[DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool MoveFileExW(string was, IntPtr wohin, int wie);' }
  $schon = Get-BeimNeustart
  foreach ($e in Get-Rest $o) { if ($schon -notcontains "\??\$e") { [Beim.Neustart]::MoveFileExW($e, [IntPtr]::Zero, 4) | Out-Null } }
}
function Remove-Profile {
  foreach ($p in Get-Profile) {
    $da = { Get-CimInstance Win32_UserProfile -Filter "SID='$($p.sid)'" }; $weg = { try { & $da | Remove-CimInstance -ErrorAction Stop } catch { }; -not (& $da) }
    if (Wait-Bis $weg 30) { continue }
    # Geladen, obwohl niemand mehr angemeldet ist: Windows gibt das Profil eines Dienstkontos oft erst beim Neustart frei
    foreach ($zweig in "$($p.sid)_Classes", $p.sid) { Invoke-Still { reg.exe unload "HKU\$zweig" } | Out-Null }
    if (Wait-Bis $weg 15) { continue }
    Invoke-Schritt "Profileintrag $($p.sid)" { Remove-Item "$profilListe\$($p.sid)" -Recurse -Force }
  }
  $fremd = @(Get-ChildItem $profilListe | ForEach-Object { $_.GetValue('ProfileImagePath') })
  foreach ($o in Get-Profilordner | Where-Object { $fremd -notcontains $_ }) { Remove-Baum $o }
}
# Wer hat Schlüssel aus dem Teil der Registrierung offen, der zu diesem Konto gehört?
function Get-Halter([string]$wer) {
  Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Halter {
  [DllImport("ntdll")] static extern uint NtQuerySystemInformation(int was, IntPtr p, int n, out int brauche);
  [DllImport("ntdll")] static extern uint NtQueryObject(IntPtr h, int was, IntPtr p, int n, out int brauche);
  [DllImport("kernel32")] static extern IntPtr OpenProcess(int zugriff, bool erben, int pid);
  [DllImport("kernel32")] static extern bool DuplicateHandle(IntPtr von, IntPtr h, IntPtr nach, out IntPtr neu, int zugriff, bool erben, int art);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  public static int Verschlossen;
  public static Dictionary<int, int> Von(string sid) {
    var aus = new Dictionary<int, int>(); var prozesse = new Dictionary<int, IntPtr>(); int n = 1 << 24, ich = System.Diagnostics.Process.GetCurrentProcess().Id;
    using (var eigener = Microsoft.Win32.Registry.LocalMachine.OpenSubKey("SOFTWARE")) {
      IntPtr p, name = Marshal.AllocHGlobal(4096);
      for (;;) { p = Marshal.AllocHGlobal(n); int brauche; uint r = NtQuerySystemInformation(64, p, n, out brauche); if (r == 0) break; Marshal.FreeHGlobal(p); if (r != 0xC0000004) throw new InvalidOperationException("0x" + r.ToString("X8")); n *= 2; }
      long anzahl = Marshal.ReadInt64(p); int art = -1; string gesucht = "\\REGISTRY\\USER\\" + sid;
      Func<long, int, long> feld = delegate(long i, int ab) { return Marshal.ReadInt64(new IntPtr(p.ToInt64() + 16 + i * 40 + ab)); };
      Func<long, int> artVon = delegate(long i) { return (int)(feld(i, 24) >> 48) & 0xFFFF; }; // 24: Zugriff, 28: frei, 30: Objektart
      for (long i = 0; i < anzahl && art < 0; i++) if (feld(i, 8) == ich && feld(i, 16) == eigener.Handle.DangerousGetHandle().ToInt64()) art = artVon(i);
      for (long i = 0; i < anzahl; i++) {
        if (artVon(i) != art) continue;
        int pid = (int)feld(i, 8), laenge; IntPtr prozess, h;
        if (!prozesse.TryGetValue(pid, out prozess)) { prozesse[pid] = prozess = OpenProcess(0x40, false, pid); if (prozess == IntPtr.Zero) Verschlossen++; }
        if (prozess == IntPtr.Zero || !DuplicateHandle(prozess, new IntPtr(feld(i, 16)), new IntPtr(-1), out h, 0, false, 0)) continue;
        if (NtQueryObject(h, 1, name, 4096, out laenge) == 0 && Marshal.ReadInt16(name) > 0 && Marshal.PtrToStringUni(Marshal.ReadIntPtr(name, 8), Marshal.ReadInt16(name) / 2).StartsWith(gesucht, StringComparison.OrdinalIgnoreCase)) { int z; aus.TryGetValue(pid, out z); aus[pid] = z + 1; }
        CloseHandle(h);
      }
      foreach (var h in prozesse.Values) if (h != IntPtr.Zero) CloseHandle(h);
      Marshal.FreeHGlobal(p); Marshal.FreeHGlobal(name);
    }
    return aus;
  }
}
"@
  $alle = [Halter]::Von($wer); $dienste = @(Get-CimInstance Win32_Service | Where-Object { $_.ProcessId }); $prozesse = @(Get-CimInstance Win32_Process)
  foreach ($nr in $alle.Keys) {
    $p = $prozesse | Where-Object { $_.ProcessId -eq $nr }; $w = @($dienste | Where-Object { $_.ProcessId -eq $nr } | ForEach-Object { $_.Name }) -join ', '
    @{ pfad = $p.ExecutablePath; text = "$($p.Name) $nr$(if ($w) { " mit $w" }), $($alle[$nr]) Schlüssel" }
  }
}

# Scheitert ein Schritt beim Aufräumen, kommen die übrigen trotzdem dran, und es steht da, welcher
function Invoke-Schritt([string]$was, [scriptblock]$tun) { try { & $tun } catch { Write-Zeile "  Aufräumen, ${was}: $_" 'Red' } }
# Das echte Programm macht seinen Datenordner für alle anderen Konten zu, auch für Administratoren. takeown fragt in der Sprache von Windows, die falsche Antwort lehnt es ab
$echteDaten = "$ordner\daten echt"
function Open-EchteDaten { foreach ($ja in 'J', 'Y') { Invoke-Still { takeown.exe /f $echteDaten /a /r /d $ja } | Out-Null }; Invoke-Still { icacls.exe $echteDaten /grant '*S-1-5-32-544:F' /T /C /Q } | Out-Null }
# Über diese Leitung erreicht die Befehlszeile den Dienst; ihr Name kommt vom Datenordner, siehe src/pfade.ts
function Test-Leitung { $n = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($utf8.GetBytes($echteDaten.ToLowerInvariant()))).Replace('-', '').ToLowerInvariant().Substring(0, 24); [IO.Directory]::GetFiles('\\.\pipe\') -contains "\\.\pipe\werkbank-$n" }
function Remove-Alles {
  Invoke-Still { schtasks.exe /end /tn $name } | Out-Null; Invoke-Still { schtasks.exe /delete /tn $name /f } | Out-Null
  if ($admin) {
    $konto = Get-LocalUser $name -ErrorAction SilentlyContinue; $helfer = "$ordner\Prögramm mit leer\einbau\windows\WerkbankDienst.exe"
    # Nach einem Abbruch mittendrin: Das eigene Entfernen nimmt auch das Recht „Anmelden als Dienst“ zurück, sc.exe ließe es stehen
    if ($konto -and (Test-Path $helfer) -and (Get-Service $name -ErrorAction SilentlyContinue)) { Invoke-Schritt 'Dienst' { Invoke-Dienstprogramm $helfer "entfernen --name $name --sid $($konto.SID)" | Out-Null } }
    foreach ($d in $name, $kontrolle) { if (Get-Service $d -ErrorAction SilentlyContinue) { Stop-Service $d -Force -ErrorAction SilentlyContinue; Invoke-Still { sc.exe delete $d } | Out-Null } }
    Invoke-Schritt 'Ereignisquelle' { if ([Diagnostics.EventLog]::SourceExists($name)) { Remove-EventLog -Source $name } }
    if ($konto) { Get-Process -IncludeUserName | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$name" } | Stop-Process -Force -ErrorAction SilentlyContinue }
    Invoke-Schritt 'Profil' { Remove-Profile }
    if ($konto) { Invoke-Schritt 'Konto' { Remove-LocalUser $name } }
    Remove-Item "$env:ProgramFiles\$name-Dienst" -Recurse -Force -ErrorAction SilentlyContinue
  }
  # Auch was mit einer fremden Laufzeit läuft, aber hier arbeitet: der örtliche Proxy und die Attrappe von Claude
  Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.ExecutablePath -like "$ordner\*" -or $_.ExecutablePath -like "$hand\*" -or $_.CommandLine -like "*$hand\*") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($admin -and (Test-Path $echteDaten)) { Open-EchteDaten }
  foreach ($o in $ordner, $hand) { if (Test-Path $o) { Wait-Bis { Remove-Item $o -Recurse -Force -ErrorAction SilentlyContinue; -not (Test-Path $o) } 60 | Out-Null } }
}
# Sagt, was noch da ist, und ob es beim nächsten Neustart verschwindet
function Show-Reste {
  $spaeter = Get-BeimNeustart; $reste = @(Get-Profilordner)
  foreach ($o in $reste) { Write-Zeile "$o ist noch da. $(if ($spaeter -contains "\??\$o") { 'Windows hält das Profil bis zum nächsten Neustart geladen und löscht den Ordner dann von selbst.' } else { 'Ein Aufruf mit -NurAufraeumen in einem Terminal „Als Administrator“ entfernt ihn.' })" }
}
if ($NurAufraeumen) { Remove-Alles; $heil = Restore-Pfad; Show-Reste; if (-not $heil) { Stop-Lauf 1 }; Write-Zeile 'Aufgeräumt.'; Stop-Lauf 0 }
if ($Dienst -and -not $admin) { Write-Zeile 'Der Teil mit -Dienst braucht ein Terminal mit „Als Administrator ausführen“.'; Stop-Lauf 2 }
if (-not $admin -and (Get-Service $name -ErrorAction SilentlyContinue)) { Write-Zeile "Es gibt schon einen Dienst $name. Erst mit -NurAufraeumen als Administrator entfernen."; Stop-Lauf 2 }

if (Test-Path $sicherung) { Write-Zeile "Vom letzten Lauf liegt noch der gesicherte PATH da: $sicherung. Erst mit -NurAufraeumen aufräumen."; Stop-Lauf 2 }

if ($Echt) {
  $Echt = (Resolve-Path $Echt).Path
  $env:WERKBANK_DIENST = $name; $env:WERKBANK_ZIEL = "$hand\Prögramm"; $env:WERKBANK_HAND = $hand
  $pfadVorher = Get-Pfad; [IO.File]::WriteAllText($sicherung, $pfadVorher)
  try {
    Remove-Alles; New-Item -ItemType Directory $hand | Out-Null
    & node --require "$PSScriptRoot\..\nur-lokal.cjs" "$PSScriptRoot\rueckfrage.mjs" $Echt
    if ($LASTEXITCODE -ne 0) { $script:schlecht++ }
    Test-Satz 'der PATH ist Zeichen für Zeichen wie vorher' ((Get-Pfad) -ceq $pfadVorher)
  } finally { Remove-Alles; if (-not (Restore-Pfad)) { $script:schlecht++ } }
  if (-not $Pakete) { Stop-Lauf ([int]($script:schlecht -gt 0)) }
  Remove-Item Env:\WERKBANK_HAND
}
$pfadVorher = Get-Pfad
$env:WERKBANK_DIENST = $name; $env:WERKBANK_ZIEL = "$ordner\Prögramm mit leer"; $env:WERKBANK_DATA = "$ordner\daten"
$daten = $env:WERKBANK_DATA; $node = "$env:WERKBANK_ZIEL\node\node.exe"; $cli = "$env:WERKBANK_ZIEL\dist\werkbank.js"; $exe = "$env:WERKBANK_ZIEL\einbau\windows\WerkbankDienst.exe"
$script:lage = $true
function Install-Fassung([string]$v) { Expand-Archive "$Pakete\$v\werkbank-dienst-$v-win-x64.zip" $ordner -Force; Invoke-Still { & "$ordner\werkbank-dienst-$v-win-x64\node\node.exe" "$ordner\werkbank-dienst-$v-win-x64\dist\installieren.js" } }

try {
  Remove-Alles
  $Pakete = (Resolve-Path $Pakete).Path
  New-Item -ItemType Directory $ordner | Out-Null
  # Unter C:\ darf sonst jedes Konto hineinschreiben, und dann lehnt der Dienst den Ordner zu Recht ab
  icacls.exe $ordner /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value | ForEach-Object { "*$_" }):(OI)(CI)F" | Out-Null

  Write-Zeile "`nInstallation (ohne install.ps1, damit der PATH bleibt)"
  $r = Install-Fassung '1.0.1'
  Test-Satz 'installieren' (Test-Path $node) $r.text
  Test-Satz 'Befehl startet' ((Invoke-Still { & "$env:WERKBANK_ZIEL\bin\werkbank.cmd" version }).text.Trim() -eq '1.0.1')

  Write-Zeile "`nNur anfassen, was uns gehört"
  $eigen = $env:WERKBANK_ZIEL; $env:WERKBANK_ZIEL = "$ordner\Papiere"
  New-Item -ItemType Directory $env:WERKBANK_ZIEL | Out-Null; [IO.File]::WriteAllText("$env:WERKBANK_ZIEL\brief.txt", 'wichtig')
  foreach ($skript in "$ordner\werkbank-dienst-1.0.1-win-x64\install.ps1", "$eigen\uninstall.ps1") {
    $r = Invoke-Skript $skript
    Test-Satz "$(Split-Path -Leaf $skript) lässt einen fremden Ordner in Ruhe und sagt es" ($r.code -ne 0 -and (Test-Path "$env:WERKBANK_ZIEL\brief.txt") -and @(Get-ChildItem $env:WERKBANK_ZIEL).Count -eq 1 -and ($r.text -replace '\s+', ' ') -match 'alles, wie es ist') $r.text
  }
  # Umgeleitet in demselben PowerShell, so wie „install.ps1 > datei“ in einem deutschen Terminal
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(850); try { & '$ordner\werkbank-dienst-1.0.1-win-x64\install.ps1' *> '$ordner\umgeleitet.txt' } finally { [IO.File]::WriteAllText('$ordner\seite.txt', [Console]::OutputEncoding.CodePage) }"
  try { [Console]::OutputEncoding = $utf8 } catch { }
  $umgeleitet = [IO.File]::ReadAllText("$ordner\umgeleitet.txt"); $seite = [IO.File]::ReadAllText("$ordner\seite.txt")
  Test-Satz 'umgeleitet stimmen die Umlaute, und das Terminal behält seine Zeichentabelle' ([ordered]@{ 'Umlaute' = $umgeleitet -match 'gehört' -and $umgeleitet -notmatch '[\u251c\u00c3\ufffd]'; "Zeichentabelle 850, war $seite" = $seite -eq '850' }) $umgeleitet
  $env:WERKBANK_ZIEL = $eigen
  # Ohne Sperre auf der Datei: LoadFile hielte sie bis zum Ende dieses Prozesses fest
  $zitat = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($exe)).GetTypes() | ForEach-Object { $_.GetMethod('Zitat', [Reflection.BindingFlags]'NonPublic,Static') } | Where-Object { $_ } | Select-Object -First 1
  $heil = foreach ($wert in 'D:\', 'C:\ein Ordner\', 'C:\zwei\\', 'C:\ohne', '') { $datei = "$ordner\wert.txt"; Start-Process $node "-e `"require('fs').writeFileSync(process.argv[1], process.argv[2])`" `"$datei`" $($zitat.Invoke($null, @([string]$wert)))" -Wait -WindowStyle Hidden; [IO.File]::ReadAllText($datei) -ceq $wert }
  Test-Satz 'Pfade mit Rückstrich am Ende kommen beim erhöhten Teil heil an' (@($heil).Count -eq 5 -and $heil -notcontains $false) "$heil"
  # Was der erhöhte Teil vor dem Einrichten ansieht: Wer kann das Programm austauschen? Und wie heißt das Konto, in dem der Dienst laufen soll?
  $alles = [Reflection.BindingFlags]'NonPublic,Public,Static,Instance'; $typen = $zitat.DeclaringType.Assembly.GetTypes(); $ich = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $offen = ($typen | Where-Object Name -eq 'Zugriff').GetMethod('OffenerOrdner', $alles); $dist = "$env:WERKBANK_ZIEL\dist"; $vorher = $offen.Invoke($null, @([string]$dist, $ich))
  icacls.exe $env:WERKBANK_ZIEL /grant '*S-1-5-11:(OI)(CI)M' | Out-Null; $auf = $offen.Invoke($null, @([string]$dist, $ich)); icacls.exe $env:WERKBANK_ZIEL /remove '*S-1-5-11' | Out-Null
  Test-Satz 'ein Programmordner, in den andere Konten schreiben dürfen, fällt auf, sonst keiner' (-not $vorher -and $auf -eq $dist -and -not $offen.Invoke($null, @([string]$dist, $ich))) "vorher `„$vorher`“, offen `„$auf`“"
  $konto = ($typen | Where-Object Name -eq 'Konto').GetMethod('Aus', $alles).Invoke($null, @($ich)); $wert = { $konto.GetType().GetField($args[0], $alles).GetValue($konto) }
  Test-Satz 'das eigene Konto: Name und die passende Frage nach dem Kennwort' ((& $wert 'Name') -eq $env:USERNAME -and (Get-Content "$PSScriptRoot\..\..\einbau\texte\de.json" -Raw -Encoding UTF8).Contains("`"$(& $wert 'Frage')`"")) (& $wert 'Frage')
  # Die verdeckte Eingabe in einer Konsole, die sich das Programm wie beim Einrichten selbst anlegt, hier unsichtbar: vier Zeichen, eines davon zurückgenommen, dann eine leere Zeile, dann Strg+C
  $lesen = "`$null = (Add-Type -PassThru -Name Los -MemberDefinition '[DllImport(`"kernel32`")] public static extern bool FreeConsole();')::FreeConsole(); `$t = [Reflection.Assembly]::LoadFile('$exe').GetTypes(); `$a = [Reflection.BindingFlags]'NonPublic,Public,Static,Instance'; `$k = [Activator]::CreateInstance((`$t | Where-Object Name -eq 'Konsole'), @(`$true)); [IO.File]::WriteAllText('$ordner\bereit.txt', ''); " +
    "`$r = 1..3 | ForEach-Object { `$w = `$k.GetType().GetMethod('Verdeckt', `$a).Invoke(`$k, @('Frage')); if (`$w) { `$w.GetType().GetProperty('Laenge', `$a).GetValue(`$w) } else { 'Strg+C' } }; [IO.File]::WriteAllText('$ordner\getippt.txt', `$r -join ',')"
  $p = Start-Process powershell.exe "-NoProfile -EncodedCommand $([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($lesen)))" -WindowStyle Hidden -PassThru; Wait-Bis { Test-Path "$ordner\bereit.txt" } | Out-Null; $schreiber = Send-Text $p.Id "abcd$([char]8)||$([char]3)"
  $zu = $p.WaitForExit(300000); if (-not $zu) { $p.Kill() }; $gelesen = Get-Fenster $schreiber; $da = if (Test-Path "$ordner\getippt.txt") { [IO.File]::ReadAllText("$ordner\getippt.txt") } else { 'nichts' }
  Test-Satz 'die Kennworteingabe zählt Zeichen und Rücktaste, eine leere Zeile bleibt leer, Strg+C bricht ab' ([ordered]@{ 'fertig' = $zu; "gezählt: $da" = $da -eq '3,0,Strg+C'; 'im Fenster stehen nur die Fragen' = ($gelesen -replace '\s+', ' ') -eq 'Frage Frage Frage' }) $gelesen
  # Entfernt, aber noch offen in einem anderen Programm. Läuft er noch, ist er da, auch wenn er schon vorgemerkt ist
  $merk = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\$name"); $vorgemerkt = ($typen | Where-Object Name -eq 'Verwalter').GetMethod('Vorgemerkt', $alles); $fall = { $vorgemerkt.Invoke($null, @($merk, [string]$args[0])) }
  $ohne = & $fall $name; $merk.SetValue('DeleteFlag', 1); $mit = & $fall $name; $laeuft = & $fall 'Schedule'; $merk.Dispose(); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey("Software\$name")
  Test-Satz 'ein zum Löschen vorgemerkter Dienst gilt als entfernt, solange er nicht läuft' ([ordered]@{ 'ohne Vermerk da' = -not $ohne; 'mit Vermerk weg' = $mit; 'mit Vermerk, läuft aber: da' = -not $laeuft })
  # Ein Satz auf stderr muss lesbar ankommen, umgeleitet in UTF-8 und im Terminal trotz fremder Zeichentabelle
  $satz = 'Die Angaben zum Dienst sind unvollständig.'; $r = Invoke-Dienstprogramm $exe "wache --name $name --sprache de"
  $p = Start-Process cmd.exe "/d /c chcp 850 >nul & `"$node`" -e `"require('child_process').spawnSync(process.argv[1], ['wache', '--name', '$name', '--sprache', 'de'], { stdio: 'inherit' })`" `"$exe`" & set /p x=" -WindowStyle Hidden -PassThru
  $gelesen = Get-Fenster (Send-Text $p.Id '|')
  Test-Satz 'was das Dienstprogramm zu sagen hat, kommt mit Umlauten an' ([ordered]@{ 'umgeleitet' = $r.text.Contains($satz); 'im Terminal' = "$gelesen".Contains($satz) }) "$($r.text)`n$gelesen"

  # Braucht keine Administratorrechte und ist mit -Pakete allein schon geprüft
  if (-not $Dienst) {
    Write-Zeile "`nStart bei der Anmeldung"
    $r = Invoke-Still { & $node $cli service install --at-logon }
    Test-Satz 'service install --at-logon (sonst: braucht hier Administratorrechte)' ($r.code -eq 0) $r.text
  }
  if (-not $Dienst -and $r.code -eq 0) {
    Wait-Bis { (Get-Start $daten).Count -ge 1 } | Out-Null
    $eins = (Get-Start $daten)[-1]
    Test-Satz 'läuft, koffi lädt' ($eins.koffi -eq 'function' -and (Test-Lebt $eins))
    Test-Satz 'ein Terminal geht auf (ConPTY)' (Wait-Bis { @(Get-Lauf $daten | Where-Object { $_.e -eq 'terminal' -and $_.ok }).Count -ge 1 })
    # So endet Node, wenn „service restart“ aus einem seiner Terminals kommt. Vor dem ersten Absturz: Nur der erste stünde im Protokoll
    Set-Ausgang 5; $neu = Wait-Bis { (Get-Start $daten).Count -ge 2 }
    Test-Satz 'Neustart auf eigenen Wunsch: Er läuft wieder, und das gilt nicht als Absturz' ([ordered]@{ 'läuft wieder' = $neu; 'kein Eintrag über einen Absturz' = -not (Select-String -Path "$daten\dienst-fehler.log" -Pattern 'unerwartet' -Encoding UTF8 -Quiet) })
    $eins = (Get-Start $daten)[-1]
    $kinder = Get-Kinder $daten $eins; Stop-Process -Id $eins.pid -Force
    Test-Satz 'nach einem Absturz läuft er wieder' (Wait-Bis { (Get-Start $daten).Count -ge 3 })
    Test-Satz 'der alte Agent und sein Hintergrundprozess sind weg' (Test-Weg $kinder)
    $zwei = (Get-Start $daten)[-1]

    # Die Befehlszeile meldet Erfolg, aber der Dienst läuft noch: Verlassen darf sich die Installation nur auf das, was ist
    $env:WERKBANK_NEIN = '1'
    foreach ($was in @('Aktualisieren', { Install-Fassung '1.0.2' }), @('Entfernen', { Invoke-Skript "$env:WERKBANK_ZIEL\uninstall.ps1" })) {
      $r = & $was[1]
      Test-Satz "$($was[0]): Der Dienst ist trotz Erfolgsmeldung nicht angehalten, also bleibt alles" ($r.code -ne 0 -and (Test-Lebt $zwei) -and (Get-Start $daten)[-1].pid -eq $zwei.pid -and (Get-Content "$env:WERKBANK_ZIEL\VERSION").Trim() -eq '1.0.1') $r.text
    }
    Remove-Item Env:\WERKBANK_NEIN
    # Aus einem Terminal des Dienstes endete die Installation mit ihm, und niemand startete ihn wieder. Also ablehnen, bevor sich etwas ändert
    $env:WERKBANK_SERVICE_PID = "$($zwei.pid)"
    foreach ($was in @('Aktualisieren', { Install-Fassung '1.0.2' }), @('Entfernen', { Invoke-Skript "$env:WERKBANK_ZIEL\uninstall.ps1" })) {
      $r = & $was[1]
      Test-Satz "$($was[0]) aus einem Terminal des Dienstes: lehnt ab, sagt warum, und er läuft weiter" ([ordered]@{ "Exitcode nicht 0, war $($r.code)" = $r.code -ne 0; 'der Satz dazu' = ($r.text -replace '\s+', ' ') -match 'Terminal läuft im Dienst'; 'derselbe Prozess läuft' = (Test-Lebt $zwei) -and (Get-Start $daten)[-1].pid -eq $zwei.pid; 'dieselbe Fassung' = (Get-Content "$env:WERKBANK_ZIEL\VERSION").Trim() -eq '1.0.1' }) $r.text
    }
    Remove-Item Env:\WERKBANK_SERVICE_PID
    # Fremdes im Programmordner: ablehnen, bevor etwas geschieht
    [IO.File]::WriteAllText("$env:WERKBANK_ZIEL\brief.txt", 'wichtig'); $r = Install-Fassung '1.0.2'
    Test-Satz 'eine fremde Datei im Programmordner: Aktualisieren lehnt ab, der Dienst läuft weiter' ($r.code -ne 0 -and (Test-Path "$env:WERKBANK_ZIEL\brief.txt") -and (Test-Lebt $zwei)) $r.text
    Remove-Item "$env:WERKBANK_ZIEL\brief.txt"
    # Ein zweites Terminal benutzt die Laufzeit aus dem Programmordner. Ob Windows den Ordner dann verschieben lässt, ist gleich, solange der Dienst danach läuft
    $offen = Start-Process $node '-e "setInterval(() => {}, 1000)"' -PassThru -WindowStyle Hidden; Start-Sleep 1
    $r = Install-Fassung '1.0.2'; $jetzt = (Get-Start $daten)[-1]
    Test-Satz 'Aktualisieren bei offenem zweiten Terminal: Der Dienst läuft danach' ((Test-Lebt $jetzt) -and $jetzt.pid -ne $zwei.pid -and $jetzt.fassung -eq (Get-Content "$env:WERKBANK_ZIEL\VERSION").Trim()) $r.text
    Test-Satz '… und wenn es daran scheitert, steht da, warum' ($r.code -eq 0 -or ($r.text -replace '\s+', ' ') -match 'noch in Benutzung') $r.text
    Stop-Process -Id $offen.Id -Force; $zwei = $jetzt

    $r = Install-Fassung '1.0.2'
    Test-Satz 'Aktualisieren bei laufendem Dienst' ((Wait-Bis { (Get-Start $daten)[-1].fassung -eq '1.0.2' }) -and -not (Test-Lebt $zwei)) $r.text
    $r = Install-Fassung '1.0.3'
    Test-Satz 'eine kaputte Fassung: zurück zur bisherigen' ($r.code -ne 0 -and (Get-Start $daten)[-1].fassung -eq '1.0.2') $r.text
    # Eingerichtet mit eigenem Datenordner, aktualisiert aus einem Terminal, das ihn nicht kennt
    $env:WERKBANK_DATA = $null; $r = Install-Fassung '1.0.1'; $env:WERKBANK_DATA = $daten; $drei = (Get-Start $daten)[-1]
    Test-Satz 'Aktualisieren findet den Datenordner der Aufgabe selbst' ($r.code -eq 0 -and $r.text -notmatch 'antwortet aber nicht' -and $drei.fassung -eq '1.0.1' -and (Test-Lebt $drei)) $r.text
    # Stürzt er schon vorher bei jedem Start ab, soll das die Aktualisierung nicht verhindern, die es vielleicht behebt
    [IO.File]::WriteAllText("$daten\lahm", ''); Stop-Process -Id $drei.pid -Force; Start-Sleep 5; $r = Install-Fassung '1.0.2'
    Test-Satz 'ein Dienst, der schon vorher nicht starten konnte, verhindert die Aktualisierung nicht' ($r.code -eq 0 -and (Get-Content "$env:WERKBANK_ZIEL\VERSION").Trim() -eq '1.0.2') $r.text
    Remove-Item "$daten\lahm"
    Test-Satz '… und ist der Grund behoben, kommt er von selbst hoch' (Wait-Bis { (Get-Start $daten)[-1].pid -ne $drei.pid })
    $drei = (Get-Start $daten)[-1]; $kinder = Get-Kinder $daten $drei
    $r = Invoke-Still { & $node $cli service uninstall }
    Test-Satz 'service uninstall endet sauber' ($r.code -eq 0 -and (Get-Lauf $daten)[-1].e -eq 'ende' -and -not (Test-Lebt $drei) -and (Test-Weg $kinder)) $r.text
    Test-Satz 'die Aufgabe ist weg' ((Invoke-Still { schtasks.exe /query /tn $name }).code -ne 0)
    # Noch einmal eingerichtet: Gleich entfernt ihn jemand in dem Augenblick, in dem uninstall.ps1 es auch will
    $r = Invoke-Still { & $node $cli service install --at-logon }; Test-Satz 'gleich danach neu eingerichtet' ($r.code -eq 0) $r.text
    $env:WERKBANK_SCHON_WEG = '1'
  }

  if ($Dienst) {
    Write-Zeile "`nWindows-Dienst, mit einem eigenen Konto"
    [Diagnostics.Process]::EnterDebugMode() # sonst ließe Windows auch einen Administrator die Prozesse eines anderen Kontos nicht beenden
    $wort = [Guid]::NewGuid().ToString('N') + '!aA'; $geheim = ConvertTo-SecureString $wort -AsPlainText -Force
    New-LocalUser $name -Password $geheim -Description 'Prüfung von Werkbank, wird wieder gelöscht' | Out-Null
    # Als Administrator: Nur dann zeigt sich, ob Node trotzdem mit beschränkten Rechten läuft
    Add-LocalGroupMember -SID 'S-1-5-32-544' -Member $name
    $sid = (Get-LocalUser $name).SID.Value
    Add-Type -OutputAssembly "$ordner\kontrolle.exe" -OutputType WindowsApplication -ReferencedAssemblies System.ServiceProcess -TypeDefinition "class Kontrolle : System.ServiceProcess.ServiceBase { static void Main() { Run(new Kontrolle { ServiceName = `"$kontrolle`", AutoLog = false }); } }"
    # Ab hier gehört der Ordner dem Testkonto. Das eigene kommt über die Administratoren hinein; stünde es selbst darin, wäre es für den Dienst ein fremdes
    icacls.exe $ordner /remove "*$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)" /grant "*${sid}:(OI)(CI)F" | Out-Null
    icacls.exe $ordner /setowner '*S-1-5-32-544' /T /C /Q | Out-Null

    # Hält Windows das Profil eines Dienstkontos auch dann offen, wenn unser Programm nichts damit zu tun hatte? Das zeigt vorweg ein Dienst, der nichts tut
    $recht = $typen | Where-Object Name -eq 'Anmelderecht'; $werSid = [Security.Principal.SecurityIdentifier]$sid; $haelt = $null
    try {
      $recht.GetMethod('Geben', $alles).Invoke($null, @($werSid)) | Out-Null
      New-Service $kontrolle -BinaryPathName "$ordner\kontrolle.exe" -StartupType Manual -Credential (New-Object Management.Automation.PSCredential ".\$name", $geheim) | Out-Null
      Start-Service $kontrolle; $lud = Test-Geladen $sid; Stop-Service $kontrolle
      $haelt = -not (Wait-Bis { -not (Test-Geladen $sid) } 30)
      Write-Zeile "  Kontrolle: Ein Dienst, der nichts tut, im selben Konto. Profil geladen, als er lief: $lud. 30 s nach seinem Ende noch geladen: $haelt."
    } catch { Write-Zeile "  Kontrolle nicht möglich: $_" } finally { if (Get-Service $kontrolle -ErrorAction SilentlyContinue) { Invoke-Still { sc.exe delete $kontrolle } | Out-Null }; try { $recht.GetMethod('Nehmen', $alles).Invoke($null, @($werSid)) | Out-Null } catch { Write-Zeile "  Das Recht der Kontrolle blieb stehen: $_" } }

    $argumente = "einrichten --name $name --sid $sid --sprache de --fenster --node `"$node`" --skript `"$cli`" --daten `"$daten`""
    # Jeder Eintrag ist eine Zeile samt Eingabetaste; nach einem Fehler wartet das Fenster auf eine weitere. Unsichtbar, damit niemand versehentlich hineintippt
    function Invoke-Einrichten([string[]]$zeilen) {
      $t = [Diagnostics.Stopwatch]::StartNew(); $p = Start-Process $exe $argumente -WindowStyle Hidden -PassThru
      $schreiber = Send-Text $p.Id $(if ($zeilen.Count) { ($zeilen -join '|') + '|' }) # eine einzelne leere Zeile gälte ohne Count als „nichts“
      $code = if ($p.WaitForExit(300000)) { $p.ExitCode } else { $p.Kill(); -1 }
      $text = Get-Fenster $schreiber; foreach ($z in $zeilen | Where-Object { $_.Length -gt 6 }) { $text = "$text".Replace($z, '…') }
      return @{ code = $code; text = "Exitcode $code nach $([int]$t.Elapsed.TotalSeconds) s. Im Fenster stand:`n$text" }
    }
    # Erwartet diesen Exitcode und danach einen Dienst in diesem Zustand ('' = keiner)
    function Test-Einrichten([string]$was, $r, [int]$code, [string]$zustand) { $ist = [string](Get-Service $name -ErrorAction SilentlyContinue).Status; Test-Satz $was ([ordered]@{ "Exitcode $code, war $($r.code)" = $r.code -eq $code; "Dienst `„$zustand`“, war `„$ist`“" = $ist -eq $zustand }) $r.text }
    function Get-Zustand { $r = Invoke-Dienstprogramm $exe "zustand --name $name"; if ($r.code -ne 0) { throw "zustand: $($r.text)" }; $r.aus | ConvertFrom-Json }
    $eintrag = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"; $platz = "$env:ProgramFiles\$name-Dienst"

    Test-Einrichten 'leeres Kennwort: 13' (Invoke-Einrichten @('', '')) 13 ''
    Test-Einrichten 'dreimal falsches Kennwort: 12, und danach gibt es keinen Dienst' (Invoke-Einrichten @('falsch', '1234', 'falsch', '')) 12 ''
    icacls.exe $env:WERKBANK_ZIEL /grant '*S-1-5-11:(OI)(CI)M' | Out-Null
    Test-Einrichten 'offener Programmordner: 18' (Invoke-Einrichten @('')) 18 ''
    icacls.exe $env:WERKBANK_ZIEL /remove '*S-1-5-11' | Out-Null
    $n = (Get-Start $daten).Count
    $r = Invoke-Einrichten @($wort); Test-Einrichten 'einrichten' $r 0 'Running'
    if ($r.code -eq 0) {
      $kam = Wait-Bis { (Get-Start $daten).Count -gt $n }
      $eins = (Get-Start $daten)[-1]; $k = Get-ItemProperty $eintrag
      Test-Satz 'läuft als Dienst im Testkonto' ([ordered]@{ 'Node ist gestartet' = $kam; "Konto $name, war `„$($eins.env.USERNAME)`“" = $eins.env.USERNAME -eq $name; 'Dienst läuft' = (Get-Service $name).Status -eq 'Running' })
      Test-Satz 'Pfad in Anführungszeichen' ($k.ImagePath -match '^"[^"]+WerkbankDienst\.exe" ') $k.ImagePath
      Test-Satz 'startet mit Windows' ($k.Start -eq 2) "Start = $($k.Start)"
      $wer = (Get-CimInstance Win32_Process -Filter "ProcessId=$($eins.pid)" | Invoke-CimMethod -MethodName GetOwner).User
      Test-Satz 'Node läuft im Testkonto' ($wer -eq $name) "war `„$wer`“"
      Test-Satz 'Node hat keine Administratorrechte' ([ordered]@{ 'Stufe mittel' = $eins.gruppen -match 'S-1-16-8192'; 'nicht Stufe hoch' = $eins.gruppen -notmatch 'S-1-16-12288' }) (@($eins.gruppen -split "`r?`n" | Where-Object { $_ -match 'S-1-(16-|5-32-544)' }) -join "`n")
      Test-Satz 'ein Terminal geht auch im Dienst auf' (Wait-Bis { @(Get-Lauf $daten | Where-Object { $_.e -eq 'terminal' -and $_.ok -and $_.pid -eq $eins.pid }).Count -ge 1 })
      # So endet Node, wenn „service restart“ aus einem seiner Terminals kommt. Dass davon nichts im Ereignisprotokoll steht, zeigt die Zählung weiter unten
      Set-Ausgang 5; $neu = Wait-Bis { (Get-Start $daten).Count -gt ($n + 1) }; $eins = (Get-Start $daten)[-1]
      Test-Satz 'Neustart auf eigenen Wunsch' ([ordered]@{ 'Node läuft neu' = $neu; 'der Dienst lief durch' = (Get-Service $name).Status -eq 'Running' })
      $kinder = Get-Kinder $daten $eins; Stop-Process -Id $eins.pid -Force
      Test-Satz 'nach einem Absturz läuft er wieder' (Wait-Bis { (Get-Start $daten).Count -gt ($n + 2) })
      Test-Satz 'der alte Agent und sein Hintergrundprozess sind weg' (Test-Weg $kinder) "Prozesse: $($kinder.pid)"
      $e = @(Get-Hinweise)
      Test-Satz 'ein Hinweis im Ereignisprotokoll, nicht mehr' ($e.Count -eq 1) "es sind $($e.Count)"
      $zwei = (Get-Start $daten)[-1]; $kinder = Get-Kinder $daten $zwei
      Get-Process WerkbankDienst | Where-Object { $_.Path -like "$platz\*" } | Stop-Process -Force
      Wait-Bis { -not (Test-Lebt $zwei) -and (Test-Weg $kinder) } 120 | Out-Null
      Test-Satz 'stirbt das Dienstprogramm, stirbt alles mit' ([ordered]@{ "Node ($($zwei.pid))" = -not (Test-Lebt $zwei); "Agent und Hintergrundprozess ($($kinder.pid))" = Test-Weg $kinder })
      # Erst wenn Node wieder läuft, kann das Anhalten es sauber beenden
      $wieder = Wait-Bis { (Get-Service $name).Status -eq 'Running' -and (Get-Start $daten)[-1].pid -ne $zwei.pid }; $drei = (Get-Start $daten)[-1]
      Test-Satz 'Windows startet es nach einer Minute wieder' ([ordered]@{ "Dienst läuft, war `„$((Get-Service $name).Status)`“" = $wieder; 'Node läuft neu' = $drei.pid -ne $zwei.pid })
      $kinder = Get-Kinder $daten $drei; $r = Invoke-Dienstprogramm $exe "anhalten --name $name"; $letzter = (Get-Lauf $daten)[-1]
      Test-Satz 'anhalten endet sauber' ([ordered]@{
        "Exitcode 0, war $($r.code)" = $r.code -eq 0; "Dienst angehalten, war `„$((Get-Service $name).Status)`“" = (Get-Service $name).Status -eq 'Stopped'
        "Node hat sich auf `„stop`“ selbst beendet; sein letzter Eintrag ist `„$($letzter.e) $($letzter.why)`“ von $($letzter.pid), erwartet `„ende stop`“ von $($drei.pid)" = $letzter.e -eq 'ende' -and $letzter.why -eq 'stop' -and $letzter.pid -eq $drei.pid
        "Node ($($drei.pid)) ist weg" = -not (Test-Lebt $drei); "Agent und Hintergrundprozess ($($kinder.pid)) sind weg" = Test-Weg $kinder }) $r.text
      Test-Satz 'das Dienstprogramm ist auf dem Stand des Pakets' ((Get-Zustand).outdated -eq $false)
      Copy-Item "$env:SystemRoot\System32\where.exe" "$platz\WerkbankDienst.exe" -Force
      Test-Satz 'ein anderes Dienstprogramm fällt auf' ((Get-Zustand).outdated -eq $true)
      Test-Einrichten 'Einrichten über den vorhandenen Dienst fragt nicht nach dem Kennwort' (Invoke-Einrichten @()) 0 'Running'
      Test-Satz 'und erneuert das Dienstprogramm' ((Get-Zustand).outdated -eq $false)
      # Lässt sich das Dienstprogramm nicht ablegen, läuft danach der bisherige Dienst weiter
      $sperre = [IO.File]::Open("$platz\WerkbankDienst.exe", 'Open', 'Read', 'Read')
      $r = Invoke-Einrichten @(''); $steht = [string](Get-Service $name).Status; $sperre.Dispose()
      Test-Satz 'das Dienstprogramm ist gesperrt: Einrichten scheitert, der Dienst läuft wieder' ([ordered]@{ "Exitcode nicht 0, war $($r.code)" = $r.code -notin 0, -1; "Dienst läuft, war `„$steht`“" = $steht -eq 'Running' }) $r.text
      $da = @(Get-ChildItem $platz).Name -join ', '; Test-Satz '… und nichts Halbes liegt daneben' ($da -eq 'WerkbankDienst.exe') "da ist: $da"
      # Neues Kennwort im Konto, dann die Frage danach abgebrochen: Der Dienst kann nicht mehr starten, und das muss dastehen statt „es bleibt alles, wie es war“
      $wort2 = [Guid]::NewGuid().ToString('N') + '!bB'; Set-LocalUser $name -Password (ConvertTo-SecureString $wort2 -AsPlainText -Force)
      Test-Einrichten 'Kennwort geändert und die Frage mit Strg+C abgebrochen: 21' (Invoke-Einrichten @([string][char]3)) 21 'Stopped'
      Test-Einrichten 'mit dem neuen Kennwort läuft er wieder' (Invoke-Einrichten @($wort2)) 0 'Running'

      # secedit nennt ein Konto mal mit seiner Nummer, mal beim Namen
      function Test-Recht { Remove-Item "$ordner\rechte.inf" -ErrorAction SilentlyContinue; secedit.exe /export /cfg "$ordner\rechte.inf" /areas USER_RIGHTS | Out-Null; [bool](Select-String "^SeServiceLogonRight\b.*[=,]\s*(\*$sid|([^,\\]+\\)?$name)\s*(,|`$)" "$ordner\rechte.inf") }
      $hatte = Test-Recht; $r = Invoke-Dienstprogramm $exe "entfernen --name $name --sid $sid"
      Test-Satz 'entfernen nimmt alles mit' ([ordered]@{
        "Exitcode 0, war $($r.code)" = $r.code -eq 0; 'gilt als entfernt' = (Get-Zustand).installed -eq $false; 'Dienst weg' = Wait-Bis { -not (Test-Path $eintrag) }; 'Programmdatei weg' = -not (Test-Path $platz); 'Ereignisquelle weg' = -not [Diagnostics.EventLog]::SourceExists($name)
        'das Recht „Anmelden als Dienst“ war da' = $hatte; '… und ist zurückgenommen' = -not (Test-Recht); 'kein Prozess davon lebt' = Wait-Bis { -not @(Get-Process -IncludeUserName | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$name" }).Count } 120 }) $r.text

      # Wie ein offenes Fenster „Dienste“: Solange jemand den Dienst offen hält, streicht Windows ihn nicht. Entfernt ist er trotzdem, nur neu einrichten geht erst danach
      Test-Einrichten 'gleich danach neu einrichten' (Invoke-Einrichten @($wort2)) 0 'Running'
      $offen = New-Object ServiceProcess.ServiceController $name; $griff = $offen.ServiceHandle
      $r = Invoke-Dienstprogramm $exe "entfernen --name $name --sid $sid"; $z = Get-Zustand
      Test-Satz 'entfernen, während ein anderes Programm den Dienst offen hat' ([ordered]@{ "Exitcode 0, war $($r.code)" = $r.code -eq 0; 'der Eintrag steht noch da, sonst zeigt die Prüfung nichts' = Test-Path $eintrag; 'gilt als entfernt' = $z.installed -eq $false; 'Programmdatei weg' = -not (Test-Path $platz) }) "$($r.text)`nzustand: $($z | ConvertTo-Json -Compress)"
      $r = Invoke-Einrichten @(''); Test-Satz '… neu einrichten sagt, woran es liegt: 22' ([ordered]@{ "Exitcode 22, war $($r.code)" = $r.code -eq 22; 'der Satz dazu' = $r.text -match 'noch nicht ganz entfernt' }) $r.text
      if ($griff) { $griff.Dispose() }; $offen.Dispose()
      Test-Satz '… und lässt das andere Programm los, ist er ganz weg' (Wait-Bis { -not (Test-Path $eintrag) } 120)

      # Bis hier lief das Ersatzprogramm, weil sich daran jeder Handgriff nachweisen lässt. Jetzt das fertige Paket in demselben Konto. Sein Proxy steht schon vor dem
      # ersten Start auf diesem Rechner, gekoppelt wird nichts
      $paket = Get-Item "$Pakete\echt\werkbank-dienst-*-win-x64.zip"; Write-Zeile "`nDas echte Programm als Dienst: $($paket.Name), SHA-256 $((Get-FileHash $paket.FullName).Hash.Substring(0, 16))"
      Expand-Archive $paket.FullName "$ordner\echt"; $wo = (Get-ChildItem "$ordner\echt").FullName; New-Item -ItemType Directory $echteDaten | Out-Null
      [IO.File]::WriteAllText("$echteDaten\remote.json", '{"enabled":false,"proxy":"http://127.0.0.1:9"}'); icacls.exe "$ordner\echt" /setowner '*S-1-5-32-544' /T /C /Q | Out-Null; icacls.exe $echteDaten /setowner "*$sid" /T /C /Q | Out-Null
      $argumente = "einrichten --name $name --sid $sid --sprache de --fenster --node `"$wo\node\node.exe`" --skript `"$wo\dist\werkbank.js`" --daten `"$echteDaten`""
      Test-Einrichten 'einrichten' (Invoke-Einrichten @($wort2)) 0 'Running'
      $offen = Wait-Bis { Test-Leitung }
      $p = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq "$wo\node\node.exe" -and $_.CommandLine -like '*run --supervised*' })
      Test-Satz 'es läuft und nimmt Befehle an' ([ordered]@{ "ein Prozess, es sind $($p.Count)" = $p.Count -eq 1; 'seine Leitung für die Befehlszeile ist offen' = $offen })
      $r = Invoke-Dienstprogramm $exe "anhalten --name $name"; Open-EchteDaten; $log = @(Get-Content "$echteDaten\protokoll.log" -Encoding UTF8 -Tail 15 -ErrorAction SilentlyContinue)
      Test-Satz 'anhalten endet sauber' ([ordered]@{ "Exitcode 0, war $($r.code)" = $r.code -eq 0; 'im Protokoll steht der Start' = $log -match 'gestartet|started'; 'zuletzt steht dort, dass es sich selbst beendet hat' = "$($log[-1])" -cmatch '\b(Beendet|Stopped)\s*$'; 'kein Prozess davon lebt' = Wait-Bis { -not @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like "$wo\*" }).Count } 120 }) "$($r.text)`n$($log -join "`n")"
      $r = Invoke-Dienstprogramm $exe "entfernen --name $name --sid $sid"
      Test-Satz 'entfernen' ([ordered]@{ "Exitcode 0, war $($r.code)" = $r.code -eq 0; 'Dienst weg' = Wait-Bis { -not (Test-Path $eintrag) } 120; 'Programmdatei weg' = -not (Test-Path $platz) }) $r.text
    }
    # Das Profil: Ist es noch geladen, darf es nicht an uns liegen
    if (Test-Geladen $sid) {
      $halter = @(Get-Halter $sid); foreach ($h in $halter) { Write-Zeile "  Das Profil hat offen: $($h.text)" }
      if ([Halter]::Verschlossen) { Write-Zeile "  $([Halter]::Verschlossen) geschützte Prozesse ließen sich nicht ansehen." }
      Test-Satz 'das Profil ist noch geladen, aber nicht unseretwegen' ([ordered]@{ 'der Dienst, der nichts tut, hinterließ es genauso' = $haelt -ne $false; 'keinem Programm aus dem Paket gehört ein offener Schlüssel' = -not @($halter | Where-Object { $_.pfad -like "$ordner\*" -or $_.pfad -like "$platz\*" }).Count; 'kein Prozess des Kontos lebt' = -not @(Get-Process -IncludeUserName | Where-Object { $_.UserName -eq "$env:COMPUTERNAME\$name" }).Count })
    }
  }

  Write-Zeile "`nEntfernen"
  [IO.File]::WriteAllText("$env:WERKBANK_ZIEL\dist\brief.txt", 'wichtig')
  $r = Invoke-Skript "$env:WERKBANK_ZIEL\uninstall.ps1"
  $rest = @(Get-ChildItem $env:WERKBANK_ZIEL -Recurse -File).Name -join ','
  Test-Satz "uninstall.ps1 nimmt nur das Eigene mit$(if ($env:WERKBANK_SCHON_WEG) { ', auch wenn der Dienst währenddessen verschwindet' } elseif ($Dienst) { ', auch wenn der Dienst schon von Hand entfernt ist' })" ([ordered]@{ "Exitcode 0, war $($r.code)" = $r.code -eq 0; "übrig ist nur brief.txt, war: $rest" = $rest -eq 'brief.txt'; 'keine Aufgabe mehr da' = (Invoke-Still { schtasks.exe /query /tn $name }).code -ne 0; 'Umlaute heil' = $r.text -notmatch '[\u251c\u00c3\ufffd]' }) $r.text
  Remove-Item Env:\WERKBANK_SCHON_WEG -ErrorAction SilentlyContinue
  Remove-Item $env:WERKBANK_ZIEL -Recurse -Force; Install-Fassung '1.0.1' | Out-Null
  # Ein Unterordner, der woandershin zeigt, und dort liegen Dateien, die so heißen wie unsere. Daneben eine Junction, die mit dem Paket nichts zu tun hat
  $aussen = "$ordner\aussen"; New-Item -ItemType Directory "$aussen\Projekte" | Out-Null; [IO.File]::WriteAllText("$aussen\Projekte\brief.txt", 'wichtig')
  Move-Item "$env:WERKBANK_ZIEL\node_modules" "$aussen\node_modules"
  foreach ($o in 'node_modules', 'Projekte') { New-Item -ItemType Junction -Path "$env:WERKBANK_ZIEL\$o" -Value "$aussen\$o" | Out-Null }
  function Get-Aussen { @(Get-ChildItem $aussen -Recurse -File | ForEach-Object { "$($_.FullName) $($_.Length)" }) -join "`n" }
  $vorher = Get-Aussen; $r = Install-Fassung '1.0.2'
  Test-Satz 'eine Junction nach außen: Aktualisieren lehnt ab, außerhalb fehlt nichts' ($r.code -ne 0 -and $vorher.Contains('koffi') -and (Get-Aussen) -ceq $vorher) $r.text
  $r = Invoke-Skript "$env:WERKBANK_ZIEL\uninstall.ps1"
  Test-Satz '… uninstall.ps1 nimmt das Programm mit, außerhalb fehlt nichts' ($r.code -eq 0 -and (Get-Aussen) -ceq $vorher -and (@(Get-ChildItem $env:WERKBANK_ZIEL -Force).Name -join ',') -eq 'node_modules,Projekte') "$($r.text)`n$(Get-Aussen)"
  foreach ($o in 'node_modules', 'Projekte') { [IO.Directory]::Delete("$env:WERKBANK_ZIEL\$o") } # nur die Junction
  Remove-Item $env:WERKBANK_ZIEL -Recurse -Force; Install-Fassung '1.0.1' | Out-Null
  $r = Invoke-Skript "$env:WERKBANK_ZIEL\uninstall.ps1"
  Test-Satz 'und ohne Fremdes den ganzen Ordner, die Daten bleiben' ($r.code -eq 0 -and -not (Test-Path $env:WERKBANK_ZIEL) -and (Test-Path $daten)) $r.text
  Test-Satz 'der PATH ist unverändert' ($pfadVorher -ceq (Get-Pfad))
} catch { Test-Satz 'der Lauf geht bis zum Ende' $false "$_`nZeile $($_.InvocationInfo.ScriptLineNumber): $($_.InvocationInfo.Line.Trim())" } finally { Remove-Alles }
$script:lage = $false
if ($Dienst) {
  $spaeter = Get-BeimNeustart
  Test-Satz 'das Testkonto und sein Profil sind weg' ([ordered]@{ 'Konto' = -not (Get-LocalUser $name -ErrorAction SilentlyContinue); 'Eintrag des Profils' = -not @(Get-Profile).Count; 'Ordner, spätestens beim nächsten Neustart' = -not @(Get-Profilordner | Where-Object { $spaeter -notcontains "\??\$_" }).Count; 'Dienst' = -not (Get-Service "$name*"); $ordner = -not (Test-Path $ordner) })
  Show-Reste
}
Write-Zeile "`n$script:gut gut, $script:schlecht Fehler"
Stop-Lauf ([int]($script:schlecht -gt 0))

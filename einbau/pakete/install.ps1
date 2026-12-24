# Installiert Werkbank für dein Windows-Konto, ohne Administratorrechte. Ein zweiter Aufruf aus einem neueren Paket aktualisiert.
# Installs Werkbank for your Windows account, without administrator rights. Running it again from a newer package updates it.
#   powershell -ExecutionPolicy Bypass -File install.ps1
$ErrorActionPreference = 'Stop'
Get-ChildItem -LiteralPath $PSScriptRoot -Recurse -File | Unblock-File
# Node schreibt UTF-8. Geht die Ausgabe in eine Datei oder in die ISE statt in ein Terminal, läse Windows PowerShell sie sonst in der Zeichentabelle der Eingabeaufforderung
$zeichen = [Console]::OutputEncoding
try {
  try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { } # ohne Konsole geht das nicht, dann bleibt es bei den falschen Umlauten
  $ErrorActionPreference = 'Continue' # umgeleitet gälte sonst schon ein Satz auf stderr als Abbruch
  & "$PSScriptRoot\node\node.exe" "$PSScriptRoot\dist\installieren.js" @args
  $code = $LASTEXITCODE
} finally { $ErrorActionPreference = 'Stop'; try { [Console]::OutputEncoding = $zeichen } catch { } }
if ($code -eq 3) { exit 0 } # Der Befehl gehört schon einem anderen Programm, der PATH bleibt, wie er ist
if ($code -ne 0) { exit $code }

$ziel = if ($env:WERKBANK_ZIEL) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:WERKBANK_ZIEL) } else { "$env:LOCALAPPDATA\Programs\werkbank-dienst" }
$umgebung = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
# Unverändert lesen: Ausgeschriebene %Variablen% im PATH sollen Variablen bleiben
$pfad = [string]$umgebung.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
if (($pfad -split ';') -notcontains "$ziel\bin") {
  # So angehängt, dass nach dem Entfernen Zeichen für Zeichen wieder dasteht, was vorher da war, auch ein Strichpunkt am Ende
  $neu = if (-not $pfad) { "$ziel\bin" } elseif ($pfad.EndsWith(';')) { "$pfad$ziel\bin;" } else { "$pfad;$ziel\bin" }
  $umgebung.SetValue('Path', $neu, $(if ($pfad) { $umgebung.GetValueKind('Path') } else { 'ExpandString' }))
  [Environment]::SetEnvironmentVariable('WERKBANK_PFAD', $null, 'User') # setzt nichts, sagt aber den offenen Fenstern Bescheid
}
$umgebung.Close()

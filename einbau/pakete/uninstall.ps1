# Entfernt Dienst und Programm. Einstellungen und Verbindungen bleiben liegen. / Removes service and program, keeps settings and connections.
#   powershell -ExecutionPolicy Bypass -File uninstall.ps1
$ErrorActionPreference = 'Stop'
$ziel = if ($env:WERKBANK_ZIEL) { $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:WERKBANK_ZIEL) } else { "$env:LOCALAPPDATA\Programs\werkbank-dienst" }
# Node schreibt UTF-8. Geht die Ausgabe in eine Datei oder in die ISE statt in ein Terminal, läse Windows PowerShell sie sonst in der Zeichentabelle der Eingabeaufforderung
$zeichen = [Console]::OutputEncoding
try {
  try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { } # ohne Konsole geht das nicht, dann bleibt es bei den falschen Umlauten
  $ErrorActionPreference = 'Continue' # umgeleitet gälte sonst schon ein Satz auf stderr als Abbruch
  & "$PSScriptRoot\node\node.exe" "$PSScriptRoot\dist\installieren.js" --entfernen @args
  $code = $LASTEXITCODE
} finally { $ErrorActionPreference = 'Stop'; try { [Console]::OutputEncoding = $zeichen } catch { } }
if ($code -ne 0) { exit $code }

$umgebung = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$pfad = [string]$umgebung.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$bleibt = ($pfad -split ';' | Where-Object { $_ -ne "$ziel\bin" }) -join ';'
if ($bleibt -ne $pfad) {
  if ($bleibt) { $umgebung.SetValue('Path', $bleibt, $umgebung.GetValueKind('Path')) } else { $umgebung.DeleteValue('Path') }
  [Environment]::SetEnvironmentVariable('WERKBANK_PFAD', $null, 'User')
}
$umgebung.Close()
Set-Location -LiteralPath $env:TEMP

# Nur was in der Liste des Pakets steht: In dem Ordner kann auch etwas liegen, das nicht zu Werkbank gehört
function Remove-Programm([string]$ordner) {
  $dateien = @([IO.File]::ReadAllLines("$ordner\INHALT") | Select-Object -Skip 1 | Where-Object { $_ } | ForEach-Object { $_.Replace('/', '\') })
  $unterordner = @($dateien | ForEach-Object { $d = [IO.Path]::GetDirectoryName($_); while ($d) { $d; $d = [IO.Path]::GetDirectoryName($d) } } | Sort-Object -Unique | Sort-Object Length -Descending)
  # Ist ein Unterordner eine Verknüpfung nach woanders hin, gehört nichts dahinter zu Werkbank, auch keine Datei, die so heißt wie eine von uns
  $umwege = @($unterordner | Where-Object { [IO.Directory]::Exists("$ordner\$_") -and (Get-Item -LiteralPath "$ordner\$_" -Force).LinkType })
  $eigenes = { $pfad = "$_\"; -not @($umwege | Where-Object { $pfad.StartsWith("$_\", 'OrdinalIgnoreCase') }) }
  $dateien = @($dateien | Where-Object $eigenes); $unterordner = @($unterordner | Where-Object $eigenes)
  # Die eben beendete Laufzeit und der Virenschutz geben ihre Dateien erst nach einem Augenblick frei
  for ($i = 0; $i -lt 20; $i++) {
    $da = @($dateien | Where-Object { [IO.File]::Exists("$ordner\$_") })
    if (-not $da) { break }
    foreach ($d in $da) { try { [IO.File]::SetAttributes("$ordner\$d", 'Normal'); [IO.File]::Delete("$ordner\$d") } catch { $grund = $_.Exception.InnerException.Message } }
    if ($i) { Start-Sleep -Milliseconds 250 }
  }
  $da = @($dateien | Where-Object { [IO.File]::Exists("$ordner\$_") })
  if ($da) { Write-Warning "$ordner\$($da[0]): $grund"; return $false }
  [IO.File]::Delete("$ordner\INHALT")
  foreach ($d in @($unterordner | ForEach-Object { "$ordner\$_" }) + $ordner) { if ([IO.Directory]::Exists($d) -and -not [IO.Directory]::GetFileSystemEntries($d)) { [IO.Directory]::Delete($d) } }
  return $true
}
if (-not (Remove-Programm $ziel)) { exit 1 }

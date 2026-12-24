@echo off
rem Der Umweg über title beendet die Stapeldatei vor dem Programm. Sonst fragt cmd nach Strg+C, ob es den „Batchvorgang“ abbrechen soll.
goto start
:start
setlocal
set "WB=%~dp0.."
endlocal & goto #_ende_# 2>nul || title %COMSPEC% & "%WB%\node\node.exe" "%WB%\dist\werkbank.js" %*

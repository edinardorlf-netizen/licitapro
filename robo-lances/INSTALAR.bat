@echo off
chcp 65001 >nul
setlocal
set DESTINO=C:\LicitaPro\robo-lances
echo ============================================================
echo  Arremate Auraxis - robo de lances - instalacao
echo ============================================================
if not exist "%~dp0config.env" if not exist "%~dp0config-novo.env" (echo FALTA o arquivo config.env com a chave do robo. Baixe de novo no Arremate. & pause & exit /b 1)

rem --- 0) Fica sempre em C:\LicitaPro\robo-lances (copia para la se foi extraido em outro lugar)
if /i not "%~dp0"=="%DESTINO%\" (
  echo Copiando para %DESTINO% ...
  robocopy "%~dp0." "%DESTINO%" /E /NFL /NDL /NJH /NJS /NP /XD perfil logs node_modules /XF config.env config-novo.env >nul
  if errorlevel 8 (echo Nao consegui copiar para %DESTINO%. & pause & exit /b 1)
  rem A chave baixada no Arremate nao apaga a de quem ja usa este computador: entra junto (juntar-config.js)
  if exist "%~dp0config-novo.env" copy /y "%~dp0config-novo.env" "%DESTINO%\config-novo.env" >nul
  if exist "%~dp0config.env" if not exist "%DESTINO%\config.env" copy /y "%~dp0config.env" "%DESTINO%\config.env" >nul
  call "%DESTINO%\INSTALAR.bat"
  exit /b
)
cd /d "%~dp0"

rem --- 1) Node.js
where node >nul 2>nul
if errorlevel 1 (
  echo 1/5 Node.js nao encontrado. Instalando o Node.js LTS pelo winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  echo.
  echo Node.js instalado. FECHE esta janela e de dois cliques em INSTALAR.bat de novo
  echo (em %DESTINO%^).
  echo Se o winget nao funcionou, instale o Node.js LTS em nodejs.org.
  pause & exit /b 0
)
echo 1/5 Node.js ok.
echo.
echo 2/5 Instalando o que o robo precisa...
call npm install --omit=dev --no-audit --no-fund
if errorlevel 1 (echo A instalacao falhou. & pause & exit /b 1)
if exist config-novo.env (
  if exist robo.pid call PARAR.bat >nul 2>nul
  node juntar-config.js
  if errorlevel 1 (pause & exit /b 1)
)
echo.
echo 3/5 Atalhos na area de trabalho: "Arremate - LIGAR robo" e "Arremate - DESLIGAR robo"...
rem Arremate (03/12/2026, pedido do dono): o robo NAO liga sozinho com o Windows; liga-se na hora da sessao.
rem O computador em que o robo foi ligado por ultimo e o que entra na sala de disputa.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\LicitaPro-robo-lances.vbs" >nul 2>nul
schtasks /delete /tn "LicitaPro robo-lances (vigia)" /f >nul 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command "$w=New-Object -ComObject WScript.Shell; $d=[Environment]::GetFolderPath('Desktop'); foreach($x in @(@('Arremate - LIGAR robo','LIGAR.bat'),@('Arremate - DESLIGAR robo','PARAR.bat'))){ $l=$w.CreateShortcut((Join-Path $d ($x[0]+'.lnk'))); $l.TargetPath=(Join-Path '%~dp0' $x[1]); $l.WorkingDirectory='%~dp0'; $l.Save() }" >nul 2>nul
if errorlevel 1 (echo     Nao consegui criar os atalhos: use LIGAR.bat e PARAR.bat nesta pasta.) else (echo     Feito.)
echo.
echo 4/5 Energia na tomada: o computador nao suspende nem hiberna sozinho enquanto o robo trabalha...
powercfg /change standby-timeout-ac 0 >nul 2>nul
powercfg /change hibernate-timeout-ac 0 >nul 2>nul
echo     Feito.
echo.
echo 5/5 Ligando o robo agora (segundo plano)...
if exist DESLIGADO.flag del DESLIGADO.flag
if exist PARAR.flag del PARAR.flag
wscript "%~dp0ROBO-OCULTO.vbs"
ping -n 8 127.0.0.1 >nul
echo.
echo ============================================================
echo  Pronto. O robo esta rodando em segundo plano.
echo  Nos dias de sessao: ligue pelo atalho "Arremate - LIGAR robo" no computador
echo  de onde vai participar. Depois desligue pelo "Arremate - DESLIGAR robo".
echo  Acompanhe no Arremate Auraxis (lances ao vivo).
echo  Registro do dia: VER-LOG.bat
echo ============================================================
pause

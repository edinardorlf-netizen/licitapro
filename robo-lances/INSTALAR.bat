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
echo 3/5 Ligando o Arremate a este computador (o botao "Iniciar a disputa" do app liga o robo daqui)...
rem Arremate (03/12/2026, pedido do dono): o robo NAO liga sozinho com o Windows; o app liga pelo link arremate://
rem e ele se desliga sozinho 15 min depois que nao houver disputa.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\LicitaPro-robo-lances.vbs" >nul 2>nul
schtasks /delete /tn "LicitaPro robo-lances (vigia)" /f >nul 2>nul
reg add "HKCU\Software\Classes\arremate" /ve /d "URL:Arremate Auraxis" /f >nul
reg add "HKCU\Software\Classes\arremate" /v "URL Protocol" /d "" /f >nul
reg add "HKCU\Software\Classes\arremate\shell\open\command" /ve /d "wscript.exe \"%~dp0ABRIR.vbs\" \"%%1\"" /f >nul
if errorlevel 1 (echo     Nao consegui ligar o link do Arremate. Use LIGAR.bat nesta pasta.) else (echo     Feito.)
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
echo  No Arremate: abra o processo e clique em "Iniciar a disputa" neste computador.
echo  Na 1a vez o navegador pergunta se pode abrir o Arremate: marque para sempre permitir.
echo  Registro do dia: VER-LOG.bat
echo ============================================================
pause

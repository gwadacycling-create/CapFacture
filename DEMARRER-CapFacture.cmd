@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Installe Node.js 22.13 ou une version LTS plus recente depuis https://nodejs.org/
  echo Puis relance ce fichier.
  pause
  exit /b 1
)
node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo CapFacture a besoin de Node.js 22.13 ou plus recent.
  pause
  exit /b 1
)
echo CapFacture fonctionne tant que cette fenetre reste ouverte.
node server.js --open
if errorlevel 1 pause
endlocal

@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"
if errorlevel 1 (
  echo Instale o Node.js 24 ou superior e abra novamente.
  pause
  exit /b 1
)
set "EDY_DATABASE_URL="
set "EDY_ENV=development"
set "EDY_HOST=127.0.0.1"
set "EDY_DATABASE_URL_FILE="
set "EDY_OIDC_SECRET_FILE="
set "EDY_MODE=demo"
set "EDY_SIMULATOR="
set "EDY_DATA_DIR=%~dp0data\rc3"
set "PORT=3281"
echo EDY Enterprise - demonstracao local
echo Aguarde o endereco http://127.0.0.1:3281/ e abra no navegador.
echo Para encerrar, pressione Ctrl+C nesta janela.
node server/start.ts
if errorlevel 1 pause

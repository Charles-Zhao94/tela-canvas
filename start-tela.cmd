@echo off
setlocal
cd /d "%~dp0"

if not exist "rust\target\debug\tela-gateway.exe" goto build
if not exist "rust\target\debug\tela-sidecar.exe" goto build
goto run

:build
echo 正在编译 tela-gateway 和 tela-sidecar ...
cargo build --manifest-path rust\Cargo.toml --bins
if errorlevel 1 exit /b 1

:run
if not exist "data" mkdir "data"
start "tela-gateway" cmd /k "set TELA_PORT=7416&& set TELA_DATA=%CD%\data&& rust\target\debug\tela-gateway.exe"
start "tela-web" cmd /k "pnpm dev:web"
echo 等待开发服务器启动...
timeout /t 4 /nobreak >nul
start "" http://localhost:3000
endlocal

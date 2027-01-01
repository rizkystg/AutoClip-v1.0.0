@echo off
setlocal EnableExtensions
title AutoClip v1.0.0 - Standalone Lokal PC

echo ==================================================
echo   AutoClip v1.0.0 - Mode Standalone Lokal PC
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [PERLU INSTALASI] Node.js belum terpasang di PC ini.
  where winget >nul 2>nul
  if not errorlevel 1 (
    set /p INSTALL_NODE="Pasang Node.js LTS otomatis lewat winget sekarang? (Y/N): "
    if /i "%INSTALL_NODE%"=="Y" (
      winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
      echo.
      echo Selesai! Tutup jendela ini lalu buka ulang start-windows.bat.
      pause
      exit /b 0
    )
  )
  echo Unduh manual Node.js LTS ^(22+^) dari: https://nodejs.org
  pause
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [PERINGATAN] FFmpeg belum terpasang di PC ini.
  where winget >nul 2>nul
  if not errorlevel 1 (
    set /p INSTALL_FF="Pasang FFmpeg lengkap (NVIDIA/AMD/Intel) lewat winget sekarang? (Y/N): "
    if /i "%INSTALL_FF%"=="Y" (
      winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
      echo.
      echo FFmpeg terpasang! Tutup jendela ini lalu buka ulang start-windows.bat.
      pause
      exit /b 0
    )
  ) else (
    echo Pasang FFmpeg dengan perintah: winget install Gyan.FFmpeg
  )
  echo.
)

if not exist ".env" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env" >nul
    echo [LANGKAH PERTAMA] File .env baru dibuat.
    echo Dapatkan API Key gratis di: https://aistudio.google.com/apikey
    echo Notepad akan terbuka - ganti MY_GEMINI_API_KEY dengan kunci API Anda lalu Save.
    echo.
    start "" notepad ".env"
    pause
  )
)

findstr /C:"MY_GEMINI_API_KEY" ".env" >nul 2>nul
if not errorlevel 1 (
  echo [INFO] GEMINI_API_KEY di .env masih placeholder.
  echo Membuka .env agar Anda bisa mengisinya ^(Ctrl+S untuk simpan^)...
  start "" notepad ".env"
  pause
)

if not exist "node_modules\tsx" (
  echo [1/2] Memasang paket lokal ^(hanya pertama kali^)...
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] Gagal memasang dependensi npm.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [INFO] Membangun tampilan produksi lokal...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Build produksi gagal.
    pause
    exit /b 1
  )
)

node scripts/check-local.mjs

echo [2/2] Menyalakan AutoClip v1.0.0 di http://localhost:3000 ...
echo Biarkan jendela ini terbuka selama memakai aplikasi.
echo Tekan Ctrl+C untuk berhenti.
echo.

set "NODE_ENV=production"
set "PORT=3000"
start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
call npx tsx server.ts

pause

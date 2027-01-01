@echo off
setlocal EnableExtensions
title AutoClip v1.0.0 - Build Software Windows (.exe)

echo ==================================================
echo   AutoClip v1.0.0 - Build Software Windows (.exe)
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang di PC ini.
  echo Pasang Node.js LTS ^(22+^) dari: https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\esbuild" (
  echo [1/4] Memasang dependensi root ^(hanya pertama kali^)...
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] Gagal memasang dependensi root.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [2/4] Membangun tampilan produksi...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] Gagal membangun frontend.
    pause
    exit /b 1
  )
) else (
  echo [2/4] Menggunakan hasil build dist\ yang sudah siap.
)

echo [3/4] Menyiapkan bundel server lokal untuk software...
if not exist "desktop\app" mkdir "desktop\app"
call npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=desktop\app\server.mjs
if errorlevel 1 (
  echo [ERROR] Gagal mem-bundle server.ts.
  pause
  exit /b 1
)

if exist "desktop\app\dist" rmdir /s /q "desktop\app\dist"
xcopy /E /I /Y "dist" "desktop\app\dist" >nul
copy /Y ".env.example" "desktop\app\.env.example" >nul

echo [4/4] Memasang Electron dan membuat file .exe ^(setup + portable^)...
pushd desktop
if not exist "node_modules\electron-updater" (
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    popd
    echo [ERROR] Gagal memasang dependensi desktop.
    pause
    exit /b 1
  )
)

set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx electron-builder --win nsis portable -c.win.signAndEditExecutable=false
if errorlevel 1 (
  popd
  echo [ERROR] Gagal membuat file installer .exe.
  pause
  exit /b 1
)
popd

echo.
echo [SELESAI] Software Windows berhasil dibuat!
echo Lokasi file .exe: desktop\dist-installer\
if exist "desktop\dist-installer" start "" explorer "desktop\dist-installer"
echo.
echo Catatan: pastikan FFmpeg lengkap sudah terpasang di PC agar render GPU
echo ^(NVIDIA NVENC / AMD AMF / Intel Quick Sync^) langsung aktif.
pause

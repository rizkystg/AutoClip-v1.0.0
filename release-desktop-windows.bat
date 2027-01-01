@echo off
setlocal EnableExtensions
title AutoClip v1.0.0 - Rilis Update Otomatis ke GitHub

echo ======================================================
echo   AutoClip v1.0.0 - Rilis Update Otomatis (GitHub)
echo ======================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang di PC ini.
  pause
  exit /b 1
)

findstr /C:"GANTI_USERNAME_GITHUB" "desktop\package.json" >nul 2>nul
if not errorlevel 1 (
  echo [PERLU KONFIGURASI] Edit file desktop\package.json terlebih dahulu:
  echo Ganti "GANTI_USERNAME_GITHUB" dengan username GitHub Anda.
  echo Lalu pastikan repositori GitHub sudah dibuat.
  echo.
  start "" notepad "desktop\package.json"
  pause
  exit /b 1
)

if "%GH_TOKEN%"=="" (
  echo Masukkan GitHub Personal Access Token ^(scope: repo^) untuk upload rilis.
  echo Buat token di: https://github.com/settings/tokens
  echo.
  set /p GH_TOKEN="GH_TOKEN: "
)

if "%GH_TOKEN%"=="" (
  echo [ERROR] GH_TOKEN wajib diisi untuk mengunggah rilis ke GitHub.
  pause
  exit /b 1
)

set /p NEW_VER="Masukkan nomor versi rilis baru (format X.Y.Z, contoh 1.0.1 atau 0.0.1): "
if "%NEW_VER%"=="" (
  echo [ERROR] Nomor versi tidak boleh kosong.
  pause
  exit /b 1
)

node -e "if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/.test(process.argv[1])){process.exit(1);}" "%NEW_VER%"
if errorlevel 1 (
  echo [ERROR] Format versi "%NEW_VER%" tidak valid.
  echo Gunakan format 3 angka dipisah titik tanpa nol di depan, contoh: 1.0.1 atau 0.0.1
  pause
  exit /b 1
)

echo.
echo [1/4] Memperbarui versi di desktop\package.json ke %NEW_VER% ...
node -e "const fs=require('fs');const p='desktop/package.json';const j=JSON.parse(fs.readFileSync(p,'utf8'));j.version=process.argv[1];fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n');" "%NEW_VER%"
if errorlevel 1 (
  echo [ERROR] Gagal memperbarui versi.
  pause
  exit /b 1
)

echo [2/4] Membangun tampilan produksi terbaru...
if not exist "node_modules\esbuild" (
  call npm install --legacy-peer-deps --no-audit --no-fund
)
call npm run build
if errorlevel 1 (
  echo [ERROR] Build frontend gagal.
  pause
  exit /b 1
)

echo [3/4] Menyiapkan bundel server lokal...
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

echo [4/4] Build .exe dan unggah rilis v%NEW_VER% ke GitHub Releases...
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
call npm run release:win
if errorlevel 1 (
  popd
  echo [ERROR] Gagal mempublikasikan rilis ke GitHub.
  pause
  exit /b 1
)
popd

echo.
echo [SELESAI] Rilis v%NEW_VER% berhasil diunggah ke GitHub Releases!
echo Pengguna aplikasi AutoClip-Setup.exe akan otomatis menerima pembaruan.
pause

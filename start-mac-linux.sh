#!/usr/bin/env bash
set -e

echo "=================================================="
echo "  AutoClip v1.0.0 - Mode Standalone Lokal PC"
echo "=================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js belum terpasang di perangkat ini."
  echo "Pasang Node.js LTS (22+) dari: https://nodejs.org"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[PERINGATAN] FFmpeg belum ditemukan di PATH."
  echo "macOS : brew install ffmpeg"
  echo "Linux : sudo apt install ffmpeg (atau paket distro Anda)"
  echo ""
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp ".env.example" ".env"
  echo "[INFO] File .env baru dibuat dari .env.example."
  echo "       Ambil API key di https://aistudio.google.com/apikey"
  echo "       lalu isi GEMINI_API_KEY di file .env."
  echo ""
fi

if [ ! -d "node_modules/tsx" ]; then
  echo "[1/2] Memasang paket lokal (hanya pertama kali)..."
  npm install --legacy-peer-deps --no-audit --no-fund
fi

if [ ! -f "dist/index.html" ]; then
  echo "[INFO] Membangun tampilan produksi lokal..."
  npm run build
fi

node scripts/check-local.mjs

echo "[2/2] Menyalakan AutoClip v1.0.0 di http://localhost:3000 ..."
echo "Tekan Ctrl+C untuk berhenti."
echo ""

(
  sleep 2
  if command -v open >/dev/null 2>&1; then
    open "http://localhost:3000" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:3000" >/dev/null 2>&1 || true
  fi
) &

NODE_ENV=production PORT=3000 npx tsx server.ts

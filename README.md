# AutoClip v1.0.0 — Software Desktop (.exe) + Auto-Update & GPU Lokal

Aplikasi ini berjalan **hybrid** untuk memotong hingga **20 klip** otomatis yang variatif, sadar tampilan gameplay/HUD, dan patuh pada arahan momen Anda:
- **Lokal di PC Anda**: pembacaan video, pemotongan linimasa, subtitle ASS, dan render FFmpeg memakai **GPU fisik PC Anda** (**NVIDIA NVENC**, **AMD AMF/VAAPI**, atau **Intel Quick Sync/VAAPI**).
- **Terhubung ke layanan AI**: deteksi momen otomatis, pembacaan layar game, subtitle, dan penulisan ulang hook/caption diproses menggunakan `GEMINI_API_KEY` Anda.

## Opsi 1: Software Windows (`.exe` Setup & Portable)
1. Pastikan **Node.js 22+** dan **FFmpeg lengkap** (`winget install Gyan.FFmpeg`) terpasang di PC.
2. Klik dua kali **`build-desktop-windows.bat`**.
3. Setelah selesai, folder `desktop\dist-installer\` akan terbuka berisi:
   - **`AutoClip-Setup-1.0.0.exe`** (installer Windows, mendukung auto-update)
   - **`AutoClip-Portable-1.0.0.exe`** (software portabel tanpa install)

## Auto-Update Otomatis Satu Pintu (GitHub Releases)
1. Buat repositori publik baru di GitHub bernama `AutoClip` (misalnya `https://github.com/USERNAME/AutoClip`).
2. Buka `desktop\package.json`, lalu ganti `"GANTI_USERNAME_GITHUB"` dengan username GitHub Anda (dan sesuaikan `"repo"` bila memakai nama repositori lain).
3. Buat GitHub Personal Access Token (scope `repo`) di `https://github.com/settings/tokens`.
4. Setiap kali Anda ingin merilis versi baru (format SemVer `X.Y.Z`, contoh `1.0.1`), jalankan **`release-desktop-windows.bat`** di PC **atau** gunakan **GitHub Actions** (tab **Actions → Release AutoClip Windows → Run workflow**) untuk mem-build `.exe` dan menerbitkannya otomatis ke **GitHub Releases** lengkap dengan `latest.yml`.
5. Saat pengguna mengklik **Cek Pembaruan** (atau saat membuka **`AutoClip-Setup.exe`**), aplikasi akan otomatis mengecek, mengunduh, lalu memasang pembaruan dan membuka ulang sendiri.

## Opsi 2: Jalankan Cepat di Browser Lokal (1 Klik)
1. **Windows**: klik dua kali `start-windows.bat`.
2. **macOS / Linux**:
   ```bash
   chmod +x start-mac-linux.sh
   ./start-mac-linux.sh
   ```

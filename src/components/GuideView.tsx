import React, { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';

export const GuideView: React.FC<{ onGoToStudio: () => void }> = ({ onGoToStudio }) => {
  const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const isDesktop = typeof window !== 'undefined' && Boolean(window.klipDesktop?.isDesktop);

  useEffect(() => {
    const bridge = typeof window !== 'undefined' ? window.klipDesktop : undefined;
    if (!bridge?.isDesktop) {
      fetch('/api/latest-release-info')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const ver = data?.latestVersion || data?.currentVersion;
          if (ver) setDesktopVersion(String(ver));
        })
        .catch(() => {});
      return;
    }
    let currentVer = '';
    bridge
      .getVersion()
      .then((v) => {
        currentVer = v;
        setDesktopVersion(v);
      })
      .catch(() => {});
    return bridge.onUpdateStatus((payload) => {
      if (payload.status === 'checking') {
        setCheckingUpdate(true);
        setUpdateMsg('Memeriksa pembaruan...');
      } else if (payload.status === 'not-available') {
        setCheckingUpdate(false);
        setUpdateMsg(`Sudah menggunakan versi terbaru (v${payload.version || currentVer}).`);
      } else if (payload.status === 'available') {
        setCheckingUpdate(true);
        setUpdateMsg(`Pembaruan v${payload.version} ditemukan — mengunduh otomatis...`);
      } else if (payload.status === 'downloading') {
        setCheckingUpdate(true);
        setUpdateMsg(`Mengunduh pembaruan otomatis (${payload.percent ?? 0}%)...`);
      } else if (payload.status === 'unconfigured' || payload.status === 'error') {
        setCheckingUpdate(false);
        setUpdateMsg(payload.message || 'Gagal memeriksa pembaruan.');
      } else if (payload.status === 'downloaded') {
        setCheckingUpdate(false);
        setUpdateMsg(
          payload.autoInstalling
            ? `Pembaruan v${payload.version} siap — memasang dan memulai ulang otomatis...`
            : `Pembaruan v${payload.version} sudah diunduh dan siap dipasang.`
        );
      }
    });
  }, []);

  const handleCheckUpdate = async () => {
    const bridge = window.klipDesktop;
    if (!bridge?.isDesktop) return;
    setCheckingUpdate(true);
    setUpdateMsg('Memeriksa pembaruan...');
    const res = await bridge.checkForUpdates();
    if (!res.ok && res.error) {
      setCheckingUpdate(false);
      setUpdateMsg(res.error);
    }
  };

  return (
    <main className="mx-auto w-full max-w-[920px] px-6 py-12">
      <div className="space-y-3 border-b border-white/[0.08] pb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-[#F1F3F6]">
          Cara kerja AutoClip{desktopVersion ? ` v${desktopVersion}` : ''}
        </h1>
        <p className="max-w-2xl text-[15px] leading-relaxed text-[#9AA2B0]">
          Pratinjau dan pemotongan linimasa berjalan instan di browser, sedangkan proses ekspor
          merender langsung dari file video sumber asli agar ketajaman dan frame rate asli
          (termasuk 60 fps) tetap terjaga tanpa penurunan kualitas.
        </p>
      </div>

      <div className="divide-y divide-white/[0.08]">
        <section className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <h2 className="text-base font-semibold text-[#F1F3F6]">
              01. Unggah video atau tempel tautan live
            </h2>
          </div>
          <div className="text-sm leading-relaxed text-[#9AA2B0] sm:col-span-8">
            Pilih file rekaman MP4, WebM, MOV, atau MKV, maupun tempel tautan replay live / VOD /
            clip dari <strong>YouTube, Twitch, TikTok,</strong> atau <strong>Kick</strong>. Untuk
            impor tautan langsung di mode PC/Desktop, pastikan{' '}
            <code className="font-mono text-xs text-[#E5E9F0]">yt-dlp</code> terpasang (misalnya{' '}
            <code className="font-mono text-xs text-[#E5E9F0]">winget install yt-dlp.yt-dlp</code>).
            Gunakan opsi rentang waktu agar tidak perlu mengunduh seluruh siaran berjam-jam.
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <h2 className="text-base font-semibold text-[#F1F3F6]">02. Deteksi momen &amp; subtitle</h2>
          </div>
          <div className="text-sm leading-relaxed text-[#9AA2B0] sm:col-span-8">
            Sistem menganalisis alur pembicaraan, mengidentifikasi hook 3 detik pertama, insight,
            atau momen menarik sesuai target durasi yang Anda pilih, lalu menyusun draf judul,
            caption, tagar, dan baris subtitle sinkron pada setiap klip.
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <h2 className="text-base font-semibold text-[#F1F3F6]">03. Rapikan &amp; atur bingkai</h2>
          </div>
          <div className="text-sm leading-relaxed text-[#9AA2B0] sm:col-span-8">
            Geser pegangan oranye di linimasa untuk memperhalus titik mulai dan selesai. Pilih
            rasio 9:16 untuk TikTok/Reels/Shorts, 1:1 untuk feed, atau 16:9 untuk lanskap. Mode
            Crop memungkinkan Anda menggeser fokus horizontal agar pembicara tetap di tengah; mode
            Blur Fit menampilkan seluruh frame asli dengan latar buram.
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <h2 className="text-base font-semibold text-[#F1F3F6]">04. Ekspor video &amp; SRT</h2>
          </div>
          <div className="text-sm leading-relaxed text-[#9AA2B0] sm:col-span-8">
            Klik Ekspor Klip atau buka tab Ekspor untuk merender beberapa klip sekaligus. Pilih
            format <strong>MP4 (H.264)</strong>, <strong>MOV</strong>, <strong>MKV</strong>, atau{' '}
            <strong>WebM</strong> beserta resolusi (Asli, 1080p, 720p), FPS (30/60), dan tingkat
            kualitas agar hasil video tetap tajam mendekati sumber aslinya.
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-12">
          <div className="sm:col-span-4">
            <h2 className="text-base font-semibold text-[#F1F3F6]">
              05. Mode lokal + GPU (NVIDIA / AMD / Intel)
            </h2>
          </div>
          <div className="space-y-3 text-sm leading-relaxed text-[#9AA2B0] sm:col-span-8">
            <p>
              Untuk memakai GPU fisik di PC Anda (NVIDIA NVENC, AMD AMF/VAAPI, atau Intel Quick
              Sync/VAAPI), unduh paket standalone di bawah, ekstrak ke PC, lalu jalankan{' '}
              <code className="font-mono text-xs text-[#E5E9F0]">start-windows.bat</code> (browser
              lokal) atau{' '}
              <code className="font-mono text-xs text-[#E5E9F0]">build-desktop-windows.bat</code>{' '}
              untuk membuat software Windows (
              <code className="font-mono text-xs text-[#E5E9F0]">.exe</code> installer &amp;
              portable tanpa jendela CMD).
            </p>
            <p>
              Pastikan Node.js 22+ dan FFmpeg versi lengkap terpasang di PC, lalu isi{' '}
              <code className="font-mono text-xs text-[#E5E9F0]">GEMINI_API_KEY</code> dari Google
              AI Studio di file <code className="font-mono text-xs text-[#E5E9F0]">.env</code>.
              Render video dan GPU berjalan lokal di PC, sementara deteksi momen otomatis tetap
              terhubung ke server Gemini Google AI Studio.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {!isDesktop && (
                <a
                  href="/api/download-setup-exe"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-orange-500/50 bg-orange-500/10 px-4 py-2 text-xs font-semibold text-orange-300 transition-colors hover:bg-orange-500/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh Installer Windows (.exe)
                </a>
              )}

              <a
                href="/api/download-standalone"
                download={desktopVersion ? `AutoClip-v${desktopVersion}-Standalone-PC.zip` : 'AutoClip-Standalone-PC.zip'}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                  isDesktop
                    ? 'border-orange-500/50 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20'
                    : 'border-white/15 text-[#F1F3F6] hover:bg-white/[0.06]'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                Unduh Paket Standalone PC (.zip)
              </a>

              {isDesktop && (
                <button
                  type="button"
                  disabled={checkingUpdate}
                  onClick={handleCheckUpdate}
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-white/15 px-4 py-2 text-xs font-medium text-[#F1F3F6] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                  Cek Pembaruan{desktopVersion ? ` (v${desktopVersion})` : ''}
                </button>
              )}
            </div>
            {isDesktop && updateMsg && (
              <p className="text-xs text-[#C4CBD6]">{updateMsg}</p>
            )}
          </div>
        </section>
      </div>

      <div className="pt-4">
        <button
          type="button"
          onClick={onGoToStudio}
          className="rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-600"
        >
          Kembali ke Studio
        </button>
      </div>
    </main>
  );
};

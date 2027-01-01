import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

export interface DesktopUpdatePayload {
  status:
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'unconfigured'
    | 'error';
  version?: string;
  percent?: number;
  autoInstalling?: boolean;
  message?: string;
}

export interface KlipDesktopBridge {
  isDesktop: boolean;
  getVersion: () => Promise<string>;
  checkForUpdates: () => Promise<{ ok: boolean; error?: string }>;
  downloadUpdate: () => Promise<{ ok: boolean; error?: string }>;
  installUpdate: () => void;
  onUpdateStatus: (cb: (payload: DesktopUpdatePayload) => void) => () => void;
}

declare global {
  interface Window {
    klipDesktop?: KlipDesktopBridge;
  }
}

export const DesktopUpdateBar: React.FC = () => {
  const [payload, setPayload] = useState<DesktopUpdatePayload | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const bridge = window.klipDesktop;
    if (!bridge?.isDesktop) return;
    return bridge.onUpdateStatus((next) => {
      if (next.status === 'available' || next.status === 'downloading' || next.status === 'downloaded') {
        setDismissed(false);
        setPayload(next);
      } else if (next.status === 'error') {
        setPayload(next);
      }
    });
  }, []);

  const bridge = typeof window !== 'undefined' ? window.klipDesktop : undefined;
  if (!bridge?.isDesktop || !payload || dismissed) return null;

  if (payload.status === 'available') {
    return (
      <div className="flex items-center justify-between gap-3 border-b border-orange-500/30 bg-orange-500/10 px-6 py-2 text-xs text-orange-100">
        <span>
          Pembaruan <strong>v{payload.version}</strong> ditemukan — mengunduh otomatis...
        </span>
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-orange-300" />
      </div>
    );
  }

  if (payload.status === 'downloading') {
    const pct = Math.max(0, Math.min(100, payload.percent ?? 0));
    return (
      <div className="flex items-center justify-between gap-4 border-b border-orange-500/30 bg-[#15181F] px-6 py-2 text-xs text-[#E5E9F0]">
        <span className="shrink-0">Mengunduh pembaruan otomatis...</span>
        <div className="flex max-w-xs flex-1 items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
            <div
              style={{ width: `${pct}%` }}
              className="h-full bg-orange-500 transition-[width] duration-150"
            />
          </div>
          <span className="font-mono tabular-nums">{pct}%</span>
        </div>
      </div>
    );
  }

  if (payload.status === 'downloaded') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-500/30 bg-emerald-500/10 px-6 py-2 text-xs text-emerald-100">
        <span>
          {payload.autoInstalling ? (
            <>
              Pembaruan <strong>v{payload.version}</strong> siap — memasang dan memulai ulang
              otomatis...
            </>
          ) : (
            <>
              Pembaruan <strong>v{payload.version}</strong> sudah diunduh. Mulai ulang untuk
              menerapkan (API key &amp; proyek Anda tetap aman).
            </>
          )}
        </span>
        <button
          type="button"
          onClick={() => bridge.installUpdate()}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-600 px-3 py-1 font-semibold text-white transition-colors hover:bg-emerald-500"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Pasang Sekarang
        </button>
      </div>
    );
  }

  if (payload.status === 'error' && payload.message) {
    return (
      <div className="flex items-center justify-between gap-3 border-b border-red-500/30 bg-red-500/10 px-6 py-2 text-xs text-red-200">
        <span className="truncate">Gagal memeriksa pembaruan: {payload.message}</span>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Tutup pesan error update"
          className="shrink-0 text-red-200/70 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return null;
};

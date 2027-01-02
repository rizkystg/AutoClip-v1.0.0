import React from 'react';
import type {
  AspectRatioPreset,
  EncoderCapability,
  ExportEncoder,
  ExportFormat,
  ExportFps,
  ExportQuality,
  ExportResolution,
  ExportSettings,
} from '../types';
import { getExportDimensions } from '../utils/videoRenderer';

interface ExportSettingsPanelProps {
  settings: ExportSettings;
  availableFormats: ExportFormat[];
  encoders?: EncoderCapability[];
  aspectRatio: AspectRatioPreset;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps?: number | null;
  compact?: boolean;
  onChange: (next: ExportSettings) => void;
}

const FORMAT_LABELS: { id: ExportFormat; label: string; note: string }[] = [
  { id: 'mp4', label: 'MP4', note: 'H.264 + AAC · Cocok untuk semua platform' },
  { id: 'mov', label: 'MOV', note: 'H.264 + AAC · Ideal untuk editing macOS' },
  { id: 'mkv', label: 'MKV', note: 'H.264 + AAC · Kontainer arsip serbaguna' },
  { id: 'webm', label: 'WebM', note: 'VP9 + Opus · Ukuran efisien & tajam' },
];

const RESOLUTION_LABELS: { id: ExportResolution; label: string }[] = [
  { id: 'source', label: 'Asli' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
];

const QUALITY_LABELS: { id: ExportQuality; label: string; desc: string }[] = [
  { id: 'max', label: 'Maksimal', desc: 'Mendekati asli (CRF 15 · render langsung)' },
  { id: 'high', label: 'Tinggi', desc: 'Tajam & efisien (CRF 18 · render langsung)' },
  { id: 'balanced', label: 'Seimbang', desc: 'Ukuran hemat (CRF 22 · render langsung)' },
];

const ENCODER_OPTIONS: { id: ExportEncoder; shortLabel: string; label: string }[] = [
  { id: 'auto', shortLabel: 'Otomatis', label: 'Otomatis (GPU terbaik / CPU)' },
  { id: 'nvenc', shortLabel: 'NVIDIA', label: 'NVIDIA NVENC' },
  { id: 'amf', shortLabel: 'AMD', label: 'AMD AMF / VAAPI' },
  { id: 'qsv', shortLabel: 'Intel', label: 'Intel Quick Sync / VAAPI' },
  { id: 'cpu', shortLabel: 'CPU', label: 'CPU (libx264 / VP9)' },
];

function getEncoderSummary(
  selected: ExportEncoder,
  format: ExportFormat,
  encoders: EncoderCapability[]
): { text: string; muted?: boolean } {
  const byId = new Map(encoders.map((e) => [e.id, e]));
  const availableGpus = encoders.filter((e) => e.id !== 'cpu' && e.available);

  if (selected === 'auto') {
    if (availableGpus.length > 0) {
      const names = availableGpus.map((g) => g.label).join(', ');
      return { text: `GPU terdeteksi: ${names}. Otomatis dipakai saat render.` };
    }
    return {
      text: 'GPU NVIDIA/AMD/Intel belum terdeteksi di server ini — render memakai CPU (libx264/VP9).',
      muted: true,
    };
  }

  if (selected === 'cpu') {
    return {
      text: format === 'webm' ? 'Menggunakan CPU (VP9) kualitas tinggi.' : 'Menggunakan CPU (libx264) kualitas tinggi.',
    };
  }

  const cap = byId.get(selected);
  if (!cap) {
    return { text: 'Mengecek ketersediaan encoder GPU...' };
  }
  if (cap.available) {
    return { text: `${cap.label} aktif dan siap digunakan untuk render cepat.` };
  }
  return {
    text: `${cap.reason || `${cap.label} belum tersedia`}. Render akan dialihkan otomatis ke CPU.`,
    muted: true,
  };
}

function formatFpsText(fps: ExportFps, sourceFps?: number | null): string {
  if (fps === 'source') {
    return sourceFps ? `Asli (${sourceFps} fps)` : 'Asli';
  }
  return `${fps} fps`;
}

export const ExportSettingsPanel: React.FC<ExportSettingsPanelProps> = ({
  settings,
  availableFormats,
  encoders = [],
  aspectRatio,
  sourceWidth,
  sourceHeight,
  sourceFps,
  compact = false,
  onChange,
}) => {
  const dims = getExportDimensions(aspectRatio, settings.resolution, sourceWidth, sourceHeight);
  const currentFormatMeta = FORMAT_LABELS.find((f) => f.id === settings.format) ?? FORMAT_LABELS[0];
  const currentQualityMeta =
    QUALITY_LABELS.find((q) => q.id === settings.quality) ?? QUALITY_LABELS[0];

  const allowedFormatOptions = FORMAT_LABELS.filter((f) => availableFormats.includes(f.id));
  const fpsText = formatFpsText(settings.fps, sourceFps);
  const encoderSummary = getEncoderSummary(settings.encoder, settings.format, encoders);
  const encoderById = new Map(encoders.map((e) => [e.id, e]));
  const selectedEncoderShort =
    ENCODER_OPTIONS.find((e) => e.id === settings.encoder)?.shortLabel ?? 'Otomatis';

  if (compact) {
    return (
      <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#0E1014] p-3">
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor="compact-format" className="block text-[11px] text-[#8E96A4]">
              Format
            </label>
            <select
              id="compact-format"
              value={settings.format}
              onChange={(e) => onChange({ ...settings, format: e.target.value as ExportFormat })}
              className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
            >
              {allowedFormatOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="compact-res" className="block text-[11px] text-[#8E96A4]">
              Resolusi
            </label>
            <select
              id="compact-res"
              value={settings.resolution}
              onChange={(e) =>
                onChange({ ...settings, resolution: e.target.value as ExportResolution })
              }
              className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
            >
              {RESOLUTION_LABELS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="compact-quality" className="block text-[11px] text-[#8E96A4]">
              Kualitas
            </label>
            <select
              id="compact-quality"
              value={settings.quality}
              onChange={(e) =>
                onChange({ ...settings, quality: e.target.value as ExportQuality })
              }
              className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
            >
              {QUALITY_LABELS.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="compact-fps" className="block text-[11px] text-[#8E96A4]">
              Frame rate
            </label>
            <select
              id="compact-fps"
              value={String(settings.fps)}
              onChange={(e) => {
                const v = e.target.value;
                onChange({
                  ...settings,
                  fps: v === 'source' ? 'source' : (Number(v) as ExportFps),
                });
              }}
              className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
            >
              <option value="source">{sourceFps ? `Asli (${sourceFps} fps)` : 'Ikuti Asli'}</option>
              <option value="30">30 fps</option>
              <option value="60">60 fps</option>
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="compact-color" className="block text-[11px] text-[#8E96A4]">
            Efek Warna / LUT (Color Grading)
          </label>
          <select
            id="compact-color"
            value={settings.colorPreset || 'none'}
            onChange={(e) => onChange({ ...settings, colorPreset: e.target.value as any })}
            className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
          >
            <option value="none">Normal (Tanpa Filter)</option>
            <option value="vibrant">Vibrant Gaming (Kontras &amp; Warna Cerah)</option>
            <option value="cinematic">Cinematic (Nuansa Film / Moody)</option>
            <option value="punchy">Punchy Highlights (Tajam &amp; Padat)</option>
            <option value="noir">Noir (Monokrom / Hitam Putih)</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="compact-encoder" className="block text-[11px] text-[#8E96A4]">
            Encoder Render (GPU / Hardware)
          </label>
          <select
            id="compact-encoder"
            value={settings.encoder}
            onChange={(e) => onChange({ ...settings, encoder: e.target.value as ExportEncoder })}
            className="w-full rounded-md border border-white/10 bg-[#15181F] px-2.5 py-1.5 text-xs font-medium text-[#F1F3F6] outline-none focus:border-orange-500/70"
          >
            {ENCODER_OPTIONS.map((opt) => {
              const cap = opt.id !== 'auto' ? encoderById.get(opt.id) : undefined;
              const statusSuffix =
                opt.id !== 'auto' && opt.id !== 'cpu' && cap
                  ? cap.available
                    ? ' (Tersedia)'
                    : ' (Tidak terdeteksi)'
                  : '';
              return (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                  {statusSuffix}
                </option>
              );
            })}
          </select>
          <p className={`text-[11px] leading-snug ${encoderSummary.muted ? 'text-amber-300/85' : 'text-[#7D8696]'}`}>
            {encoderSummary.text}
            {encoderSummary.muted && (
              <>
                {' '}
                <a
                  href="/api/download-setup-exe"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-orange-400 underline underline-offset-2 hover:text-orange-300"
                >
                  Unduh Installer (.exe)
                </a>
                {' · '}
                <a
                  href="/api/download-standalone"
                  download="AutoClip-Standalone-PC.zip"
                  className="font-medium text-[#B8C0CC] underline underline-offset-2 hover:text-white"
                >
                  Paket PC (.zip)
                </a>
              </>
            )}
          </p>
        </div>

        <p className="text-[11px] text-[#8E96A4] tabular-nums">
          Output: {dims.width}×{dims.height} <span aria-hidden="true">·</span> {fpsText}{' '}
          <span aria-hidden="true">·</span> {currentFormatMeta.label}{' '}
          <span aria-hidden="true">·</span> {selectedEncoderShort}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#15181F] p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#F1F3F6]">Pengaturan Format &amp; Kualitas</h2>
        <span className="font-mono text-xs text-[#9AA2B0] tabular-nums">
          {dims.width}×{dims.height} <span aria-hidden="true">·</span> {fpsText}{' '}
          <span aria-hidden="true">·</span> {currentFormatMeta.label}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#9AA2B0]">Format file</span>
          <div className="flex rounded-lg bg-[#0E1014] p-1">
            {allowedFormatOptions.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => onChange({ ...settings, format: f.id })}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  settings.format === f.id
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[#7D8696]">{currentFormatMeta.note}</p>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#9AA2B0]">Resolusi output</span>
          <div className="flex rounded-lg bg-[#0E1014] p-1">
            {RESOLUTION_LABELS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onChange({ ...settings, resolution: r.id })}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  settings.resolution === r.id
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[#7D8696] tabular-nums">
            Dimensi akhir {dims.width} × {dims.height} piksel
          </p>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#9AA2B0]">Kualitas video</span>
          <div className="flex rounded-lg bg-[#0E1014] p-1">
            {QUALITY_LABELS.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => onChange({ ...settings, quality: q.id })}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  settings.quality === q.id
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[#7D8696]">{currentQualityMeta.desc}</p>
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#9AA2B0]">Frame rate</span>
          <div className="flex rounded-lg bg-[#0E1014] p-1">
            {(['source', 30, 60] as ExportFps[]).map((fps) => (
              <button
                key={String(fps)}
                type="button"
                onClick={() => onChange({ ...settings, fps })}
                className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                  settings.fps === fps
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                {fps === 'source' ? 'Asli' : `${fps} fps`}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[#7D8696]">
            {settings.fps === 'source'
              ? sourceFps
                ? `Pertahankan frame rate asli (${sourceFps} fps) tanpa drop frame`
                : 'Ikuti frame rate asli file video sumber'
              : settings.fps === 60
              ? 'Diproses langsung di server pada 60 fps penuh'
              : 'Standar 30 fps untuk efisiensi ukuran file'}
          </p>
        </div>
      </div>

      <div className="mt-5 border-t border-white/[0.08] pt-4 space-y-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <span className="shrink-0 text-xs font-medium text-[#9AA2B0]">
            Efek Warna &amp; Filter Game (Color Grading / LUT)
          </span>
          <div className="flex flex-wrap gap-1 rounded-lg bg-[#0E1014] p-1">
            {[
              { id: 'none', label: 'Normal' },
              { id: 'vibrant', label: 'Vibrant Gaming' },
              { id: 'cinematic', label: 'Cinematic' },
              { id: 'punchy', label: 'Punchy' },
              { id: 'noir', label: 'Noir' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ ...settings, colorPreset: p.id as any })}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  (settings.colorPreset || 'none') === p.id
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 border-t border-white/[0.08] pt-4">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <span className="shrink-0 text-xs font-medium text-[#9AA2B0]">
            Encoder Render (GPU / Hardware)
          </span>
          <div className="flex flex-wrap gap-1 rounded-lg bg-[#0E1014] p-1">
            {ENCODER_OPTIONS.map((opt) => {
              const cap = opt.id !== 'auto' ? encoderById.get(opt.id) : undefined;
              const isUnavailableGpu = opt.id !== 'auto' && opt.id !== 'cpu' && cap && !cap.available;
              const isActive = settings.encoder === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, encoder: opt.id })}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-[#262B37] text-[#F1F3F6]'
                      : isUnavailableGpu
                      ? 'text-[#666E7C] hover:text-[#9AA2B0]'
                      : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                  }`}
                >
                  {opt.shortLabel}
                  {opt.id !== 'auto' && opt.id !== 'cpu' && cap?.available ? ' ✓' : ''}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <p className={encoderSummary.muted ? 'text-amber-300/85' : 'text-[#7D8696]'}>
            {encoderSummary.text}
            {encoderSummary.muted && (
              <>
                {' '}
                <a
                  href="/api/download-setup-exe"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-orange-400 underline underline-offset-2 hover:text-orange-300"
                >
                  Unduh Installer (.exe)
                </a>
                {' · '}
                <a
                  href="/api/download-standalone"
                  download="AutoClip-Standalone-PC.zip"
                  className="font-medium text-[#B8C0CC] underline underline-offset-2 hover:text-white"
                >
                  Paket PC (.zip)
                </a>
              </>
            )}
          </p>
          <span className="text-[#6F7887]">
            NVIDIA (NVENC) · AMD (AMF / VAAPI) · Intel (Quick Sync / VAAPI)
          </span>
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { Download, Copy, Check, FileText, Play } from 'lucide-react';
import type {
  AspectRatioPreset,
  ClipItem,
  EncoderCapability,
  ExportFormat,
  ExportJobState,
  ExportSettings,
  FramingMode,
  SubtitleStylePreset,
} from '../types';
import {
  buildSrtFromClip,
  downloadTextFile,
  formatBytes,
  formatTime,
  slugifyFileName,
} from '../utils/time';
import { ExportSettingsPanel } from './ExportSettingsPanel';

interface ExportQueueViewProps {
  clips: ClipItem[];
  videoUrl: string | null;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps?: number | null;
  aspectRatio: AspectRatioPreset;
  framingMode: FramingMode;
  subtitleStyle: SubtitleStylePreset;
  burnSubtitles: boolean;
  exportSettings: ExportSettings;
  availableFormats: ExportFormat[];
  encoders?: EncoderCapability[];
  exportJobs: Record<string, ExportJobState>;
  isBatchExporting: boolean;
  onChangeExportSettings: (next: ExportSettings) => void;
  onToggleSelect: (clipId: string) => void;
  onStartBatchExport: () => void;
  onCancelExport: () => void;
  onExportSingle: (clip: ClipItem) => void;
  onPreviewClip: (clipId: string) => void;
}

export const ExportQueueView: React.FC<ExportQueueViewProps> = ({
  clips,
  videoUrl,
  sourceWidth,
  sourceHeight,
  sourceFps,
  aspectRatio,
  framingMode,
  burnSubtitles,
  exportSettings,
  availableFormats,
  encoders = [],
  exportJobs,
  isBatchExporting,
  onChangeExportSettings,
  onToggleSelect,
  onStartBatchExport,
  onCancelExport,
  onExportSingle,
  onPreviewClip,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const selectedCount = clips.filter((c) => c.selected).length;

  const handleCopy = async (clip: ClipItem) => {
    const text = [clip.title, clip.suggestedCaption, clip.hashtags.join(' ')].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(clip.id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  if (clips.length === 0) {
    return (
      <main className="mx-auto max-w-[1100px] px-6 py-16 text-center">
        <h1 className="text-xl font-semibold text-[#F1F3F6]">Antrean ekspor masih kosong</h1>
        <p className="mt-2 text-sm text-[#8E96A4]">
          Unggah video dan jalankan analisis otomatis terlebih dahulu di tab Studio.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1160px] px-6 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div>
          <h1 className="text-2xl font-semibold text-[#F1F3F6]">Antrean Ekspor Klip</h1>
          <p className="mt-1 text-sm text-[#9AA2B0]">
            Format {aspectRatio} <span aria-hidden="true">·</span>{' '}
            {framingMode === 'blur-fit' ? 'Blur Fit' : 'Crop Fokus'}{' '}
            <span aria-hidden="true">·</span>{' '}
            {burnSubtitles ? 'Subtitle terbakar di video' : 'Tanpa subtitle di video'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs text-[#9AA2B0] tabular-nums">{selectedCount} klip dipilih</span>
          {isBatchExporting ? (
            <button
              type="button"
              onClick={onCancelExport}
              className="whitespace-nowrap rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-[#F1F3F6] hover:bg-white/[0.06]"
            >
              Hentikan Ekspor
            </button>
          ) : (
            <button
              type="button"
              disabled={!videoUrl || selectedCount === 0}
              onClick={onStartBatchExport}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-orange-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
            >
              <Download className="h-4 w-4" />
              Render Semua Dipilih
            </button>
          )}
        </div>
      </div>

      <div className="mt-6">
        <ExportSettingsPanel
          settings={exportSettings}
          availableFormats={availableFormats}
          encoders={encoders}
          aspectRatio={aspectRatio}
          sourceWidth={sourceWidth}
          sourceHeight={sourceHeight}
          sourceFps={sourceFps}
          onChange={onChangeExportSettings}
        />
      </div>

      {!videoUrl && (
        <div className="mt-6 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          File video asli belum terhubung pada sesi ini. Pilih ulang file video melalui tombol Video
          Baru untuk mulai merender.
        </div>
      )}

      <div className="mt-4 divide-y divide-white/[0.08]">
        {clips.map((clip, idx) => {
          const job = exportJobs[clip.id] ?? { status: 'idle', progress: 0 };
          const dur = Math.max(0, clip.endTime - clip.startTime);

          return (
            <div
              key={clip.id}
              className="flex flex-col gap-4 py-5 md:flex-row md:items-center md:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <input
                  type="checkbox"
                  checked={clip.selected}
                  onChange={() => onToggleSelect(clip.id)}
                  aria-label={`Pilih ${clip.title}`}
                  className="mt-1 h-4 w-4 accent-orange-500"
                />

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E96A4] tabular-nums">
                    <span>{String(idx + 1).padStart(2, '0')}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {formatTime(clip.startTime)} – {formatTime(clip.endTime)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{Math.round(dur)} dtk</span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#C4CBD6]">Skor {clip.viralScore}</span>
                  </div>
                  <h2 className="truncate text-base font-medium text-[#F1F3F6]">{clip.title}</h2>

                  {(job.status === 'uploading' ||
                    job.status === 'rendering' ||
                    job.status === 'converting') && (
                    <div className="max-w-md pt-2">
                      <div className="mb-1 flex justify-between text-xs text-[#9AA2B0]">
                        <span>
                          {job.statusText ||
                            (job.status === 'uploading'
                              ? 'Mengunggah video asli ke server...'
                              : job.status === 'converting'
                              ? `Mengonversi ke ${exportSettings.format.toUpperCase()}...`
                              : 'Merender langsung dari sumber asli...')}
                        </span>
                        <span className="font-mono tabular-nums">{job.progress}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          style={{ width: `${job.progress}%` }}
                          className="h-full bg-orange-500 transition-[width] duration-150"
                        />
                      </div>
                    </div>
                  )}

                  {job.status === 'done' && (
                    <div className="space-y-0.5">
                      <p className="text-xs text-emerald-300 tabular-nums">
                        Selesai · {(job.format || exportSettings.format).toUpperCase()}
                        {job.encoderUsed ? ` · ${job.encoderUsed}` : ''} ·{' '}
                        {formatBytes(job.sizeBytes)}
                      </p>
                      {job.fallbackNotice && (
                        <p className="text-[11px] text-amber-300/90">{job.fallbackNotice}</p>
                      )}
                    </div>
                  )}

                  {job.status === 'error' && job.error && (
                    <p className="text-xs text-red-300">{job.error}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pl-8 md:pl-0">
                <button
                  type="button"
                  onClick={() => onPreviewClip(clip.id)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 px-3 py-2 text-xs font-medium text-[#C4CBD6] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
                >
                  <Play className="h-3.5 w-3.5" />
                  Edit
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const srt = buildSrtFromClip(clip);
                    if (srt) downloadTextFile(srt, `${slugifyFileName(clip.title)}.srt`, 'application/x-subrip;charset=utf-8');
                  }}
                  disabled={clip.subtitles.length === 0}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 px-3 py-2 text-xs font-medium text-[#C4CBD6] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6] disabled:opacity-40"
                >
                  <FileText className="h-3.5 w-3.5" />
                  SRT
                </button>

                <button
                  type="button"
                  onClick={() => handleCopy(clip)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 px-3 py-2 text-xs font-medium text-[#C4CBD6] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
                >
                  {copiedId === clip.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Disalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Caption
                    </>
                  )}
                </button>

                {job.status === 'done' && job.downloadUrl ? (
                  <a
                    href={job.downloadUrl}
                    download={job.fileName || `klip.${job.format || exportSettings.format}`}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh (.{job.format || exportSettings.format})
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={
                      !videoUrl ||
                      isBatchExporting ||
                      job.status === 'uploading' ||
                      job.status === 'rendering' ||
                      job.status === 'converting'
                    }
                    onClick={() => onExportSingle(clip)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-orange-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Render
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
};

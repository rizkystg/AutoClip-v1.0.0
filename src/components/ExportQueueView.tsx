import React, { useMemo, useState } from 'react';
import { Download, Copy, Check, FileText, Play, FolderDown, FolderOpen } from 'lucide-react';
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
  buildExportFolderName,
  buildSrtFromClip,
  downloadTextFile,
  formatBytes,
  formatTime,
  sanitizeSafeFileName,
  slugifyFileName,
} from '../utils/time';
import { buildFolderZipBlob, type ZipBlobEntry } from '../utils/zipBuilder';
import { ExportSettingsPanel } from './ExportSettingsPanel';

interface ExportQueueViewProps {
  clips: ClipItem[];
  sourceFileName?: string;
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
  onToggleSelectAll?: (selectAll: boolean) => void;
  onStartBatchExport: () => void;
  onCancelExport: () => void;
  onExportSingle: (clip: ClipItem) => void;
  onPreviewClip: (clipId: string) => void;
}

export const ExportQueueView: React.FC<ExportQueueViewProps> = ({
  clips,
  sourceFileName = 'video',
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
  onToggleSelectAll,
  onStartBatchExport,
  onCancelExport,
  onExportSingle,
  onPreviewClip,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isBundling, setIsBundling] = useState(false);
  const [bundleStatus, setBundleStatus] = useState<string | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [savedFolderPath, setSavedFolderPath] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const selectedCount = clips.filter((c) => c.selected).length;
  const allSelected = clips.length > 0 && selectedCount === clips.length;

  const doneClips = useMemo(
    () =>
      clips
        .map((clip, idx) => ({ clip, idx, job: exportJobs[clip.id] }))
        .filter((item) => item.job?.status === 'done' && Boolean(item.job.downloadUrl)),
    [clips, exportJobs]
  );

  const folderName = useMemo(
    () => buildExportFolderName(sourceFileName),
    [sourceFileName]
  );

  const hasDesktopFolderBridge =
    typeof window !== 'undefined' &&
    Boolean(
      window.klipDesktop?.isDesktop &&
        window.klipDesktop.saveBatchStart &&
        window.klipDesktop.saveBatchFile &&
        window.klipDesktop.saveBatchFinish
    );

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

  const handleDownloadAll = async () => {
    if (doneClips.length === 0 || isBundling) return;
    setBundleError(null);
    setSavedNotice(null);
    setSavedFolderPath(null);
    setIsBundling(true);

    try {
      const targetFolder = buildExportFolderName(sourceFileName);
      const captionSections: string[] = [];
      const entries: { fileName: string; getData: () => Promise<Blob | Uint8Array> }[] = [];
      const usedNames = new Set<string>();

      const uniqueName = (desired: string) => {
        const clean = sanitizeSafeFileName(desired, 'klip');
        if (!usedNames.has(clean.toLowerCase())) {
          usedNames.add(clean.toLowerCase());
          return clean;
        }
        const dot = clean.lastIndexOf('.');
        const base = dot > 0 ? clean.slice(0, dot) : clean;
        const ext = dot > 0 ? clean.slice(dot) : '';
        let n = 2;
        while (usedNames.has(`${base}-${n}${ext}`.toLowerCase())) n++;
        const next = `${base}-${n}${ext}`;
        usedNames.add(next.toLowerCase());
        return next;
      };

      doneClips.forEach(({ clip, idx, job }) => {
        const prefix = String(idx + 1).padStart(2, '0');
        const ext = job!.format || exportSettings.format;
        const rawBase = job!.fileName || `${slugifyFileName(clip.title)}.${ext}`;
        const videoFileName = uniqueName(`${prefix}_${rawBase}`);
        const downloadUrl = job!.downloadUrl!;

        entries.push({
          fileName: videoFileName,
          getData: async () => {
            const resp = await fetch(downloadUrl);
            if (!resp.ok) throw new Error(`Gagal membaca file ${videoFileName}.`);
            return await resp.blob();
          },
        });

        const srt = buildSrtFromClip(clip);
        if (srt) {
          const srtFileName = uniqueName(`${prefix}_${slugifyFileName(clip.title)}.srt`);
          entries.push({
            fileName: srtFileName,
            getData: async () => new TextEncoder().encode(srt),
          });
        }

        captionSections.push(
          [
            `[${prefix}] ${clip.title}`,
            `File     : ${videoFileName}`,
            `Rentang  : ${formatTime(clip.startTime)} - ${formatTime(clip.endTime)} (${Math.round(Math.max(0, clip.endTime - clip.startTime))} dtk)`,
            clip.hook ? `Hook     : ${clip.hook}` : '',
            clip.suggestedCaption ? `Caption  : ${clip.suggestedCaption}` : '',
            clip.hashtags.length > 0 ? `Hashtag  : ${clip.hashtags.join(' ')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
      });

      if (captionSections.length > 0) {
        const txt = `AutoClip - ${sourceFileName}\nFolder: ${targetFolder}\n\n${captionSections.join('\n\n----------------------------------------\n\n')}\n`;
        entries.push({
          fileName: uniqueName('caption-dan-hashtag.txt'),
          getData: async () => new TextEncoder().encode(txt),
        });
      }

      // Desktop Electron path: write directly into Downloads/AutoClip/<YYYY-MM-DD_nama-video>/
      if (hasDesktopFolderBridge && window.klipDesktop) {
        const startRes = await window.klipDesktop.saveBatchStart!(targetFolder);
        if (!startRes.ok || !startRes.batchId) {
          throw new Error(startRes.error || 'Gagal membuat folder tujuan di komputer.');
        }

        for (let i = 0; i < entries.length; i++) {
          const item = entries[i];
          setBundleStatus(`Menyimpan ${i + 1}/${entries.length} (${item.fileName})...`);
          const data = await item.getData();
          const payload = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
          const writeRes = await window.klipDesktop.saveBatchFile!(
            startRes.batchId,
            item.fileName,
            payload
          );
          if (!writeRes.ok) {
            throw new Error(writeRes.error || `Gagal menyimpan ${item.fileName}.`);
          }
        }

        const finishRes = await window.klipDesktop.saveBatchFinish!(startRes.batchId, true);
        const finalPath = finishRes.folderPath || startRes.folderPath || targetFolder;
        setSavedFolderPath(finalPath);
        setSavedNotice(
          `${doneClips.length} klip beserta subtitle & caption disimpan ke folder "${targetFolder}".`
        );
        return;
      }

      // Browser path: pack into a single uncompressed STORE ZIP containing <YYYY-MM-DD_nama-video>/
      const zipEntries: ZipBlobEntry[] = [];
      for (let i = 0; i < entries.length; i++) {
        const item = entries[i];
        setBundleStatus(`Menyiapkan ${i + 1}/${entries.length} (${item.fileName})...`);
        zipEntries.push({
          name: item.fileName,
          data: await item.getData(),
        });
      }

      setBundleStatus('Membungkus ke dalam satu folder ZIP...');
      const zipBlob = await buildFolderZipBlob(targetFolder, zipEntries, (cur, tot) => {
        setBundleStatus(`Mengemas folder ${cur}/${tot}...`);
      });

      const zipUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = zipUrl;
      a.download = `${targetFolder}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(zipUrl), 1500);

      setSavedNotice(
        `${doneClips.length} klip beserta subtitle & caption diunduh dalam arsip "${targetFolder}.zip" (folder: ${targetFolder}).`
      );
    } catch (err) {
      setBundleError(
        err instanceof Error ? err.message : 'Gagal mengunduh semua klip sekaligus.'
      );
    } finally {
      setIsBundling(false);
      setBundleStatus(null);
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
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-[#F1F3F6]">Antrean Ekspor Klip</h1>
          <p className="text-sm text-[#9AA2B0]">
            Format {aspectRatio} <span aria-hidden="true">·</span>{' '}
            {framingMode === 'blur-fit' ? 'Blur Fit' : 'Crop Fokus'}{' '}
            <span aria-hidden="true">·</span>{' '}
            {burnSubtitles ? 'Subtitle terbakar di video' : 'Tanpa subtitle di video'}
          </p>
          <p className="text-xs text-[#8E96A4]">
            Folder unduhan:{' '}
            <span className="font-mono text-[#C4CBD6]">{folderName}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="mr-1 flex items-center gap-2 text-xs text-[#9AA2B0] tabular-nums">
            <span>{selectedCount} klip dipilih</span>
            {onToggleSelectAll && (
              <button
                type="button"
                onClick={() => onToggleSelectAll(!allSelected)}
                className="font-medium text-[#C4CBD6] underline decoration-white/20 underline-offset-4 hover:text-[#F1F3F6]"
              >
                {allSelected ? 'Batal pilih' : 'Pilih semua'}
              </button>
            )}
          </div>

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

          <button
            type="button"
            disabled={doneClips.length === 0 || isBundling}
            onClick={handleDownloadAll}
            title={
              doneClips.length === 0
                ? 'Render klip terlebih dahulu untuk mengunduh semua dalam satu folder'
                : `Unduh ${doneClips.length} klip ke folder ${folderName}`
            }
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
          >
            <FolderDown className="h-4 w-4" />
            {isBundling
              ? bundleStatus || 'Menyiapkan...'
              : doneClips.length > 0
              ? `Unduh Semua (${doneClips.length})`
              : 'Unduh Semua'}
          </button>
        </div>
      </div>

      {savedNotice && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          <span>{savedNotice}</span>
          {savedFolderPath && hasDesktopFolderBridge && window.klipDesktop?.openExportFolder && (
            <button
              type="button"
              onClick={() => window.klipDesktop?.openExportFolder?.(savedFolderPath)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/25"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Buka Folder
            </button>
          )}
        </div>
      )}

      {bundleError && (
        <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {bundleError}
        </div>
      )}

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

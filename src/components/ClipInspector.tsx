import React, { useState } from 'react';
import {
  Download,
  Copy,
  Check,
  Plus,
  Trash2,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AspectRatioPreset,
  ClipItem,
  ClipTone,
  EncoderCapability,
  ExportFormat,
  ExportJobState,
  ExportSettings,
  SubtitleSegment,
  SubtitleStylePreset,
} from '../types';
import {
  buildSrtFromClip,
  downloadTextFile,
  formatTimeWithTenths,
  parseTimeInput,
  slugifyFileName,
} from '../utils/time';
import { ExportSettingsPanel } from './ExportSettingsPanel';

interface ClipInspectorProps {
  clip: ClipItem | null;
  videoDuration: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps?: number | null;
  currentTime: number;
  aspectRatio: AspectRatioPreset;
  subtitleStyle: SubtitleStylePreset;
  burnSubtitles: boolean;
  exportSettings: ExportSettings;
  availableFormats: ExportFormat[];
  encoders?: EncoderCapability[];
  exportState: ExportJobState;
  isRefining: boolean;
  onUpdateClip: (clipId: string, updater: (prev: ClipItem) => ClipItem) => void;
  onChangeSubtitleStyle: (style: SubtitleStylePreset) => void;
  onToggleBurnSubtitles: () => void;
  onChangeExportSettings: (next: ExportSettings) => void;
  onSeek: (time: number) => void;
  onExportClip: (clip: ClipItem) => void;
  onCancelExport: () => void;
  onRefineClip: (clip: ClipItem, tone: ClipTone) => void;
}

type InspectorTab = 'detail' | 'subtitle';

export const ClipInspector: React.FC<ClipInspectorProps> = ({
  clip,
  videoDuration,
  sourceWidth,
  sourceHeight,
  sourceFps,
  currentTime,
  aspectRatio,
  subtitleStyle,
  burnSubtitles,
  exportSettings,
  availableFormats,
  encoders = [],
  exportState,
  isRefining,
  onUpdateClip,
  onChangeSubtitleStyle,
  onToggleBurnSubtitles,
  onChangeExportSettings,
  onSeek,
  onExportClip,
  onCancelExport,
  onRefineClip,
}) => {
  const [tab, setTab] = useState<InspectorTab>('detail');
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [selectedTone, setSelectedTone] = useState<ClipTone>('santai');
  const [showExportOptions, setShowExportOptions] = useState(false);

  if (!clip) {
    return (
      <aside className="flex h-full flex-col items-center justify-center border-l border-white/[0.08] bg-[#15181F] p-6 text-center">
        <p className="text-sm text-[#8E96A4]">Pilih salah satu klip untuk mengatur detail dan subtitle.</p>
      </aside>
    );
  }

  const clipLen = Math.max(0, clip.endTime - clip.startTime);

  const handleCopyCaption = async () => {
    const fullText = [clip.suggestedCaption, clip.hashtags.join(' ')].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(fullText);
      setCopiedCaption(true);
      setTimeout(() => setCopiedCaption(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadSrt = () => {
    const srt = buildSrtFromClip(clip);
    if (!srt) return;
    downloadTextFile(srt, `${slugifyFileName(clip.title)}.srt`, 'application/x-subrip;charset=utf-8');
  };

  const updateStart = (val: number) => {
    const clamped = Math.max(0, Math.min(val, clip.endTime - 1.5));
    onUpdateClip(clip.id, (prev) => ({ ...prev, startTime: Number(clamped.toFixed(1)) }));
    onSeek(clamped);
  };

  const updateEnd = (val: number) => {
    const clamped = Math.min(videoDuration, Math.max(val, clip.startTime + 1.5));
    onUpdateClip(clip.id, (prev) => ({ ...prev, endTime: Number(clamped.toFixed(1)) }));
    onSeek(clamped);
  };

  const handleAddSubtitle = () => {
    const lastEnd =
      clip.subtitles.length > 0
        ? clip.subtitles[clip.subtitles.length - 1].end
        : clip.startTime;
    const start = Math.max(clip.startTime, Math.min(lastEnd, clip.endTime - 0.8));
    const end = Math.min(clip.endTime, start + 2.5);
    const newSeg: SubtitleSegment = {
      id: `sub-new-${Date.now()}`,
      start: Number(start.toFixed(1)),
      end: Number(end.toFixed(1)),
      text: 'Teks subtitle baru',
    };
    onUpdateClip(clip.id, (prev) => ({
      ...prev,
      subtitles: [...prev.subtitles, newSeg].sort((a, b) => a.start - b.start),
    }));
  };

  const handleUpdateSubtitle = (subId: string, patch: Partial<SubtitleSegment>) => {
    onUpdateClip(clip.id, (prev) => ({
      ...prev,
      subtitles: prev.subtitles.map((s) => (s.id === subId ? { ...s, ...patch } : s)),
    }));
  };

  const handleDeleteSubtitle = (subId: string) => {
    onUpdateClip(clip.id, (prev) => ({
      ...prev,
      subtitles: prev.subtitles.filter((s) => s.id !== subId),
    }));
  };

  const styleOptions: { id: SubtitleStylePreset; label: string }[] = [
    { id: 'amber', label: 'Aksen Kuning' },
    { id: 'classic', label: 'Putih Tebal' },
    { id: 'card', label: 'Kartu Gelap' },
    { id: 'minimal', label: 'Minimalis' },
  ];

  const toneOptions: { id: ClipTone; label: string }[] = [
    { id: 'santai', label: 'Santai' },
    { id: 'edukatif', label: 'Edukatif' },
    { id: 'provokatif', label: 'Tajam' },
    { id: 'profesional', label: 'Formal' },
  ];

  return (
    <aside className="flex h-full flex-col border-l border-white/[0.08] bg-[#15181F]">
      {/* Tab switcher */}
      <div className="flex border-b border-white/[0.08] px-4 pt-2">
        <button
          type="button"
          onClick={() => setTab('detail')}
          className={`relative whitespace-nowrap px-3 py-2.5 text-xs font-medium transition-colors ${
            tab === 'detail'
              ? 'border-b-2 border-orange-500 text-[#F1F3F6]'
              : 'text-[#8E96A4] hover:text-[#F1F3F6]'
          }`}
        >
          Detail &amp; Potong
        </button>
        <button
          type="button"
          onClick={() => setTab('subtitle')}
          className={`relative whitespace-nowrap px-3 py-2.5 text-xs font-medium transition-colors ${
            tab === 'subtitle'
              ? 'border-b-2 border-orange-500 text-[#F1F3F6]'
              : 'text-[#8E96A4] hover:text-[#F1F3F6]'
          }`}
        >
          Subtitle ({clip.subtitles.length})
        </button>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'detail' ? (
          <div className="space-y-5">
            {/* Trim time controls */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#C4CBD6]">Durasi potongan</span>
                <span className="font-mono text-[#9AA2B0] tabular-nums">
                  {clipLen.toFixed(1)} dtk
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="trim-start" className="text-[11px] text-[#8E96A4]">
                      Mulai
                    </label>
                    <button
                      type="button"
                      onClick={() => updateStart(currentTime)}
                      className="text-[11px] font-medium text-orange-400 hover:text-orange-300"
                    >
                      Dari playhead
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateStart(clip.startTime - 1)}
                      className="rounded border border-white/10 px-2 py-1.5 text-xs text-[#C4CBD6] hover:bg-white/[0.06]"
                    >
                      -1
                    </button>
                    <input
                      id="trim-start"
                      type="text"
                      value={formatTimeWithTenths(clip.startTime)}
                      onChange={(e) => {
                        const parsed = parseTimeInput(e.target.value);
                        if (parsed !== null) updateStart(parsed);
                      }}
                      className="w-full rounded border border-white/10 bg-[#0E1014] px-2 py-1.5 text-center font-mono text-xs text-[#F1F3F6] tabular-nums outline-none focus:border-orange-500/70"
                    />
                    <button
                      type="button"
                      onClick={() => updateStart(clip.startTime + 1)}
                      className="rounded border border-white/10 px-2 py-1.5 text-xs text-[#C4CBD6] hover:bg-white/[0.06]"
                    >
                      +1
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="trim-end" className="text-[11px] text-[#8E96A4]">
                      Selesai
                    </label>
                    <button
                      type="button"
                      onClick={() => updateEnd(currentTime)}
                      className="text-[11px] font-medium text-orange-400 hover:text-orange-300"
                    >
                      Dari playhead
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateEnd(clip.endTime - 1)}
                      className="rounded border border-white/10 px-2 py-1.5 text-xs text-[#C4CBD6] hover:bg-white/[0.06]"
                    >
                      -1
                    </button>
                    <input
                      id="trim-end"
                      type="text"
                      value={formatTimeWithTenths(clip.endTime)}
                      onChange={(e) => {
                        const parsed = parseTimeInput(e.target.value);
                        if (parsed !== null) updateEnd(parsed);
                      }}
                      className="w-full rounded border border-white/10 bg-[#0E1014] px-2 py-1.5 text-center font-mono text-xs text-[#F1F3F6] tabular-nums outline-none focus:border-orange-500/70"
                    />
                    <button
                      type="button"
                      onClick={() => updateEnd(clip.endTime + 1)}
                      className="rounded border border-white/10 px-2 py-1.5 text-xs text-[#C4CBD6] hover:bg-white/[0.06]"
                    >
                      +1
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-white/[0.08] pt-4 space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="clip-title" className="block text-xs font-medium text-[#C4CBD6]">
                  Judul klip
                </label>
                <input
                  id="clip-title"
                  type="text"
                  value={clip.title}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (prev) => ({ ...prev, title: e.target.value }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#0E1014] px-3 py-2 text-sm text-[#F1F3F6] outline-none focus:border-orange-500/70"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="clip-hook" className="block text-xs font-medium text-[#C4CBD6]">
                  Hook 3 detik pertama
                </label>
                <textarea
                  id="clip-hook"
                  rows={2}
                  value={clip.hook}
                  onChange={(e) =>
                    onUpdateClip(clip.id, (prev) => ({ ...prev, hook: e.target.value }))
                  }
                  className="w-full resize-none rounded-lg border border-white/10 bg-[#0E1014] px-3 py-2 text-sm text-[#F1F3F6] outline-none focus:border-orange-500/70"
                />
              </div>

              {clip.reason && (
                <p className="text-xs leading-relaxed text-[#9AA2B0]">
                  Catatan pemilihan: {clip.reason}
                </p>
              )}
            </div>

            {/* Caption + hashtags */}
            <div className="border-t border-white/[0.08] pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="clip-caption" className="text-xs font-medium text-[#C4CBD6]">
                  Caption &amp; tagar
                </label>
                <button
                  type="button"
                  onClick={handleCopyCaption}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9AA2B0] transition-colors hover:text-[#F1F3F6]"
                >
                  {copiedCaption ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Salin
                    </>
                  )}
                </button>
              </div>
              <textarea
                id="clip-caption"
                rows={3}
                value={clip.suggestedCaption}
                onChange={(e) =>
                  onUpdateClip(clip.id, (prev) => ({ ...prev, suggestedCaption: e.target.value }))
                }
                className="w-full resize-y rounded-lg border border-white/10 bg-[#0E1014] px-3 py-2 text-xs leading-relaxed text-[#F1F3F6] outline-none focus:border-orange-500/70"
              />
              <input
                type="text"
                aria-label="Daftar tagar"
                value={clip.hashtags.join(' ')}
                onChange={(e) =>
                  onUpdateClip(clip.id, (prev) => ({
                    ...prev,
                    hashtags: e.target.value
                      .split(/\s+/)
                      .map((t) => t.trim())
                      .filter(Boolean)
                      .map((t) => (t.startsWith('#') ? t : `#${t}`)),
                  }))
                }
                placeholder="#podcast #tips #shorts"
                className="w-full rounded-lg border border-white/10 bg-[#0E1014] px-3 py-2 text-xs text-[#C4CBD6] outline-none focus:border-orange-500/70"
              />

              {/* Rewrite tone via Gemini */}
              <div className="space-y-2 pt-1">
                <span className="block text-[11px] text-[#8E96A4]">Tulis ulang gaya bahasa</span>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Pilih gaya bahasa"
                    value={selectedTone}
                    onChange={(e) => setSelectedTone(e.target.value as ClipTone)}
                    className="flex-1 rounded-md border border-white/10 bg-[#0E1014] px-2.5 py-2 text-xs text-[#F1F3F6] outline-none focus:border-orange-500/70"
                  >
                    {toneOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isRefining}
                    onClick={() => onRefineClip(clip, selectedTone)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-white/15 px-3 py-2 text-xs font-medium text-[#F1F3F6] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isRefining ? 'animate-spin' : ''}`} />
                    {isRefining ? 'Menulis...' : 'Perbarui'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Burn toggle + style selector */}
            <div className="flex items-center justify-between">
              <label htmlFor="burn-subs" className="text-xs font-medium text-[#C4CBD6]">
                Tampilkan subtitle di video
              </label>
              <button
                id="burn-subs"
                type="button"
                role="switch"
                aria-checked={burnSubtitles}
                onClick={onToggleBurnSubtitles}
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  burnSubtitles ? 'bg-orange-500' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    burnSubtitles ? 'left-[18px]' : 'left-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {styleOptions.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onChangeSubtitleStyle(st.id)}
                  className={`rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                    subtitleStyle === st.id
                      ? 'border-orange-500 bg-orange-500/10 text-[#F1F3F6]'
                      : 'border-white/10 bg-[#0E1014] text-[#8E96A4] hover:text-[#F1F3F6]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-white/[0.08] pt-3">
              <span className="text-xs font-medium text-[#C4CBD6]">Daftar baris subtitle</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  disabled={clip.subtitles.length === 0}
                  className="text-xs text-[#9AA2B0] hover:text-[#F1F3F6] disabled:opacity-40"
                >
                  Unduh SRT
                </button>
                <button
                  type="button"
                  onClick={handleAddSubtitle}
                  className="inline-flex items-center gap-1 text-xs font-medium text-orange-400 hover:text-orange-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah
                </button>
              </div>
            </div>

            {clip.subtitles.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#8E96A4]">
                Belum ada subtitle pada klip ini. Klik Tambah untuk membuat baris manual.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {clip.subtitles.map((sub) => {
                  const isActive = currentTime >= sub.start && currentTime <= sub.end;
                  return (
                    <div
                      key={sub.id}
                      className={`py-2.5 transition-colors ${isActive ? 'bg-orange-500/[0.06] -mx-2 px-2 rounded-md' : ''}`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSeek(sub.start)}
                          className="font-mono text-[11px] text-[#9AA2B0] tabular-nums hover:text-orange-400"
                        >
                          {formatTimeWithTenths(sub.start)} – {formatTimeWithTenths(sub.end)}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubtitle(sub.id)}
                          aria-label="Hapus subtitle"
                          className="text-[#6B7382] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={sub.text}
                        onChange={(e) => handleUpdateSubtitle(sub.id, { text: e.target.value })}
                        className="w-full rounded border border-white/10 bg-[#0E1014] px-2.5 py-1.5 text-xs text-[#F1F3F6] outline-none focus:border-orange-500/70"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer export CTA */}
      <div className="border-t border-white/[0.08] bg-[#12151B] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowExportOptions((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C4CBD6] transition-colors hover:text-[#F1F3F6]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#9AA2B0]" />
            Format &amp; Kualitas
          </button>
          <span className="font-mono text-[11px] text-[#8E96A4] tabular-nums">
            {exportSettings.format.toUpperCase()} ·{' '}
            {exportSettings.resolution === 'source' ? 'Asli' : exportSettings.resolution} ·{' '}
            {exportSettings.fps === 'source'
              ? sourceFps
                ? `${sourceFps}fps`
                : 'Asli'
              : `${exportSettings.fps}fps`}
          </span>
        </div>

        {showExportOptions && (
          <ExportSettingsPanel
            compact
            settings={exportSettings}
            availableFormats={availableFormats}
            encoders={encoders}
            aspectRatio={aspectRatio}
            sourceWidth={sourceWidth}
            sourceHeight={sourceHeight}
            sourceFps={sourceFps}
            onChange={onChangeExportSettings}
          />
        )}

        {(exportState.status === 'uploading' ||
          exportState.status === 'rendering' ||
          exportState.status === 'converting') && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#C4CBD6]">
              <span>
                {exportState.statusText ||
                  (exportState.status === 'uploading'
                    ? 'Mengunggah video asli...'
                    : exportState.status === 'converting'
                    ? `Mengonversi ke ${exportSettings.format.toUpperCase()}...`
                    : 'Merender klip kualitas asli...')}
              </span>
              <span className="font-mono tabular-nums">{exportState.progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                style={{ width: `${exportState.progress}%` }}
                className="h-full bg-orange-500 transition-[width] duration-150"
              />
            </div>
          </div>
        )}

        {exportState.status === 'error' && exportState.error && (
          <p className="text-xs text-red-300">{exportState.error}</p>
        )}

        {exportState.status === 'done' && exportState.downloadUrl && (
          <div className="space-y-1.5">
            {exportState.encoderUsed && (
              <p className="text-[11px] text-[#9AA2B0]">
                Dirender dengan {exportState.encoderUsed}
              </p>
            )}
            {exportState.fallbackNotice && (
              <p className="text-[11px] text-amber-300/90">{exportState.fallbackNotice}</p>
            )}
            <a
              href={exportState.downloadUrl}
              download={exportState.fileName || `klip.${exportState.format || exportSettings.format}`}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/20"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh Video (.{exportState.format || exportSettings.format})
            </a>
          </div>
        )}

        {exportState.status === 'uploading' ||
        exportState.status === 'rendering' ||
        exportState.status === 'converting' ? (
          <button
            type="button"
            onClick={onCancelExport}
            className="w-full rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-[#F1F3F6] transition-colors hover:bg-white/[0.06]"
          >
            Batalkan Ekspor
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onExportClip(clip)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-600"
          >
            <Download className="h-4 w-4" />
            Ekspor Klip (.{exportSettings.format.toUpperCase()})
          </button>
        )}
      </div>
    </aside>
  );
};

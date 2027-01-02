import React, { useRef, useState } from 'react';
import { Upload, Film, FileText, Trash2 } from 'lucide-react';
import type {
  AnalysisOptions,
  ContentPreset,
  DurationTarget,
  OutputLanguage,
  SavedProjectMeta,
} from '../types';
import { formatTime } from '../utils/time';

interface UploadStageProps {
  options: AnalysisOptions;
  onChangeOptions: (next: AnalysisOptions) => void;
  onStartVideo: (file: File, transcript: string) => void;
  savedProjects: SavedProjectMeta[];
  onOpenSavedMeta: (meta: SavedProjectMeta) => void;
  onDeleteSavedMeta: (id: string) => void;
  isProcessing: boolean;
  processingStage: string;
  errorMessage: string | null;
}

const STUDIO_HERO_IMAGE = '/src/assets/images/studio_podcast_preview_1798800843916.jpg';

export const UploadStage: React.FC<UploadStageProps> = ({
  options,
  onChangeOptions,
  onStartVideo,
  savedProjects,
  onOpenSavedMeta,
  onDeleteSavedMeta,
  isProcessing,
  processingStage,
  errorMessage,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [transcript, setTranscript] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      return;
    }
    setSelectedFile(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFilePick(file);
  };

  const handleSubmit = () => {
    if (!selectedFile || isProcessing) return;
    onStartVideo(selectedFile, transcript);
  };

  const presetChoices: { value: ContentPreset; label: string }[] = [
    { value: 'gaming', label: 'Streaming Game' },
    { value: 'general', label: 'Umum / Podcast' },
  ];

  const durationChoices: { value: DurationTarget; label: string }[] = [
    { value: 'fast', label: 'Cepat' },
    { value: 'dynamic', label: 'Variasi' },
    { value: '15-30', label: '15–30d' },
    { value: '30-60', label: '30–60d' },
    { value: '60-90', label: '60–90d' },
  ];

  const langChoices: { value: OutputLanguage; label: string }[] = [
    { value: 'id', label: 'Indonesia' },
    { value: 'source', label: 'Asli Video' },
    { value: 'en', label: 'Inggris' },
  ];

  return (
    <main className="mx-auto w-full max-w-[1320px] px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
        {/* Left column: headline + real upload controls */}
        <section className="flex flex-col justify-between gap-8 lg:col-span-7">
          <div className="space-y-4">
            <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-[#F1F3F6] sm:text-4xl lg:text-[42px] lg:leading-[1.12] [text-wrap:balance]">
              Ubah video panjang menjadi klip pendek siap tayang
            </h1>
            <p className="max-w-xl text-[15px] leading-relaxed text-[#9AA2B0]">
              Unggah rekaman gameplay, livestream, podcast, atau wawancara. AutoClip memindai
              lonjakan audio dan layar game untuk memotong hingga 30 klip variatif sesuai arahan
              Anda, lengkap dengan subtitle sinkron dan render GPU lokal.
            </p>
          </div>

          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => !isProcessing && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isProcessing) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition-colors ${
              dragActive
                ? 'border-orange-500 bg-orange-500/10'
                : selectedFile
                ? 'border-orange-500/50 bg-[#15181F]'
                : 'border-white/15 bg-[#15181F] hover:border-white/30 hover:bg-[#191D26]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0])}
            />

            {selectedFile ? (
              <div className="flex flex-col items-center gap-2">
                <Film className="h-7 w-7 text-orange-400" strokeWidth={1.75} />
                <p className="text-base font-medium text-[#F1F3F6]">{selectedFile.name}</p>
                <p className="text-xs text-[#8E96A4] tabular-nums">
                  {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                  <span aria-hidden="true"> · </span>
                  Klik untuk ganti file
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5">
                <Upload className="h-7 w-7 text-[#9AA2B0] transition-colors group-hover:text-orange-400" strokeWidth={1.75} />
                <p className="text-base font-medium text-[#F1F3F6]">
                  Tarik file video ke sini atau klik untuk memilih
                </p>
                <p className="text-xs text-[#8E96A4]">
                  Mendukung MP4, WebM, MOV
                  <span aria-hidden="true"> · </span>
                  Diproses lokal, audio dikirim untuk analisis momen
                </p>
              </div>
            )}
          </div>

          {/* Analysis configuration */}
          <div className="space-y-5 border-t border-white/[0.08] pt-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="space-y-2 sm:col-span-5">
                <label className="block text-xs font-medium text-[#9AA2B0]">
                  Mode deteksi cut
                </label>
                <div className="flex rounded-lg bg-[#15181F] p-1">
                  {presetChoices.map((choice) => (
                    <button
                      key={choice.value}
                      type="button"
                      onClick={() =>
                        onChangeOptions({ ...options, contentPreset: choice.value })
                      }
                      className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                        options.contentPreset === choice.value
                          ? 'bg-[#262B37] text-[#F1F3F6]'
                          : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                      }`}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 sm:col-span-7">
                <label className="block text-xs font-medium text-[#9AA2B0]">
                  Target durasi klip
                </label>
                <div className="flex rounded-lg bg-[#15181F] p-1">
                  {durationChoices.map((choice) => (
                    <button
                      key={choice.value}
                      type="button"
                      onClick={() =>
                        onChangeOptions({ ...options, durationTarget: choice.value })
                      }
                      className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-1.5 text-[11px] font-medium transition-colors sm:text-xs ${
                        options.durationTarget === choice.value
                          ? 'bg-[#262B37] text-[#F1F3F6]'
                          : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                      }`}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
              <div className="space-y-2 sm:col-span-6">
                <label className="block text-xs font-medium text-[#9AA2B0]">
                  Jumlah klip (maks 30)
                </label>
                <div className="flex rounded-lg bg-[#15181F] p-1">
                  {[10, 15, 20, 30].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => onChangeOptions({ ...options, maxClips: count })}
                      className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                        options.maxClips === count
                          ? 'bg-[#262B37] text-[#F1F3F6]'
                          : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 sm:col-span-6">
                <label className="block text-xs font-medium text-[#9AA2B0]">
                  Bahasa subtitle
                </label>
                <div className="flex rounded-lg bg-[#15181F] p-1">
                  {langChoices.map((choice) => (
                    <button
                      key={choice.value}
                      type="button"
                      onClick={() => onChangeOptions({ ...options, language: choice.value })}
                      className={`flex-1 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                        options.language === choice.value
                          ? 'bg-[#262B37] text-[#F1F3F6]'
                          : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                      }`}
                    >
                      {choice.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-4">
                <label htmlFor="focus-prompt" className="text-xs font-medium text-[#9AA2B0]">
                  Arahan momen (diikuti ketat AI)
                </label>
                <button
                  type="button"
                  onClick={() => setShowTranscript((v) => !v)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#9AA2B0] transition-colors hover:text-[#F1F3F6]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {showTranscript ? 'Sembunyikan transkrip' : 'Transkrip manual'}
                </button>
              </div>
              <input
                id="focus-prompt"
                type="text"
                value={options.focusPrompt}
                onChange={(e) => onChangeOptions({ ...options, focusPrompt: e.target.value })}
                placeholder="Contoh: Clutch 1v3, kill beruntun, fail lucu, boss fight, reaksi kaget"
                className="w-full rounded-lg border border-white/10 bg-[#15181F] px-3.5 py-2 text-sm text-[#F1F3F6] placeholder-[#6B7382] outline-none transition-colors focus:border-orange-500/70"
              />
            </div>

            {showTranscript && (
              <div className="space-y-2">
                <label htmlFor="manual-transcript" className="block text-xs font-medium text-[#9AA2B0]">
                  Transkrip / SRT (opsional, membantu akurasi untuk video sangat panjang)
                </label>
                <textarea
                  id="manual-transcript"
                  rows={4}
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Tempel teks transkrip atau isi file SRT di sini..."
                  className="w-full resize-y rounded-lg border border-white/10 bg-[#15181F] px-3.5 py-2.5 text-sm text-[#F1F3F6] placeholder-[#6B7382] outline-none transition-colors focus:border-orange-500/70"
                />
              </div>
            )}

            {errorMessage && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                {errorMessage}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="text-xs text-[#8E96A4]">
                Langkah: 01. Unggah <span aria-hidden="true">·</span> 02. Deteksi otomatis{' '}
                <span aria-hidden="true">·</span> 03. Potong &amp; unduh
              </div>
              <button
                type="button"
                disabled={!selectedFile || isProcessing}
                onClick={handleSubmit}
                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
              >
                {isProcessing ? processingStage || 'Menganalisis video...' : 'Buat Klip Otomatis'}
              </button>
            </div>
          </div>
        </section>

        {/* Right column: editorial broadcast showcase image */}
        <aside className="flex flex-col gap-5 lg:col-span-5">
          <div className="relative flex-1 overflow-hidden rounded-xl border border-white/[0.08] bg-[#15181F] min-h-[280px]">
            {!imgFailed ? (
              <img
                src={STUDIO_HERO_IMAGE}
                alt="Studio rekaman podcast dan produksi video dengan kamera serta mikrofon broadcast"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1C2029] to-[#0E1014] p-8 text-center">
                <Film className="mb-3 h-10 w-10 text-orange-400" strokeWidth={1.5} />
                <p className="text-sm font-medium text-[#F1F3F6]">AutoClip Studio</p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-6">
              <p className="text-sm font-medium text-white">
                Cocok untuk gameplay, livestream, podcast, dan siaran ulang
              </p>
              <p className="mt-1 text-xs text-white/75">
                Hingga 30 klip variatif <span aria-hidden="true">·</span> Pindai lonjakan audio &amp;
                layar <span aria-hidden="true">·</span> Ekspor MP4, MOV, MKV, WebM &amp; SRT
              </p>
            </div>
          </div>

          {savedProjects.length > 0 && (
            <div className="border-t border-white/[0.08] pt-4">
              <h2 className="mb-3 text-xs font-medium text-[#9AA2B0]">
                Riwayat proyek tersimpan
              </h2>
              <div className="divide-y divide-white/[0.06]">
                {savedProjects.slice(0, 3).map((meta) => (
                  <div
                    key={meta.id}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenSavedMeta(meta)}
                      className="min-w-0 flex-1 text-left transition-colors hover:text-orange-400"
                    >
                      <p className="truncate text-sm font-medium text-[#F1F3F6]">
                        {meta.fileName}
                      </p>
                      <p className="text-xs text-[#8E96A4] tabular-nums">
                        {meta.clips.length} klip <span aria-hidden="true">·</span>{' '}
                        {formatTime(meta.duration)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSavedMeta(meta.id)}
                      aria-label={`Hapus ${meta.fileName}`}
                      className="shrink-0 rounded-md p-2 text-[#8E96A4] transition-colors hover:bg-white/[0.06] hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </main>
  );
};

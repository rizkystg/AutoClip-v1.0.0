import React, { useRef, useState } from 'react';
import { Upload, Film, FileText, Trash2, Link2, Check, Copy, Search, X, AlertTriangle } from 'lucide-react';
import type {
  AnalysisOptions,
  ContentPreset,
  DurationTarget,
  OutputLanguage,
  SavedProjectMeta,
  StreamMediaInfo,
  StreamPlatform,
  UrlImportCapability,
  UrlImportParams,
  UrlImportQuality,
} from '../types';
import { formatTime } from '../utils/time';
import { fetchStreamUrlInfo } from '../utils/videoRenderer';

interface UploadStageProps {
  options: AnalysisOptions;
  onChangeOptions: (next: AnalysisOptions) => void;
  onStartVideo: (file: File, transcript: string) => void;
  onStartFromUrl: (params: UrlImportParams, transcript: string) => void;
  onCancelUrlImport?: () => void;
  urlImportCapability: UrlImportCapability | null;
  urlDownloadProgress?: {
    percent: number;
    stage: string;
    speed?: string;
    eta?: string;
  } | null;
  savedProjects: SavedProjectMeta[];
  onOpenSavedMeta: (meta: SavedProjectMeta) => void;
  onDeleteSavedMeta: (id: string) => void;
  isProcessing: boolean;
  processingStage: string;
  errorMessage: string | null;
}

const STUDIO_HERO_IMAGE = '/src/assets/images/studio_podcast_preview_1798800843916.jpg';

const PLATFORM_LABELS: Record<StreamPlatform, string> = {
  youtube: 'YouTube',
  twitch: 'Twitch',
  tiktok: 'TikTok',
  kick: 'Kick',
};

const PLATFORM_ACCENTS: Record<StreamPlatform, string> = {
  youtube: 'text-red-300',
  twitch: 'text-purple-300',
  tiktok: 'text-cyan-300',
  kick: 'text-emerald-300',
};

function detectPlatformClient(raw: string): StreamPlatform | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    const match = (domain: string) => host === domain || host.endsWith(`.${domain}`);
    if (match('youtube.com') || match('youtu.be')) return 'youtube';
    if (match('twitch.tv')) return 'twitch';
    if (match('tiktok.com')) return 'tiktok';
    if (match('kick.com')) return 'kick';
    return null;
  } catch {
    return null;
  }
}

function parseOptionalTime(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : 'invalid';
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) {
    return 'invalid';
  }
  const nums = parts.map(Number);
  if (parts.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

export const UploadStage: React.FC<UploadStageProps> = ({
  options,
  onChangeOptions,
  onStartVideo,
  onStartFromUrl,
  onCancelUrlImport,
  urlImportCapability,
  urlDownloadProgress,
  savedProjects,
  onOpenSavedMeta,
  onDeleteSavedMeta,
  isProcessing,
  processingStage,
  errorMessage,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceMode, setSourceMode] = useState<'file' | 'url'>('file');
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [streamUrl, setStreamUrl] = useState('');
  const [urlQuality, setUrlQuality] = useState<UrlImportQuality>('720p');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [showRange, setShowRange] = useState(false);
  const [urlInfo, setUrlInfo] = useState<StreamMediaInfo | null>(null);
  const [urlInfoLoading, setUrlInfoLoading] = useState(false);
  const [localUrlError, setLocalUrlError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const detectedPlatform = detectPlatformClient(streamUrl);
  const ytDlpMissing = urlImportCapability !== null && !urlImportCapability.ytDlpAvailable;

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|mkv|m4v)$/i.test(file.name)) {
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

  const handleCheckUrlInfo = async () => {
    const trimmed = streamUrl.trim();
    if (!trimmed) {
      setLocalUrlError('Tempel tautan live/VOD YouTube, Twitch, TikTok, atau Kick terlebih dahulu.');
      return;
    }
    if (!detectPlatformClient(trimmed)) {
      setLocalUrlError('Platform belum didukung. Gunakan tautan dari YouTube, Twitch, TikTok, atau Kick.');
      return;
    }
    setLocalUrlError(null);
    setUrlInfoLoading(true);
    try {
      const info = await fetchStreamUrlInfo(trimmed);
      setUrlInfo(info);
      if (info.duration > 3600) {
        setShowRange(true);
      }
    } catch (err) {
      setUrlInfo(null);
      setLocalUrlError(
        err instanceof Error ? err.message : 'Gagal membaca info video dari tautan.'
      );
    } finally {
      setUrlInfoLoading(false);
    }
  };

  const handleCopyInstallCmd = () => {
    navigator.clipboard?.writeText('winget install yt-dlp.yt-dlp').catch(() => {});
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 2000);
  };

  const handleSubmit = () => {
    if (isProcessing) return;

    if (sourceMode === 'file') {
      if (!selectedFile) return;
      onStartVideo(selectedFile, transcript);
      return;
    }

    const trimmed = streamUrl.trim();
    if (!trimmed) {
      setLocalUrlError('Tempel tautan live/VOD YouTube, Twitch, TikTok, atau Kick terlebih dahulu.');
      return;
    }
    if (!detectPlatformClient(trimmed)) {
      setLocalUrlError('Platform belum didukung. Gunakan tautan dari YouTube, Twitch, TikTok, atau Kick.');
      return;
    }

    const parsedStart = showRange ? parseOptionalTime(rangeStart) : null;
    const parsedEnd = showRange ? parseOptionalTime(rangeEnd) : null;
    if (parsedStart === 'invalid' || parsedEnd === 'invalid') {
      setLocalUrlError('Format rentang waktu tidak valid. Gunakan MM:SS atau HH:MM:SS (contoh: 12:30 atau 01:15:00).');
      return;
    }
    if (parsedStart !== null && parsedEnd !== null && parsedEnd <= parsedStart) {
      setLocalUrlError('Waktu selesai harus lebih besar dari waktu mulai.');
      return;
    }

    setLocalUrlError(null);
    onStartFromUrl(
      {
        url: trimmed,
        quality: urlQuality,
        startTime: parsedStart,
        endTime: parsedEnd,
        title: urlInfo?.title,
      },
      transcript
    );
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

  const urlQualityChoices: { value: UrlImportQuality; label: string }[] = [
    { value: 'source', label: 'Asli' },
    { value: '1080p', label: '1080p' },
    { value: '720p', label: '720p' },
    { value: '480p', label: '480p' },
  ];

  const combinedError = localUrlError || errorMessage;
  const canSubmit =
    sourceMode === 'file' ? Boolean(selectedFile) : Boolean(streamUrl.trim() && detectedPlatform);

  return (
    <main className="mx-auto w-full max-w-[1320px] px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
        {/* Left column: headline + real upload / live URL controls */}
        <section className="flex flex-col justify-between gap-7 lg:col-span-7">
          <div className="space-y-4">
            <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-[#F1F3F6] sm:text-4xl lg:text-[42px] lg:leading-[1.12] [text-wrap:balance]">
              Ubah video panjang menjadi klip pendek siap tayang
            </h1>
            <p className="max-w-xl text-[15px] leading-relaxed text-[#9AA2B0]">
              Unggah rekaman atau tempel tautan replay live dari YouTube, Twitch, TikTok, dan Kick.
              AutoClip memindai lonjakan audio dan layar game untuk memotong hingga 30 klip variatif
              lengkap dengan subtitle sinkron dan render GPU lokal.
            </p>
          </div>

          {/* Source mode switcher */}
          <div className="space-y-3">
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#15181F] p-1">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => {
                  setSourceMode('file');
                  setLocalUrlError(null);
                }}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  sourceMode === 'file'
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Unggah File Video
              </button>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => {
                  setSourceMode('url');
                  setLocalUrlError(null);
                }}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  sourceMode === 'url'
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                Tautan Live / VOD
              </button>
            </div>

            {sourceMode === 'file' ? (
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
                className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors ${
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
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mkv,video/*"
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
                    <Upload
                      className="h-7 w-7 text-[#9AA2B0] transition-colors group-hover:text-orange-400"
                      strokeWidth={1.75}
                    />
                    <p className="text-base font-medium text-[#F1F3F6]">
                      Tarik file video ke sini atau klik untuk memilih
                    </p>
                    <p className="text-xs text-[#8E96A4]">
                      Mendukung MP4, WebM, MOV, MKV (termasuk hasil unduhan live)
                      <span aria-hidden="true"> · </span>
                      Diproses lokal
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-white/15 bg-[#15181F] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="stream-url-input" className="text-xs font-medium text-[#C4CBD6]">
                    Tempel tautan rekaman live / VOD / clip
                  </label>
                  <span className="text-[11px] text-[#8E96A4]">
                    YouTube <span aria-hidden="true">·</span> Twitch{' '}
                    <span aria-hidden="true">·</span> TikTok{' '}
                    <span aria-hidden="true">·</span> Kick
                  </span>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      id="stream-url-input"
                      type="url"
                      disabled={isProcessing}
                      value={streamUrl}
                      onChange={(e) => {
                        setStreamUrl(e.target.value);
                        setUrlInfo(null);
                        setLocalUrlError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isProcessing) {
                          e.preventDefault();
                          handleCheckUrlInfo();
                        }
                      }}
                      placeholder="https://www.twitch.tv/videos/... atau tautan YouTube / TikTok / Kick"
                      className="w-full rounded-lg border border-white/10 bg-[#0E1014] px-3.5 py-2.5 pr-20 text-sm text-[#F1F3F6] placeholder-[#6B7382] outline-none transition-colors focus:border-orange-500/70 disabled:opacity-60"
                    />
                    {detectedPlatform && (
                      <span
                        className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold ${PLATFORM_ACCENTS[detectedPlatform]}`}
                      >
                        {PLATFORM_LABELS[detectedPlatform]}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isProcessing || urlInfoLoading || !streamUrl.trim()}
                    onClick={handleCheckUrlInfo}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-[#1D212B] px-4 py-2.5 text-xs font-medium text-[#F1F3F6] transition-colors hover:bg-[#262B37] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {urlInfoLoading ? 'Mengecek...' : 'Cek Info'}
                  </button>
                </div>

                {ytDlpMissing && (
                  <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-1">
                      <p className="font-medium text-amber-200">
                        Server ini belum memiliki <code className="font-mono">yt-dlp</code>
                      </p>
                      <p className="text-[11px] text-amber-100/80">
                        Untuk mengambil tautan langsung di AutoClip Desktop / PC lokal, pasang{' '}
                        <code className="font-mono">yt-dlp</code> dengan{' '}
                        <code className="font-mono">winget install yt-dlp.yt-dlp</code>. Di mode
                        browser ini, Anda tetap bisa memakai tab <strong>Unggah File Video</strong>.
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyInstallCmd}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 hover:bg-amber-500/20"
                      >
                        {copiedCmd ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedCmd ? 'Disalin' : 'Salin perintah'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSourceMode('file')}
                        className="whitespace-nowrap rounded-md bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400"
                      >
                        Unggah File
                      </button>
                    </div>
                  </div>
                )}

                {urlInfo && (
                  <div className="flex gap-3 rounded-lg border border-white/[0.08] bg-[#0E1014] p-3">
                    {urlInfo.thumbnail && (
                      <img
                        src={urlInfo.thumbnail}
                        alt={urlInfo.title}
                        referrerPolicy="no-referrer"
                        className="h-16 w-28 shrink-0 rounded-md object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className={`font-semibold ${PLATFORM_ACCENTS[urlInfo.platform]}`}>
                          {PLATFORM_LABELS[urlInfo.platform]}
                        </span>
                        <span className="truncate text-[#8E96A4]">{urlInfo.uploader}</span>
                        {urlInfo.duration > 0 && (
                          <span className="shrink-0 tabular-nums text-[#8E96A4]">
                            <span aria-hidden="true">· </span>
                            {formatTime(urlInfo.duration)}
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-xs font-medium leading-snug text-[#F1F3F6]">
                        {urlInfo.title}
                      </p>
                      {urlInfo.isLive && (
                        <p className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          Siaran masih berlangsung — isi rentang waktu agar unduhan tidak terus berjalan.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-3 sm:grid-cols-12 sm:items-end">
                  <div className="space-y-1.5 sm:col-span-7">
                    <label className="block text-[11px] font-medium text-[#9AA2B0]">
                      Kualitas unduhan
                    </label>
                    <div className="flex rounded-lg bg-[#0E1014] p-1">
                      {urlQualityChoices.map((choice) => (
                        <button
                          key={choice.value}
                          type="button"
                          disabled={isProcessing}
                          onClick={() => setUrlQuality(choice.value)}
                          className={`flex-1 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                            urlQuality === choice.value
                              ? 'bg-[#262B37] text-[#F1F3F6]'
                              : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                          }`}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex sm:col-span-5 sm:justify-end">
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setShowRange((v) => !v)}
                      className="text-xs font-medium text-[#9AA2B0] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#F1F3F6]"
                    >
                      {showRange ? 'Sembunyikan rentang waktu' : 'Pilih rentang waktu (VOD panjang)'}
                    </button>
                  </div>
                </div>

                {showRange && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="range-start" className="block text-[11px] text-[#8E96A4]">
                        Mulai (MM:SS atau HH:MM:SS)
                      </label>
                      <input
                        id="range-start"
                        type="text"
                        disabled={isProcessing}
                        value={rangeStart}
                        onChange={(e) => setRangeStart(e.target.value)}
                        placeholder="00:10:00"
                        className="w-full rounded-lg border border-white/10 bg-[#0E1014] px-3 py-1.5 font-mono text-xs text-[#F1F3F6] placeholder-[#6B7382] outline-none focus:border-orange-500/70"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="range-end" className="block text-[11px] text-[#8E96A4]">
                        Selesai (MM:SS atau HH:MM:SS)
                      </label>
                      <input
                        id="range-end"
                        type="text"
                        disabled={isProcessing}
                        value={rangeEnd}
                        onChange={(e) => setRangeEnd(e.target.value)}
                        placeholder="00:45:00"
                        className="w-full rounded-lg border border-white/10 bg-[#0E1014] px-3 py-1.5 font-mono text-xs text-[#F1F3F6] placeholder-[#6B7382] outline-none focus:border-orange-500/70"
                      />
                    </div>
                  </div>
                )}

                {urlDownloadProgress && (
                  <div className="space-y-2 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#E5E9F0]">
                        {urlDownloadProgress.stage}
                      </span>
                      <div className="flex items-center gap-3 tabular-nums text-[#9AA2B0]">
                        {urlDownloadProgress.speed && <span>{urlDownloadProgress.speed}</span>}
                        {urlDownloadProgress.eta && <span>ETA {urlDownloadProgress.eta}</span>}
                        <span className="font-semibold text-orange-300">
                          {urlDownloadProgress.percent}%
                        </span>
                        {onCancelUrlImport && (
                          <button
                            type="button"
                            onClick={onCancelUrlImport}
                            className="inline-flex items-center gap-1 text-red-300 hover:text-red-200"
                          >
                            <X className="h-3.5 w-3.5" />
                            Batal
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-orange-500 transition-all duration-300"
                        style={{ width: `${Math.max(2, Math.min(100, urlDownloadProgress.percent))}%` }}
                      />
                    </div>
                  </div>
                )}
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

            {combinedError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
                {combinedError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="text-xs text-[#8E96A4]">
                Langkah: 01. {sourceMode === 'url' ? 'Impor tautan' : 'Unggah'}{' '}
                <span aria-hidden="true">·</span> 02. Deteksi otomatis{' '}
                <span aria-hidden="true">·</span> 03. Potong &amp; unduh
              </div>
              <button
                type="button"
                disabled={!canSubmit || isProcessing}
                onClick={handleSubmit}
                className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-lg bg-orange-500 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
              >
                {isProcessing
                  ? processingStage || 'Menganalisis video...'
                  : sourceMode === 'url'
                  ? 'Ambil & Buat Klip'
                  : 'Buat Klip Otomatis'}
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
                Cocok untuk replay live TikTok, Twitch, YouTube, dan Kick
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

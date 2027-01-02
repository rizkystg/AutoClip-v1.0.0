import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';
import type {
  AnalysisOptions,
  AspectRatioPreset,
  AudioSpike,
  ClipItem,
  ClipTone,
  ColorGradingPreset,
  EncoderCapability,
  ExportEncoder,
  ExportFormat,
  ExportJobState,
  ExportSettings,
  FramingMode,
  KeyframeInput,
  SavedProjectMeta,
  SubtitleStylePreset,
  UrlImportCapability,
  UrlImportParams,
} from './types';
import {
  extractKeyframes,
  extractWaveformAndAudio,
  loadVideoMetadata,
} from './utils/mediaProcessor';
import {
  exportClipToWebm,
  importStreamUrlToServer,
  inspectSourceOnServer,
  renderClipDirectOnServer,
  uploadSourceVideoChunks,
} from './utils/videoRenderer';
import { formatTime } from './utils/time';
import { UploadStage } from './components/UploadStage';
import { StudioMonitor } from './components/StudioMonitor';
import { TimelineBar } from './components/TimelineBar';
import { ClipInspector } from './components/ClipInspector';
import { ExportQueueView } from './components/ExportQueueView';
import { GuideView } from './components/GuideView';
import { DesktopUpdateBar, type BrowserUpdateNotice } from './components/DesktopUpdateBar';

type AppView = 'studio' | 'export' | 'guide';
type ClipFilter = 'all' | 'selected';

const STORAGE_KEY = 'klipotomatis_projects_v1';
const EXPORT_SETTINGS_KEY = 'klipotomatis_export_settings_v1';

const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  format: 'mp4',
  resolution: 'source',
  quality: 'max',
  fps: 'source',
  encoder: 'auto',
  colorPreset: 'none',
};

const VALID_ENCODERS: ExportEncoder[] = ['auto', 'nvenc', 'amf', 'qsv', 'cpu'];
const VALID_COLOR_PRESETS: ColorGradingPreset[] = ['none', 'vibrant', 'cinematic', 'punchy', 'noir'];

function loadSavedExportSettings(): ExportSettings {
  try {
    const raw = localStorage.getItem(EXPORT_SETTINGS_KEY);
    if (!raw) return DEFAULT_EXPORT_SETTINGS;
    const parsed = JSON.parse(raw);
    const fpsVal = parsed?.fps === 60 ? 60 : parsed?.fps === 30 ? 30 : 'source';
    const encVal: ExportEncoder = VALID_ENCODERS.includes(parsed?.encoder)
      ? parsed.encoder
      : 'auto';
    const colorVal: ColorGradingPreset = VALID_COLOR_PRESETS.includes(parsed?.colorPreset)
      ? parsed.colorPreset
      : 'none';
    return {
      format: ['mp4', 'mov', 'mkv', 'webm'].includes(parsed?.format) ? parsed.format : 'mp4',
      resolution: ['source', '1080p', '720p'].includes(parsed?.resolution) ? parsed.resolution : 'source',
      quality: ['max', 'high', 'balanced'].includes(parsed?.quality) ? parsed.quality : 'max',
      fps: fpsVal,
      encoder: encVal,
      colorPreset: colorVal,
    };
  } catch {
    return DEFAULT_EXPORT_SETTINGS;
  }
}

function loadSavedProjects(): SavedProjectMeta[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [view, setView] = useState<AppView>('studio');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState<number>(0);
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [videoSummary, setVideoSummary] = useState<string>('');
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [clipFilter, setClipFilter] = useState<ClipFilter>('all');

  const [options, setOptions] = useState<AnalysisOptions>({
    contentPreset: 'gaming',
    durationTarget: 'dynamic',
    maxClips: 15,
    language: 'id',
    focusPrompt: '',
  });

  const [aspectRatio, setAspectRatio] = useState<AspectRatioPreset>('9:16');
  const [framingMode, setFramingMode] = useState<FramingMode>('blur-fit');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStylePreset>('amber');
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(true);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processingStage, setProcessingStage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRefining, setIsRefining] = useState<boolean>(false);
  const [isFindingMore, setIsFindingMore] = useState<boolean>(false);

  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [loopClip, setLoopClip] = useState<boolean>(true);

  const [exportSettings, setExportSettings] = useState<ExportSettings>(() =>
    loadSavedExportSettings()
  );
  const [availableFormats, setAvailableFormats] = useState<ExportFormat[]>([
    'mp4',
    'mov',
    'mkv',
    'webm',
  ]);
  const [encoderCapabilities, setEncoderCapabilities] = useState<EncoderCapability[]>([]);
  const [ffmpegReady, setFfmpegReady] = useState<boolean>(true);
  const [sourceFps, setSourceFps] = useState<number | null>(null);
  const [exportJobs, setExportJobs] = useState<Record<string, ExportJobState>>({});
  const [isBatchExporting, setIsBatchExporting] = useState<boolean>(false);
  const [savedProjects, setSavedProjects] = useState<SavedProjectMeta[]>(() =>
    loadSavedProjects()
  );
  const [desktopVersion, setDesktopVersion] = useState<string>('');
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [browserUpdateNotice, setBrowserUpdateNotice] = useState<BrowserUpdateNotice | null>(null);
  const [urlImportCapability, setUrlImportCapability] = useState<UrlImportCapability | null>(null);
  const [urlDownloadProgress, setUrlDownloadProgress] = useState<{
    percent: number;
    stage: string;
    speed?: string;
    eta?: string;
  } | null>(null);

  useEffect(() => {
    if (!desktopVersion) return;
    document.title = `AutoClip v${desktopVersion} — Studio Auto Clipper Video & Gameplay`;
  }, [desktopVersion]);

  useEffect(() => {
    const bridge = window.klipDesktop;
    if (bridge?.isDesktop) {
      bridge
        .getVersion()
        .then((ver) => {
          if (ver) setDesktopVersion(ver);
        })
        .catch(() => {});

      fetch('/api/health')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.version) {
            setDesktopVersion((prev) => prev || String(data.version));
          }
        })
        .catch(() => {});

      return bridge.onUpdateStatus((payload) => {
        if (payload.status === 'checking' || payload.status === 'available' || payload.status === 'downloading') {
          if (payload.manual || payload.status !== 'checking') {
            setCheckingUpdate(true);
          }
        } else {
          setCheckingUpdate(false);
        }
      });
    }

    // In browser / local server mode, read server version & latest GitHub release
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.version) {
          setDesktopVersion((prev) => prev || String(data.version));
        }
      })
      .catch(() => {});

    fetch('/api/latest-release-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const ver = data?.latestVersion || data?.currentVersion;
        if (ver) setDesktopVersion(String(ver));
      })
      .catch(() => {});
  }, []);

  const handleHeaderCheckUpdate = useCallback(async () => {
    const bridge = window.klipDesktop;
    if (bridge?.isDesktop) {
      setCheckingUpdate(true);
      try {
        await bridge.checkForUpdates();
      } finally {
        setCheckingUpdate(false);
      }
      return;
    }

    setCheckingUpdate(true);
    setBrowserUpdateNotice(null);
    try {
      const res = await fetch('/api/latest-release-info');
      const data = await res.json();
      if (!res.ok) {
        setBrowserUpdateNotice({
          type: 'error',
          message: data?.error || 'Gagal memeriksa pembaruan dari GitHub.',
        });
        return;
      }
      if (data.hasUpdate) {
        setBrowserUpdateNotice({
          type: 'available',
          message: `Pembaruan AutoClip v${data.latestVersion} tersedia di GitHub (versi saat ini v${data.currentVersion}).`,
          downloadUrl: data.downloadUrl || '/api/download-setup-exe',
        });
      } else {
        setBrowserUpdateNotice({
          type: 'info',
          message: `AutoClip sudah versi terbaru (v${data.latestVersion || data.currentVersion || '1.0.0'}).`,
        });
      }
    } catch {
      setBrowserUpdateNotice({
        type: 'error',
        message: 'Tidak dapat terhubung ke server untuk memeriksa pembaruan.',
      });
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reattachInputRef = useRef<HTMLInputElement | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const urlImportAbortRef = useRef<AbortController | null>(null);
  const sourceFileRef = useRef<File | null>(null);
  const serverSourceIdRef = useRef<string | null>(null);
  const analysisCacheRef = useRef<{
    audioBase64: string | null;
    audioMimeType: string;
    keyframes: KeyframeInput[];
    audioSpikes: AudioSpike[];
    transcript: string;
  } | null>(null);

  const activeClip = useMemo(
    () => clips.find((c) => c.id === activeClipId) ?? null,
    [clips, activeClipId]
  );

  const visibleClips = useMemo(() => {
    if (clipFilter === 'selected') return clips.filter((c) => c.selected);
    return clips;
  }, [clips, clipFilter]);

  // Persist project metadata to localStorage whenever clips change
  useEffect(() => {
    if (!projectId || clips.length === 0) return;
    setSavedProjects((prev) => {
      const updated: SavedProjectMeta = {
        id: projectId,
        fileName: fileName || 'video.mp4',
        duration,
        width: videoDims.width,
        height: videoDims.height,
        updatedAt: new Date().toISOString(),
        clips,
      };
      const filtered = prev.filter((p) => p.id !== projectId);
      const next = [updated, ...filtered].slice(0, 8);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [projectId, fileName, duration, videoDims, clips]);

  // Cleanup object URL when changing video
  const revokePreviousUrl = (url: string | null) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    fetch('/api/export-capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data.ffmpeg === 'boolean') {
          setFfmpegReady(data.ffmpeg);
        }
        if (data && Array.isArray(data.formats) && data.formats.length > 0) {
          setAvailableFormats(data.formats);
          setExportSettings((prev) =>
            data.formats.includes(prev.format)
              ? prev
              : { ...prev, format: data.formats[0] }
          );
        }
        if (data && Array.isArray(data.encoders)) {
          setEncoderCapabilities(data.encoders);
        }
        if (data && data.urlImport && typeof data.urlImport.ytDlpAvailable === 'boolean') {
          setUrlImportCapability(data.urlImport as UrlImportCapability);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify(exportSettings));
    } catch {
      // ignore storage errors
    }
  }, [exportSettings]);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
      urlImportAbortRef.current?.abort();
    };
  }, []);

  const handleSeek = useCallback(
    (time: number) => {
      const clamped = Math.max(0, Math.min(duration || 0, time));
      const v = videoRef.current;
      if (v) {
        v.currentTime = clamped;
      }
      setCurrentTime(clamped);
    },
    [duration]
  );

  const handleTogglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !videoUrl) return;
    if (v.paused) {
      if (activeClip && (v.currentTime >= activeClip.endTime - 0.1 || v.currentTime < activeClip.startTime)) {
        v.currentTime = activeClip.startTime;
        setCurrentTime(activeClip.startTime);
      }
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [activeClip, videoUrl]);

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    if (v) {
      v.muted = !v.muted;
      setIsMuted(v.muted);
    } else {
      setIsMuted((m) => !m);
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (view !== 'studio' || !videoUrl) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(currentTime - 2);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleSeek(currentTime + 2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, videoUrl, handleTogglePlay, handleSeek, currentTime]);

  const handleStartVideo = async (file: File, manualTranscript: string) => {
    setErrorMessage(null);
    setIsProcessing(true);
    setProcessingStage('Membaca video...');

    const nextUrl = URL.createObjectURL(file);
    try {
      const meta = await loadVideoMetadata(nextUrl);
      if (!meta.duration || meta.duration < 1) {
        throw new Error('Durasi video terlalu pendek atau tidak terbaca.');
      }

      let peaks: number[] = [];
      let audioBase64: string | null = null;
      let audioMimeType = 'audio/wav';
      let audioSpikes: AudioSpike[] = [];
      let keyframes: KeyframeInput[] = [];
      let preUploadedSourceId: string | null = null;
      let probedFps: number | null = null;
      let probedDims: { width: number; height: number } | null = null;

      const targetFrames = Math.min(32, Math.max(18, options.maxClips + 10));
      const useServerInspection = ffmpegReady && (file.size > 110 * 1024 * 1024 || meta.duration > 600);

      if (useServerInspection) {
        try {
          setProcessingStage('Menyiapkan file stream (1% · sekali saja)...');
          const uploaded = await uploadSourceVideoChunks(file, (pct) => {
            setProcessingStage(`Menyiapkan file stream (${pct}% · sekali saja)...`);
          });
          preUploadedSourceId = uploaded.sourceId;
          if (uploaded.probe?.fps) probedFps = uploaded.probe.fps;
          if (uploaded.probe?.width && uploaded.probe?.height) {
            probedDims = { width: uploaded.probe.width, height: uploaded.probe.height };
          }

          setProcessingStage('Memindai lonjakan audio & momen game...');
          const inspected = await inspectSourceOnServer(uploaded.sourceId, meta.duration, targetFrames);
          peaks = inspected.peaks;
          audioSpikes = inspected.audioSpikes;
          audioBase64 = inspected.audioBase64;
          audioMimeType = inspected.audioMimeType || 'audio/mp3';
          keyframes = inspected.keyframes;
        } catch {
          // Gracefully fall back to browser analysis if server upload/scan fails
        }
      }

      if (keyframes.length === 0) {
        setProcessingStage('Mengekstrak gelombang & lonjakan audio...');
        const audioResult = await extractWaveformAndAudio(file);
        peaks = audioResult.peaks;
        audioSpikes = audioResult.audioSpikes;
        audioBase64 = audioResult.audioBase64;
        audioMimeType = audioResult.audioMimeType;

        setProcessingStage('Mengambil cuplikan layar game...');
        const frameCount = audioResult.hasAudio
          ? Math.min(30, Math.max(16, options.maxClips + 8))
          : 30;
        keyframes = await extractKeyframes(nextUrl, meta.duration, frameCount, audioSpikes).catch(() => []);
      }

      setProcessingStage('Mendeteksi momen terbaik...');
      const response = await fetch('/api/analyze-clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          duration: meta.duration,
          audioBase64,
          audioMimeType,
          keyframes,
          audioSpikes,
          transcript: manualTranscript,
          options,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Gagal menganalisis video.');
      }

      const detectedClips: ClipItem[] = Array.isArray(payload.clips) ? payload.clips : [];
      if (detectedClips.length === 0) {
        throw new Error('Tidak ada momen klip yang ditemukan pada video tersebut.');
      }

      // Apply loaded state cleanly
      revokePreviousUrl(videoUrl);
      sourceFileRef.current = file;
      serverSourceIdRef.current = preUploadedSourceId;
      analysisCacheRef.current = {
        audioBase64,
        audioMimeType,
        keyframes,
        audioSpikes,
        transcript: manualTranscript,
      };
      setSourceFps(probedFps);
      setProjectId(`proj-${Date.now()}`);
      setFileName(file.name);
      setVideoUrl(nextUrl);
      setDuration(meta.duration);
      setVideoDims(probedDims ?? { width: meta.width, height: meta.height });
      setWaveformPeaks(peaks);
      setVideoSummary(payload.summary || '');
      setClips(detectedClips);
      setActiveClipId(detectedClips[0].id);
      setExportJobs({});
      setCurrentTime(detectedClips[0].startTime);
      setIsPlaying(false);
      // Automatically pick Blur Fit for horizontal videos cropped to vertical
      const finalWidth = probedDims?.width ?? meta.width;
      const finalHeight = probedDims?.height ?? meta.height;
      if (finalWidth > finalHeight) {
        setFramingMode('blur-fit');
      } else {
        setFramingMode('cover');
      }
      setView('studio');
    } catch (err) {
      revokePreviousUrl(nextUrl);
      setErrorMessage(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses video.'
      );
    } finally {
      setIsProcessing(false);
      setProcessingStage('');
    }
  };

  const handleCancelUrlImport = useCallback(() => {
    urlImportAbortRef.current?.abort();
    urlImportAbortRef.current = null;
    setUrlDownloadProgress(null);
    setIsProcessing(false);
    setProcessingStage('');
  }, []);

  const handleStartFromUrl = async (params: UrlImportParams, manualTranscript: string) => {
    setErrorMessage(null);
    setIsProcessing(true);
    setProcessingStage('Menghubungi tautan stream...');
    setUrlDownloadProgress({ percent: 1, stage: 'Menyiapkan unduhan stream...' });

    const controller = new AbortController();
    urlImportAbortRef.current = controller;

    try {
      const imported = await importStreamUrlToServer({
        url: params.url,
        quality: params.quality,
        startTime: params.startTime,
        endTime: params.endTime,
        title: params.title,
        signal: controller.signal,
        onProgress: (info) => {
          const stageLabel =
            info.status === 'merging'
              ? 'Menggabungkan audio & video...'
              : info.status === 'probing'
              ? 'Membaca metadata video...'
              : 'Mengunduh video live/VOD...';
          setProcessingStage(`${stageLabel} (${info.percent}%)`);
          setUrlDownloadProgress({
            percent: info.percent,
            stage: stageLabel,
            speed: info.speed,
            eta: info.eta,
          });
        },
      });

      setUrlDownloadProgress(null);
      const videoDur = imported.probe?.duration || 60;
      const targetFrames = Math.min(32, Math.max(18, options.maxClips + 10));

      setProcessingStage('Memindai lonjakan audio & momen game...');
      const inspected = await inspectSourceOnServer(
        imported.sourceId,
        videoDur,
        targetFrames,
        controller.signal
      );

      setProcessingStage('Mendeteksi momen terbaik...');
      const response = await fetch('/api/analyze-clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: imported.fileName,
          duration: videoDur,
          audioBase64: inspected.audioBase64,
          audioMimeType: inspected.audioMimeType || 'audio/mp3',
          keyframes: inspected.keyframes,
          audioSpikes: inspected.audioSpikes,
          transcript: manualTranscript,
          options,
        }),
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Gagal menganalisis video hasil unduhan.');
      }

      const detectedClips: ClipItem[] = Array.isArray(payload.clips) ? payload.clips : [];
      if (detectedClips.length === 0) {
        throw new Error('Tidak ada momen klip yang ditemukan pada video tersebut.');
      }

      revokePreviousUrl(videoUrl);
      sourceFileRef.current = null;
      serverSourceIdRef.current = imported.sourceId;
      analysisCacheRef.current = {
        audioBase64: inspected.audioBase64,
        audioMimeType: inspected.audioMimeType || 'audio/mp3',
        keyframes: inspected.keyframes,
        audioSpikes: inspected.audioSpikes,
        transcript: manualTranscript,
      };

      const dims = {
        width: imported.probe?.width || 1280,
        height: imported.probe?.height || 720,
      };

      setSourceFps(imported.probe?.fps || null);
      setProjectId(`proj-${Date.now()}`);
      setFileName(imported.fileName);
      setVideoUrl(`/api/source-file/${encodeURIComponent(imported.sourceId)}`);
      setDuration(videoDur);
      setVideoDims(dims);
      setWaveformPeaks(inspected.peaks);
      setVideoSummary(payload.summary || '');
      setClips(detectedClips);
      setActiveClipId(detectedClips[0].id);
      setExportJobs({});
      setCurrentTime(detectedClips[0].startTime);
      setIsPlaying(false);
      // Automatically fit horizontal VODs (Twitch/YouTube/Kick) or cover vertical ones (TikTok)
      setFramingMode(dims.width > dims.height ? 'blur-fit' : 'cover');
      setView('studio');
    } catch (err) {
      if (controller.signal.aborted) {
        setErrorMessage('Pengunduhan video dibatalkan.');
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Gagal mengambil video dari tautan.'
        );
      }
    } finally {
      urlImportAbortRef.current = null;
      setUrlDownloadProgress(null);
      setIsProcessing(false);
      setProcessingStage('');
    }
  };

  const handleReattachFile = async (file: File | undefined) => {
    if (!file) return;
    const nextUrl = URL.createObjectURL(file);
    try {
      const meta = await loadVideoMetadata(nextUrl);
      revokePreviousUrl(videoUrl);
      sourceFileRef.current = file;
      serverSourceIdRef.current = null;
      setSourceFps(null);
      setVideoUrl(nextUrl);
      setFileName(file.name);
      setDuration(meta.duration);
      setVideoDims({ width: meta.width, height: meta.height });
      const audioResult = await extractWaveformAndAudio(file);
      setWaveformPeaks(audioResult.peaks);
      if (activeClip) {
        setCurrentTime(Math.min(activeClip.startTime, meta.duration));
      }
    } catch (err) {
      revokePreviousUrl(nextUrl);
      setErrorMessage(
        err instanceof Error ? err.message : 'File video tidak dapat dibaca.'
      );
    }
  };

  const handleResetProject = () => {
    exportAbortRef.current?.abort();
    urlImportAbortRef.current?.abort();
    setUrlDownloadProgress(null);
    if (videoRef.current) videoRef.current.pause();
    revokePreviousUrl(videoUrl);
    sourceFileRef.current = null;
    serverSourceIdRef.current = null;
    analysisCacheRef.current = null;
    setSourceFps(null);
    setVideoUrl(null);
    setProjectId(null);
    setFileName('');
    setDuration(0);
    setWaveformPeaks([]);
    setVideoSummary('');
    setClips([]);
    setActiveClipId(null);
    setExportJobs({});
    setCurrentTime(0);
    setIsPlaying(false);
    setErrorMessage(null);
    setView('studio');
  };

  const handleOpenSavedMeta = (meta: SavedProjectMeta) => {
    revokePreviousUrl(videoUrl);
    setVideoUrl(null);
    setProjectId(meta.id);
    setFileName(meta.fileName);
    setDuration(meta.duration);
    setVideoDims({ width: meta.width, height: meta.height });
    setWaveformPeaks([]);
    setClips(meta.clips);
    setActiveClipId(meta.clips[0]?.id ?? null);
    setExportJobs({});
    setCurrentTime(meta.clips[0]?.startTime ?? 0);
    setView('studio');
  };

  const handleDeleteSavedMeta = (id: string) => {
    setSavedProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSelectClip = (clipId: string) => {
    setActiveClipId(clipId);
    const target = clips.find((c) => c.id === clipId);
    if (target) {
      handleSeek(target.startTime);
    }
  };

  const handleUpdateClip = (clipId: string, updater: (prev: ClipItem) => ClipItem) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? updater(c) : c)));
  };

  const handleTrimClip = (clipId: string, startTime: number, endTime: number) => {
    handleUpdateClip(clipId, (prev) => ({ ...prev, startTime, endTime }));
  };

  const handleToggleSelectClip = (clipId: string) => {
    handleUpdateClip(clipId, (prev) => ({ ...prev, selected: !prev.selected }));
  };

  const handleToggleSelectAll = (selectAll: boolean) => {
    setClips((prev) => prev.map((c) => ({ ...c, selected: selectAll })));
  };

  const handleAddManualClip = () => {
    const start = Math.max(0, Math.min(currentTime, Math.max(0, duration - 5)));
    const end = Math.min(duration || 30, start + 20);
    const newClip: ClipItem = {
      id: `clip-manual-${Date.now()}`,
      title: `Klip Manual ${clips.length + 1}`,
      hook: '',
      startTime: Number(start.toFixed(1)),
      endTime: Number(end.toFixed(1)),
      viralScore: 80,
      category: 'Manual',
      reason: 'Dipilih secara manual dari linimasa.',
      suggestedCaption: '',
      hashtags: [],
      subtitles: [],
      selected: true,
      cropX: 50,
    };
    setClips((prev) => [...prev, newClip]);
    setActiveClipId(newClip.id);
    handleSeek(newClip.startTime);
  };

  const handleFindMoreClips = async () => {
    if (isFindingMore || !videoUrl || duration <= 0) return;
    setErrorMessage(null);
    setIsFindingMore(true);
    try {
      let cache = analysisCacheRef.current;
      if (!cache) {
        if (ffmpegReady && serverSourceIdRef.current) {
          const inspected = await inspectSourceOnServer(serverSourceIdRef.current, duration, 30);
          cache = {
            audioBase64: inspected.audioBase64,
            audioMimeType: inspected.audioMimeType || 'audio/mp3',
            keyframes: inspected.keyframes,
            audioSpikes: inspected.audioSpikes,
            transcript: '',
          };
          analysisCacheRef.current = cache;
        } else {
          const keyframes = await extractKeyframes(videoUrl, duration, 28).catch(() => []);
          cache = {
            audioBase64: null,
            audioMimeType: 'audio/wav',
            keyframes,
            audioSpikes: [],
            transcript: '',
          };
          analysisCacheRef.current = cache;
        }
      }

      const response = await fetch('/api/analyze-clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: fileName || 'video.mp4',
          duration,
          audioBase64: cache.audioBase64,
          audioMimeType: cache.audioMimeType,
          keyframes: cache.keyframes,
          audioSpikes: cache.audioSpikes,
          excludeRanges: clips.map((c) => ({ startTime: c.startTime, endTime: c.endTime })),
          transcript: cache.transcript,
          options: {
            ...options,
            maxClips: 10,
          },
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Gagal mencari klip tambahan.');
      }

      const extraRaw: ClipItem[] = Array.isArray(payload.clips) ? payload.clips : [];
      if (extraRaw.length === 0) {
        throw new Error('Tidak ditemukan momen baru yang belum terpotong.');
      }

      const stamp = Date.now();
      const extraClips = extraRaw.map((c, idx) => ({
        ...c,
        id: `clip-more-${stamp}-${idx}`,
        selected: true,
      }));

      setClips((prev) => [...prev, ...extraClips]);
      setActiveClipId(extraClips[0].id);
      handleSeek(extraClips[0].startTime);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mencari klip tambahan.');
    } finally {
      setIsFindingMore(false);
    }
  };

  const handleDeleteClip = (clipId: string) => {
    setClips((prev) => {
      const next = prev.filter((c) => c.id !== clipId);
      if (activeClipId === clipId) {
        setActiveClipId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleRefineClip = async (clip: ClipItem, tone: ClipTone) => {
    setIsRefining(true);
    try {
      const subtitlesText = clip.subtitles.map((s) => s.text).join('\n');
      const res = await fetch('/api/refine-clip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: clip.title,
          hook: clip.hook,
          subtitlesText,
          tone,
          language: options.language,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal memperbarui teks klip.');
      }
      handleUpdateClip(clip.id, (prev) => ({
        ...prev,
        title: data.title || prev.title,
        hook: data.hook || prev.hook,
        suggestedCaption: data.suggestedCaption || prev.suggestedCaption,
        hashtags: Array.isArray(data.hashtags) ? data.hashtags : prev.hashtags,
      }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui teks.');
    } finally {
      setIsRefining(false);
    }
  };

  const runExportForClip = async (clip: ClipItem, signal?: AbortSignal) => {
    if (!videoUrl) return;

    const sourceFile = sourceFileRef.current;

    // Primary path: direct single-pass FFmpeg render from original source file or server-imported VOD
    if (ffmpegReady && (sourceFile || serverSourceIdRef.current)) {
      try {
        let sourceId = serverSourceIdRef.current;
        if (!sourceId && sourceFile) {
          setExportJobs((prev) => ({
            ...prev,
            [clip.id]: {
              status: 'uploading',
              progress: 1,
              statusText: 'Mengunggah video asli (sekali saja)...',
            },
          }));
          const uploaded = await uploadSourceVideoChunks(
            sourceFile,
            (pct) => {
              setExportJobs((prev) => ({
                ...prev,
                [clip.id]: {
                  status: 'uploading',
                  progress: pct,
                  statusText: 'Mengunggah video asli (sekali saja)...',
                },
              }));
            },
            signal
          );
          sourceId = uploaded.sourceId;
          serverSourceIdRef.current = sourceId;
          if (uploaded.probe?.fps) {
            setSourceFps(uploaded.probe.fps);
          }
          if (uploaded.probe?.width && uploaded.probe?.height) {
            setVideoDims({ width: uploaded.probe.width, height: uploaded.probe.height });
          }
        }
        if (!sourceId) {
          throw new Error('Sumber video tidak tersedia di server. Muat ulang video atau unggah file asli.');
        }

        const executeRender = async (sid: string) =>
          renderClipDirectOnServer({
            sourceId: sid,
            clip,
            aspectRatio,
            framingMode,
            subtitleStyle,
            burnSubtitles,
            exportSettings,
            signal,
            onStage: () => {
              setExportJobs((prev) => ({
                ...prev,
                [clip.id]: {
                  status: 'rendering',
                  progress: 1,
                  statusText: 'Merender langsung dari sumber asli...',
                },
              }));
            },
            onProgress: (progress, meta) => {
              setExportJobs((prev) => ({
                ...prev,
                [clip.id]: {
                  ...prev[clip.id],
                  status: 'rendering',
                  progress,
                  encoderUsed: meta?.encoderUsed ?? prev[clip.id]?.encoderUsed,
                  fallbackNotice: meta?.fallbackNotice ?? prev[clip.id]?.fallbackNotice,
                  statusText: meta?.encoderUsed
                    ? `Merender (${meta.encoderUsed})...`
                    : 'Merender langsung dari sumber asli...',
                },
              }));
            },
          });

        let result;
        try {
          result = await executeRender(sourceId);
        } catch (err) {
          // If server restarted or source expired (404), re-upload once transparently when local File exists
          if ((err as { status?: number })?.status === 404 && !signal?.aborted && sourceFile) {
            serverSourceIdRef.current = null;
            setExportJobs((prev) => ({
              ...prev,
              [clip.id]: {
                status: 'uploading',
                progress: 1,
                statusText: 'Menghubungkan ulang video asli...',
              },
            }));
            const reup = await uploadSourceVideoChunks(
              sourceFile,
              (pct) => {
                setExportJobs((prev) => ({
                  ...prev,
                  [clip.id]: {
                    status: 'uploading',
                    progress: pct,
                    statusText: 'Menghubungkan ulang video asli...',
                  },
                }));
              },
              signal
            );
            serverSourceIdRef.current = reup.sourceId;
            if (reup.probe?.fps) setSourceFps(reup.probe.fps);
            result = await executeRender(reup.sourceId);
          } else {
            throw err;
          }
        }

        setExportJobs((prev) => ({
          ...prev,
          [clip.id]: {
            status: 'done',
            progress: 100,
            downloadUrl: result.url,
            fileName: result.fileName,
            format: result.format,
            encoderUsed: result.encoderUsed,
            fallbackNotice: result.fallbackNotice,
            sizeBytes: result.sizeBytes,
          },
        }));
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal merender klip.';
        setExportJobs((prev) => ({
          ...prev,
          [clip.id]: {
            status: 'error',
            progress: 0,
            error: msg,
          },
        }));
        throw err;
      }
    }

    // Fallback when FFmpeg is unavailable on server
    setExportJobs((prev) => ({
      ...prev,
      [clip.id]: { status: 'rendering', progress: 0 },
    }));

    try {
      const result = await exportClipToWebm({
        videoUrl,
        clip,
        aspectRatio,
        framingMode,
        subtitleStyle,
        burnSubtitles,
        exportSettings,
        sourceWidth: videoDims.width,
        sourceHeight: videoDims.height,
        signal,
        onStage: (stage) => {
          setExportJobs((prev) => ({
            ...prev,
            [clip.id]: { ...prev[clip.id], status: stage },
          }));
        },
        onProgress: (progress) => {
          setExportJobs((prev) => ({
            ...prev,
            [clip.id]: { ...prev[clip.id], progress },
          }));
        },
      });

      setExportJobs((prev) => ({
        ...prev,
        [clip.id]: {
          status: 'done',
          progress: 100,
          downloadUrl: result.url,
          fileName: result.fileName,
          format: result.format,
          sizeBytes: result.sizeBytes,
        },
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal merender klip.';
      setExportJobs((prev) => ({
        ...prev,
        [clip.id]: {
          status: 'error',
          progress: 0,
          error: msg,
        },
      }));
      throw err;
    }
  };

  const handleExportSingle = async (clip: ClipItem) => {
    if (videoRef.current) videoRef.current.pause();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    try {
      await runExportForClip(clip, controller.signal);
    } catch {
      // Error state already captured in exportJobs
    } finally {
      exportAbortRef.current = null;
    }
  };

  const handleStartBatchExport = async () => {
    const queue = clips.filter((c) => c.selected);
    if (queue.length === 0 || !videoUrl) return;
    if (videoRef.current) videoRef.current.pause();

    setIsBatchExporting(true);
    const controller = new AbortController();
    exportAbortRef.current = controller;

    for (const clip of queue) {
      if (controller.signal.aborted) break;
      try {
        await runExportForClip(clip, controller.signal);
      } catch {
        if (controller.signal.aborted) break;
      }
    }

    setIsBatchExporting(false);
    exportAbortRef.current = null;
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
    setIsBatchExporting(false);
  };

  const hasWorkspace = clips.length > 0;
  const selectedExportCount = clips.filter((c) => c.selected).length;

  return (
    <div className="flex min-h-screen flex-col bg-[#0E1014] text-[#F1F3F6]">
      {/* Hidden video element powering canvas preview */}
      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          muted={isMuted}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (Number.isFinite(v.duration) && v.duration > 0) {
              setDuration(v.duration);
            }
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            if (activeClip && !e.currentTarget.paused && t >= activeClip.endTime) {
              if (loopClip) {
                e.currentTarget.currentTime = activeClip.startTime;
              } else {
                e.currentTarget.pause();
                e.currentTarget.currentTime = activeClip.endTime;
              }
            }
          }}
          className="hidden"
        />
      )}

      {/* Top Bar Contract: exactly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 flex h-[60px] items-center justify-between gap-8 border-b border-white/[0.08] bg-[#0E1014]/95 px-6 backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setView('studio')}
          className="inline-flex shrink-0 items-baseline gap-2 whitespace-nowrap text-lg font-semibold tracking-tight text-[#F1F3F6]"
        >
          <span>AutoClip</span>
          {desktopVersion && (
            <span className="font-mono text-[11px] font-normal text-[#8E96A4]">
              v{desktopVersion}
            </span>
          )}
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => setView('studio')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              view === 'studio'
                ? 'text-[#F1F3F6] underline decoration-orange-500 decoration-2 underline-offset-8'
                : 'text-[#8E96A4] hover:text-[#F1F3F6]'
            }`}
          >
            Studio
          </button>
          <button
            type="button"
            onClick={() => setView('export')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              view === 'export'
                ? 'text-[#F1F3F6] underline decoration-orange-500 decoration-2 underline-offset-8'
                : 'text-[#8E96A4] hover:text-[#F1F3F6]'
            }`}
          >
            Ekspor{selectedExportCount > 0 ? ` (${selectedExportCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setView('guide')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              view === 'guide'
                ? 'text-[#F1F3F6] underline decoration-orange-500 decoration-2 underline-offset-8'
                : 'text-[#8E96A4] hover:text-[#F1F3F6]'
            }`}
          >
            Panduan
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            disabled={checkingUpdate}
            onClick={handleHeaderCheckUpdate}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-[#E5E9F0] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
            Check for Update
          </button>
          <button
            type="button"
            onClick={handleResetProject}
            className="whitespace-nowrap shrink-0 rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-orange-600"
          >
            Video Baru
          </button>
        </div>
      </header>

      <DesktopUpdateBar
        browserNotice={browserUpdateNotice}
        onDismissBrowserNotice={() => setBrowserUpdateNotice(null)}
      />

      {/* Main Content */}
      {view === 'guide' ? (
        <GuideView onGoToStudio={() => setView('studio')} />
      ) : view === 'export' ? (
        <ExportQueueView
          clips={clips}
          sourceFileName={fileName || 'video'}
          videoUrl={videoUrl}
          sourceWidth={videoDims.width}
          sourceHeight={videoDims.height}
          sourceFps={sourceFps}
          aspectRatio={aspectRatio}
          framingMode={framingMode}
          subtitleStyle={subtitleStyle}
          burnSubtitles={burnSubtitles}
          exportSettings={exportSettings}
          availableFormats={availableFormats}
          encoders={encoderCapabilities}
          exportJobs={exportJobs}
          isBatchExporting={isBatchExporting}
          onChangeExportSettings={setExportSettings}
          onToggleSelect={handleToggleSelectClip}
          onToggleSelectAll={handleToggleSelectAll}
          onStartBatchExport={handleStartBatchExport}
          onCancelExport={handleCancelExport}
          onExportSingle={handleExportSingle}
          onPreviewClip={(clipId) => {
            handleSelectClip(clipId);
            setView('studio');
          }}
        />
      ) : !hasWorkspace ? (
        <UploadStage
          options={options}
          onChangeOptions={setOptions}
          onStartVideo={handleStartVideo}
          onStartFromUrl={handleStartFromUrl}
          onCancelUrlImport={handleCancelUrlImport}
          urlImportCapability={urlImportCapability}
          urlDownloadProgress={urlDownloadProgress}
          savedProjects={savedProjects}
          onOpenSavedMeta={handleOpenSavedMeta}
          onDeleteSavedMeta={handleDeleteSavedMeta}
          isProcessing={isProcessing}
          processingStage={processingStage}
          errorMessage={errorMessage}
        />
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          {errorMessage && (
            <div className="flex items-center justify-between border-b border-red-500/30 bg-red-500/10 px-6 py-2.5 text-xs text-red-200">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="font-medium underline"
              >
                Tutup
              </button>
            </div>
          )}

          {!videoUrl && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-6 py-2.5 text-xs text-amber-200">
              <span>
                Proyek tersimpan dimuat ({fileName}). Hubungkan kembali file video asli untuk
                pratinjau dan ekspor.
              </span>
              <div>
                <input
                  ref={reattachInputRef}
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => handleReattachFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => reattachInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-amber-400"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Pilih File Video
                </button>
              </div>
            </div>
          )}

          {/* 3-Column Studio Grid */}
          <div className="grid flex-1 grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)_350px]">
            {/* Left panel: Clips queue */}
            <aside className="flex max-h-[420px] flex-col border-b border-white/[0.08] bg-[#15181F] lg:max-h-[calc(100vh-195px)] lg:border-r lg:border-b-0">
              <div className="border-b border-white/[0.08] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-semibold text-[#F1F3F6]">{fileName}</h1>
                    <p className="text-xs text-[#8E96A4] tabular-nums">
                      {clips.length} klip <span aria-hidden="true">·</span> {formatTime(duration)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {videoUrl && (
                      <button
                        type="button"
                        disabled={isFindingMore}
                        onClick={handleFindMoreClips}
                        title="Cari potongan momen tambahan dengan AI di luar klip yang sudah ada"
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-orange-500/40 bg-orange-500/10 px-2.5 py-1.5 text-xs font-medium text-orange-300 transition-colors hover:bg-orange-500/20 disabled:opacity-50"
                      >
                        <Sparkles className={`h-3.5 w-3.5 ${isFindingMore ? 'animate-pulse' : ''}`} />
                        {isFindingMore ? 'Mencari...' : 'AI Lagi'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleAddManualClip}
                      title="Tambah potongan manual dari posisi playhead"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-white/10 px-2.5 py-1.5 text-xs font-medium text-[#C4CBD6] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Manual
                    </button>
                  </div>
                </div>

                {videoSummary && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-[#9AA2B0]">
                    {videoSummary}
                  </p>
                )}

                <div className="flex rounded-md bg-[#0E1014] p-0.5">
                  <button
                    type="button"
                    onClick={() => setClipFilter('all')}
                    className={`flex-1 whitespace-nowrap rounded py-1 text-xs font-medium transition-colors ${
                      clipFilter === 'all'
                        ? 'bg-[#262B37] text-[#F1F3F6]'
                        : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                    }`}
                  >
                    Semua ({clips.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setClipFilter('selected')}
                    className={`flex-1 whitespace-nowrap rounded py-1 text-xs font-medium transition-colors ${
                      clipFilter === 'selected'
                        ? 'bg-[#262B37] text-[#F1F3F6]'
                        : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                    }`}
                  >
                    Dipilih ({selectedExportCount})
                  </button>
                </div>
              </div>

              <div className="flex-1 divide-y divide-white/[0.06] overflow-y-auto">
                {visibleClips.map((clip, idx) => {
                  const isActive = clip.id === activeClipId;
                  const clipDur = Math.max(0, Math.round(clip.endTime - clip.startTime));
                  return (
                    <div
                      key={clip.id}
                      onClick={() => handleSelectClip(clip.id)}
                      className={`group flex cursor-pointer items-start gap-3 px-4 py-3.5 transition-colors ${
                        isActive ? 'bg-orange-500/10' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={clip.selected}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => handleToggleSelectClip(clip.id)}
                        aria-label={`Pilih ${clip.title}`}
                        className="mt-1 h-4 w-4 shrink-0 accent-orange-500"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E96A4] tabular-nums">
                          <span>
                            {String(idx + 1).padStart(2, '0')} · {formatTime(clip.startTime)}–
                            {formatTime(clip.endTime)} · {clipDur}d
                          </span>
                          <span className={isActive ? 'text-orange-300' : 'text-[#9AA2B0]'}>
                            Skor {clip.viralScore}
                          </span>
                        </div>
                        <p
                          className={`line-clamp-2 text-sm font-medium leading-snug ${
                            isActive ? 'text-[#FFFFFF]' : 'text-[#D6DCE6]'
                          }`}
                        >
                          {clip.title}
                        </p>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#7D8696]">
                          <span className="truncate">{clip.category}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteClip(clip.id);
                            }}
                            aria-label={`Hapus ${clip.title}`}
                            className="opacity-0 transition-opacity hover:text-red-400 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {visibleClips.length === 0 && (
                  <p className="p-6 text-center text-xs text-[#8E96A4]">
                    Belum ada klip yang dicentang untuk ekspor.
                  </p>
                )}
              </div>
            </aside>

            {/* Center panel: Live WYSIWYG Monitor */}
            <main className="flex min-h-[420px] flex-col lg:max-h-[calc(100vh-195px)]">
              <StudioMonitor
                videoRef={videoRef}
                videoUrl={videoUrl || ''}
                activeClip={activeClip}
                currentTime={currentTime}
                duration={duration}
                isPlaying={isPlaying}
                isMuted={isMuted}
                loopClip={loopClip}
                aspectRatio={aspectRatio}
                framingMode={framingMode}
                subtitleStyle={subtitleStyle}
                burnSubtitles={burnSubtitles}
                onTogglePlay={handleTogglePlay}
                onToggleMute={handleToggleMute}
                onToggleLoop={() => setLoopClip((l) => !l)}
                onSeek={handleSeek}
                onChangeAspect={setAspectRatio}
                onChangeFraming={setFramingMode}
                onChangeCropX={(val) => {
                  if (!activeClip) return;
                  handleUpdateClip(activeClip.id, (prev) => ({ ...prev, cropX: val }));
                }}
              />
            </main>

            {/* Right panel: Inspector */}
            <div className="lg:max-h-[calc(100vh-195px)]">
              <ClipInspector
                clip={activeClip}
                videoDuration={duration}
                sourceWidth={videoDims.width}
                sourceHeight={videoDims.height}
                sourceFps={sourceFps}
                currentTime={currentTime}
                aspectRatio={aspectRatio}
                subtitleStyle={subtitleStyle}
                burnSubtitles={burnSubtitles}
                exportSettings={exportSettings}
                availableFormats={availableFormats}
                encoders={encoderCapabilities}
                exportState={activeClip ? exportJobs[activeClip.id] ?? { status: 'idle', progress: 0 } : { status: 'idle', progress: 0 }}
                isRefining={isRefining}
                onUpdateClip={handleUpdateClip}
                onChangeSubtitleStyle={setSubtitleStyle}
                onToggleBurnSubtitles={() => setBurnSubtitles((b) => !b)}
                onChangeExportSettings={setExportSettings}
                onSeek={handleSeek}
                onExportClip={handleExportSingle}
                onCancelExport={handleCancelExport}
                onRefineClip={handleRefineClip}
              />
            </div>
          </div>

          {/* Bottom interactive waveform timeline */}
          <TimelineBar
            duration={duration}
            currentTime={currentTime}
            peaks={waveformPeaks}
            clips={clips}
            activeClipId={activeClipId}
            onSeek={handleSeek}
            onSelectClip={handleSelectClip}
            onTrimClip={handleTrimClip}
          />
        </div>
      )}
    </div>
  );
}

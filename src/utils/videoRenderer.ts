import type {
  AspectRatioPreset,
  ClipItem,
  ExportFormat,
  ExportQuality,
  ExportResolution,
  ExportSettings,
  FramingMode,
  SubtitleStylePreset,
} from '../types';
import { slugifyFileName } from './time';

function roundEven(n: number): number {
  const rounded = Math.round(n);
  return rounded % 2 === 0 ? Math.max(2, rounded) : Math.max(2, rounded + 1);
}

export function getExportDimensions(
  aspect: AspectRatioPreset,
  resolution: ExportResolution = 'source',
  sourceWidth = 1920,
  sourceHeight = 1080
): { width: number; height: number } {
  const sourceShort = Math.max(480, Math.min(2160, Math.min(sourceWidth, sourceHeight)));
  const baseShort =
    resolution === '720p' ? 720 : resolution === '1080p' ? 1080 : sourceShort;

  if (aspect === '1:1') {
    return { width: roundEven(baseShort), height: roundEven(baseShort) };
  }
  if (aspect === '16:9') {
    return { width: roundEven((baseShort * 16) / 9), height: roundEven(baseShort) };
  }
  // 9:16 vertical
  return { width: roundEven(baseShort), height: roundEven((baseShort * 16) / 9) };
}

export function getQualityBitrates(quality: ExportQuality): { videoBps: number; audioBps: number; label: string } {
  if (quality === 'max') {
    return { videoBps: 20_000_000, audioBps: 256_000, label: 'Maksimal (CRF 15 · mendekati asli)' };
  }
  if (quality === 'balanced') {
    return { videoBps: 6_000_000, audioBps: 160_000, label: 'Seimbang (CRF 22 · hemat ukuran)' };
  }
  return { videoBps: 12_000_000, audioBps: 192_000, label: 'Tinggi (CRF 18 · tajam & efisien)' };
}

function wrapSubtitleLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

export function drawSubtitleOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  text: string,
  style: SubtitleStylePreset
) {
  const trimmed = text.trim();
  if (!trimmed) return;

  ctx.save();
  const fontSize = Math.round(Math.min(width, height) * 0.056);
  const lineHeight = fontSize * 1.28;
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxWidth = width * 0.84;
  const lines = wrapSubtitleLines(ctx, trimmed, maxWidth);
  const totalHeight = lines.length * lineHeight;
  const bottomMargin = height * 0.14;
  const blockCenterY = height - bottomMargin - totalHeight / 2;

  if (style === 'card') {
    const longest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const padX = fontSize * 0.7;
    const padY = fontSize * 0.42;
    const boxW = Math.min(width * 0.9, longest + padX * 2);
    const boxH = totalHeight + padY * 2;
    const boxX = (width - boxW) / 2;
    const boxY = blockCenterY - boxH / 2;
    const r = fontSize * 0.32;

    ctx.fillStyle = 'rgba(12, 14, 18, 0.82)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, r);
    ctx.fill();
  }

  lines.forEach((line, idx) => {
    const y = blockCenterY - totalHeight / 2 + idx * lineHeight + lineHeight / 2;

    if (style === 'classic') {
      ctx.lineWidth = Math.max(4, fontSize * 0.18);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.92)';
      ctx.lineJoin = 'round';
      ctx.strokeText(line, width / 2, y);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(line, width / 2, y);
    } else if (style === 'amber') {
      ctx.lineWidth = Math.max(4, fontSize * 0.18);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.95)';
      ctx.lineJoin = 'round';
      ctx.strokeText(line, width / 2, y);
      ctx.fillStyle = idx === lines.length - 1 ? '#FACC15' : '#FFFFFF';
      ctx.fillText(line, width / 2, y);
    } else if (style === 'card') {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(line, width / 2, y);
    } else {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(line, width / 2, y);
    }
  });

  ctx.restore();
}

export function drawFramedVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number,
  framingMode: FramingMode,
  cropXPercent: number,
  subtitleText?: string,
  subtitleStyle: SubtitleStylePreset = 'amber',
  colorPreset: string = 'none'
) {
  ctx.save();
  // Apply real-time canvas CSS filter preview for color grading
  if (colorPreset === 'vibrant') {
    ctx.filter = 'saturate(132%) contrast(112%) brightness(103%)';
  } else if (colorPreset === 'cinematic') {
    ctx.filter = 'saturate(115%) contrast(122%) brightness(96%)';
  } else if (colorPreset === 'punchy') {
    ctx.filter = 'saturate(125%) contrast(128%) brightness(102%)';
  } else if (colorPreset === 'noir') {
    ctx.filter = 'grayscale(100%) contrast(135%) brightness(95%)';
  } else {
    ctx.filter = 'none';
  }

  ctx.fillStyle = '#090A0D';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    ctx.restore();
    return;
  }

  const videoAspect = vw / vh;
  const targetAspect = canvasWidth / canvasHeight;

  if (framingMode === 'blur-fit') {
    // Draw blurred cover background first
    ctx.save();
    let bgW = canvasWidth;
    let bgH = canvasHeight;
    if (videoAspect > targetAspect) {
      bgH = canvasHeight;
      bgW = bgH * videoAspect;
    } else {
      bgW = canvasWidth;
      bgH = bgW / videoAspect;
    }
    const bgX = (canvasWidth - bgW) / 2;
    const bgY = (canvasHeight - bgH) / 2;
    ctx.filter = 'blur(22px) brightness(0.55)';
    ctx.drawImage(video, bgX - 20, bgY - 20, bgW + 40, bgH + 40);
    ctx.restore(); // restore to color grade filter

    // Re-apply color filter context for foreground
    if (colorPreset === 'vibrant') {
      ctx.filter = 'saturate(132%) contrast(112%) brightness(103%)';
    } else if (colorPreset === 'cinematic') {
      ctx.filter = 'saturate(115%) contrast(122%) brightness(96%)';
    } else if (colorPreset === 'punchy') {
      ctx.filter = 'saturate(125%) contrast(128%) brightness(102%)';
    } else if (colorPreset === 'noir') {
      ctx.filter = 'grayscale(100%) contrast(135%) brightness(95%)';
    } else {
      ctx.filter = 'none';
    }

    // Draw crisp centered foreground fitted inside canvas
    let fgW = canvasWidth;
    let fgH = canvasHeight;
    if (videoAspect > targetAspect) {
      fgW = canvasWidth;
      fgH = fgW / videoAspect;
    } else {
      fgH = canvasHeight;
      fgW = fgH * videoAspect;
    }
    const fgX = (canvasWidth - fgW) / 2;
    const fgY = (canvasHeight - fgH) / 2;
    ctx.drawImage(video, fgX, fgY, fgW, fgH);
  } else {
    // Cover crop with horizontal focus (cropXPercent 0..100)
    let sx = 0;
    let sy = 0;
    let sWidth = vw;
    let sHeight = vh;

    if (videoAspect > targetAspect) {
      sWidth = vh * targetAspect;
      const maxSx = vw - sWidth;
      sx = maxSx * (Math.max(0, Math.min(100, cropXPercent)) / 100);
    } else {
      sHeight = vw / targetAspect;
      sy = (vh - sHeight) / 2;
    }

    ctx.drawImage(video, sx, sy, sWidth, sHeight, 0, 0, canvasWidth, canvasHeight);
  }

  ctx.restore(); // restore context state before drawing subtitles without grading filter

  // Subtle bottom contrast gradient if subtitle is active
  if (subtitleText && subtitleText.trim()) {
    const grad = ctx.createLinearGradient(0, canvasHeight * 0.62, 0, canvasHeight);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, canvasHeight * 0.62, canvasWidth, canvasHeight * 0.38);

    drawSubtitleOnCanvas(ctx, canvasWidth, canvasHeight, subtitleText, subtitleStyle);
  }
}

export interface ExportClipParams {
  videoUrl: string;
  clip: ClipItem;
  aspectRatio: AspectRatioPreset;
  framingMode: FramingMode;
  subtitleStyle: SubtitleStylePreset;
  burnSubtitles: boolean;
  exportSettings: ExportSettings;
  sourceWidth?: number;
  sourceHeight?: number;
  onProgress: (percent: number) => void;
  onStage?: (stage: 'rendering' | 'converting') => void;
  signal?: AbortSignal;
}

export interface ExportClipResult {
  blob: Blob;
  url: string;
  fileName: string;
  format: ExportFormat;
  sizeBytes: number;
  encoderUsed?: string;
  fallbackNotice?: string;
}

function createResilientRecorder(
  stream: MediaStream,
  videoBps: number,
  audioBps: number
): { recorder: MediaRecorder; mimeType: string } {
  const mimeCandidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ].filter((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));

  const bitrateAttempts: { v?: number; a?: number }[] = [
    { v: videoBps, a: audioBps },
    { v: Math.min(videoBps, 8_000_000), a: 128_000 },
    {},
  ];

  for (const mime of mimeCandidates) {
    for (const br of bitrateAttempts) {
      try {
        const opts: MediaRecorderOptions = { mimeType: mime };
        if (br.v) opts.videoBitsPerSecond = br.v;
        if (br.a && mime.includes('opus')) opts.audioBitsPerSecond = br.a;
        const recorder = new MediaRecorder(stream, opts);
        return { recorder, mimeType: mime };
      } catch {
        // Try next candidate
      }
    }
  }

  return { recorder: new MediaRecorder(stream), mimeType: 'video/webm' };
}

function generateUploadId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function readErrorResponse(response: Response, fallback: string): Promise<string> {
  const text = await response.text().catch(() => '');
  if (text) {
    try {
      const json = JSON.parse(text);
      if (json?.error) return String(json.error);
    } catch {
      if (response.status === 413) {
        return 'Ukuran potongan video melebihi batas server (HTTP 413).';
      }
    }
  }
  return `${fallback} (HTTP ${response.status})`;
}

export async function exportClipToWebm(params: ExportClipParams): Promise<ExportClipResult> {
  const {
    videoUrl,
    clip,
    aspectRatio,
    framingMode,
    subtitleStyle,
    burnSubtitles,
    exportSettings,
    sourceWidth = 1920,
    sourceHeight = 1080,
    onProgress,
    onStage,
    signal,
  } = params;

  const { width, height } = getExportDimensions(
    aspectRatio,
    exportSettings.resolution,
    sourceWidth,
    sourceHeight
  );
  const { videoBps, audioBps } = getQualityBitrates(exportSettings.quality);
  const targetFps = exportSettings.fps === 60 ? 60 : 30;
  const targetFormat = exportSettings.format;

  // Capture high-bitrate intermediate WebM (balanced against speed & size)
  const captureVideoBps =
    targetFormat === 'webm'
      ? videoBps
      : exportSettings.quality === 'max'
      ? 18_000_000
      : exportSettings.quality === 'high'
      ? 14_000_000
      : 8_000_000;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak tersedia di browser ini.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const video = document.createElement('video');
  video.src = videoUrl;
  video.playsInline = true;
  if (!videoUrl.startsWith('blob:')) {
    video.crossOrigin = 'anonymous';
  }
  video.preload = 'auto';
  video.volume = 1;
  video.muted = false;

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Gagal memuat video untuk ekspor (timeout).')), 15000);
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('Terjadi masalah saat membaca file video untuk ekspor. Pastikan file video masih tersedia.'));
    };
  });

  // Seek to clip start time
  const safeStart = Math.max(0, Math.min(clip.startTime, Math.max(0, video.duration - 0.5)));
  const safeEnd = Math.min(video.duration || clip.endTime, Math.max(safeStart + 0.5, clip.endTime));

  if (Math.abs(video.currentTime - safeStart) > 0.05) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4000);
      video.onseeked = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.currentTime = safeStart;
    });
  }

  // Combine canvas video stream with isolated audio destination
  const canvasStream = canvas.captureStream(targetFps);
  const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const sourceNode = audioCtx.createMediaElementSource(video);
      const destNode = audioCtx.createMediaStreamDestination();
      sourceNode.connect(destNode);
      const audioTrack = destNode.stream.getAudioTracks()[0];
      if (audioTrack) {
        tracks.push(audioTrack);
      }
    }
  } catch {
    // Continue exporting video without audio track if browser restricts routing
  }

  const combinedStream = new MediaStream(tracks);
  const { recorder, mimeType } = createResilientRecorder(combinedStream, captureVideoBps, audioBps);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const clipDuration = Math.max(0.5, safeEnd - safeStart);

  const getActiveSubtitle = (t: number) => {
    if (!burnSubtitles) return '';
    const match = clip.subtitles.find((s) => t >= s.start && t <= s.end);
    return match ? match.text : '';
  };

  drawFramedVideoFrame(
    ctx,
    video,
    width,
    height,
    framingMode,
    clip.cropX,
    getActiveSubtitle(safeStart),
    subtitleStyle
  );

  onStage?.('rendering');

  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    let rafId = 0;
    let finished = false;
    let renderedFrames = 0;
    let stopRequested = false;

    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      video.pause();
      video.src = '';
      combinedStream.getTracks().forEach((t) => t.stop());
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
    };

    const requestStop = () => {
      if (stopRequested || finished) return;
      stopRequested = true;
      try {
        if (recorder.state === 'recording') {
          recorder.requestData();
          recorder.stop();
        }
      } catch {
        finished = true;
        cleanup();
        reject(new Error('Gagal menghentikan perekaman video.'));
      }
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanup();
      reject(new Error('Ekspor dibatalkan.'));
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error('Browser gagal merekam klip video. Coba turunkan resolusi ke 720p atau FPS ke 30.'));
    };

    recorder.onstop = () => {
      if (signal) signal.removeEventListener('abort', handleAbort);
      if (finished) return;
      finished = true;
      cleanup();
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
      if (blob.size < 200) {
        reject(new Error('Hasil rekaman kosong. Pastikan tab browser tetap terbuka selama proses ekspor.'));
        return;
      }
      resolve(blob);
    };

    const renderLoop = () => {
      if (finished || stopRequested) return;
      const now = video.currentTime;
      if (video.readyState >= 2) {
        drawFramedVideoFrame(
          ctx,
          video,
          width,
          height,
          framingMode,
          clip.cropX,
          getActiveSubtitle(now),
          subtitleStyle
        );
        renderedFrames++;
      }

      const maxPct = targetFormat === 'webm' ? 99 : 75;
      const pct = Math.min(maxPct, Math.max(1, ((now - safeStart) / clipDuration) * maxPct));
      onProgress(Math.round(pct));

      if (renderedFrames > 2 && (now >= safeEnd - 0.04 || video.ended)) {
        requestStop();
        return;
      }

      rafId = requestAnimationFrame(renderLoop);
    };

    recorder.start(250);
    video
      .play()
      .catch(async () => {
        // Retry muted if browser blocked unmuted autoplay
        video.muted = true;
        return video.play();
      })
      .then(() => {
        onProgress(1);
        rafId = requestAnimationFrame(renderLoop);
      })
      .catch((err) => {
        finished = true;
        cleanup();
        reject(new Error(`Tidak dapat memutar video untuk ekspor: ${err instanceof Error ? err.message : String(err)}`));
      });
  });

  const baseName = `${slugifyFileName(clip.title)}-${aspectRatio.replace(':', 'x')}-${width}x${height}`;

  if (targetFormat === 'webm') {
    const url = URL.createObjectURL(rawBlob);
    onProgress(100);
    return {
      blob: rawBlob,
      url,
      fileName: `${baseName}.webm`,
      format: 'webm',
      sizeBytes: rawBlob.size,
    };
  }

  // Upload recorded WebM in 4 MB chunks to bypass Cloud Run's 32 MiB single-request body limit
  onStage?.('converting');
  onProgress(76);

  const uploadId = generateUploadId();
  const chunkSize = 4 * 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(rawBlob.size / chunkSize));

  for (let i = 0; i < totalChunks; i++) {
    if (signal?.aborted) {
      throw new Error('Ekspor dibatalkan.');
    }
    const start = i * chunkSize;
    const end = Math.min(rawBlob.size, start + chunkSize);
    const slice = rawBlob.slice(start, end);

    const chunkRes = await fetch(`/api/convert-export/chunk?uploadId=${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: slice,
      signal,
    });

    if (!chunkRes.ok) {
      const msg = await readErrorResponse(chunkRes, 'Gagal mengirim potongan video ke server');
      throw new Error(msg);
    }

    const uploadPct = 76 + Math.round(((i + 1) / totalChunks) * 14);
    onProgress(Math.min(90, uploadPct));
  }

  onProgress(93);

  const finishQuery = new URLSearchParams({
    uploadId,
    format: targetFormat,
    quality: exportSettings.quality,
    fps: String(targetFps),
    fileName: baseName,
  });

  const finishRes = await fetch(`/api/convert-export/finish?${finishQuery.toString()}`, {
    method: 'POST',
    signal,
  });

  if (!finishRes.ok) {
    const msg = await readErrorResponse(
      finishRes,
      `Gagal mengonversi video ke format ${targetFormat.toUpperCase()}`
    );
    throw new Error(msg);
  }

  const convertedBlob = await finishRes.blob();
  if (convertedBlob.size < 200) {
    throw new Error(`Hasil konversi ${targetFormat.toUpperCase()} kosong.`);
  }
  const convertedUrl = URL.createObjectURL(convertedBlob);
  onProgress(100);

  return {
    blob: convertedBlob,
    url: convertedUrl,
    fileName: `${baseName}.${targetFormat}`,
    format: targetFormat,
    sizeBytes: convertedBlob.size,
  };
}

export interface ProbedSourceInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
  hasAudio: boolean;
}

export async function uploadSourceVideoChunks(
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal
): Promise<{ sourceId: string; probe: ProbedSourceInfo }> {
  const sourceId = generateUploadId();
  const chunkSize = file.size > 400 * 1024 * 1024 ? 8 * 1024 * 1024 : 4 * 1024 * 1024;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  const cancelServerUpload = () => {
    fetch(`/api/source-upload/cancel?sourceId=${encodeURIComponent(sourceId)}`, {
      method: 'POST',
    }).catch(() => {});
  };

  try {
    for (let i = 0; i < totalChunks; i++) {
      if (signal?.aborted) {
        cancelServerUpload();
        throw new Error('Ekspor dibatalkan.');
      }
      const start = i * chunkSize;
      const end = Math.min(file.size, start + chunkSize);
      const slice = file.slice(start, end);

      const qs = new URLSearchParams({
        sourceId,
        fileName: file.name || 'video.mp4',
        offset: String(start),
      });

      const res = await fetch(`/api/source-upload/chunk?${qs.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: slice,
        signal,
      });

      if (!res.ok) {
        const msg = await readErrorResponse(res, 'Gagal mengunggah video sumber ke server');
        cancelServerUpload();
        throw new Error(msg);
      }

      onProgress(Math.min(99, Math.round(((i + 1) / totalChunks) * 99)));
    }

    const completeRes = await fetch(
      `/api/source-upload/complete?sourceId=${encodeURIComponent(sourceId)}`,
      { method: 'POST', signal }
    );

    if (!completeRes.ok) {
      const msg = await readErrorResponse(completeRes, 'Gagal membaca metadata video di server');
      cancelServerUpload();
      throw new Error(msg);
    }

    const data = await completeRes.json();
    onProgress(100);
    return {
      sourceId,
      probe: data.probe as ProbedSourceInfo,
    };
  } catch (err) {
    if (signal?.aborted) {
      cancelServerUpload();
    }
    throw err;
  }
}

export interface ServerSourceInspection {
  peaks: number[];
  audioSpikes: { time: number; intensity: number }[];
  keyframes: { timestamp: number; mimeType: string; data: string; isPeak?: boolean }[];
  audioBase64: string | null;
  audioMimeType: string;
}

export async function inspectSourceOnServer(
  sourceId: string,
  duration: number,
  targetFrames = 30,
  signal?: AbortSignal
): Promise<ServerSourceInspection> {
  const res = await fetch('/api/inspect-source', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceId, duration, targetFrames }),
    signal,
  });

  if (!res.ok) {
    const msg = await readErrorResponse(res, 'Gagal memindai audio dan frame video di server');
    throw new Error(msg);
  }

  return res.json();
}

export interface DirectServerRenderParams {
  sourceId: string;
  clip: ClipItem;
  aspectRatio: AspectRatioPreset;
  framingMode: FramingMode;
  subtitleStyle: SubtitleStylePreset;
  burnSubtitles: boolean;
  exportSettings: ExportSettings;
  onProgress: (percent: number, meta?: { encoderUsed?: string; fallbackNotice?: string }) => void;
  onStage?: (stage: 'rendering') => void;
  signal?: AbortSignal;
}

export async function renderClipDirectOnServer(
  params: DirectServerRenderParams
): Promise<ExportClipResult> {
  const {
    sourceId,
    clip,
    aspectRatio,
    framingMode,
    subtitleStyle,
    burnSubtitles,
    exportSettings,
    onProgress,
    onStage,
    signal,
  } = params;

  onStage?.('rendering');
  onProgress(1);

  const startRes = await fetch('/api/render-clip/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceId,
      startTime: clip.startTime,
      endTime: clip.endTime,
      aspectRatio,
      framingMode,
      cropX: clip.cropX,
      subtitles: clip.subtitles,
      subtitleStyle,
      burnSubtitles,
      exportSettings,
      baseName: slugifyFileName(clip.title),
    }),
    signal,
  });

  if (!startRes.ok) {
    const msg = await readErrorResponse(startRes, 'Gagal memulai render klip di server');
    const err = new Error(msg) as Error & { status?: number };
    err.status = startRes.status;
    throw err;
  }

  const startData = await startRes.json();
  const jobId: string = startData.jobId;
  const fallbackName: string = startData.fileName || `klip.${exportSettings.format}`;
  let latestEncoderUsed: string | undefined = startData.encoderUsed;
  let latestFallbackNotice: string | undefined = startData.fallbackNotice;

  if (latestEncoderUsed || latestFallbackNotice) {
    onProgress(1, { encoderUsed: latestEncoderUsed, fallbackNotice: latestFallbackNotice });
  }

  const onAbort = () => {
    fetch(`/api/render-clip/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' }).catch(() => {});
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    // Poll FFmpeg progress until done
    while (true) {
      if (signal?.aborted) {
        throw new Error('Ekspor dibatalkan.');
      }

      await new Promise((r) => setTimeout(r, 450));

      const statusRes = await fetch(`/api/render-clip/status/${encodeURIComponent(jobId)}`, {
        signal,
      });

      if (!statusRes.ok) {
        const msg = await readErrorResponse(statusRes, 'Gagal membaca progres render');
        throw new Error(msg);
      }

      const st = await statusRes.json();
      if (st.encoderUsed) latestEncoderUsed = String(st.encoderUsed);
      if (st.fallbackNotice) latestFallbackNotice = String(st.fallbackNotice);
      if (typeof st.progress === 'number') {
        onProgress(Math.max(1, Math.min(99, st.progress)), {
          encoderUsed: latestEncoderUsed,
          fallbackNotice: latestFallbackNotice,
        });
      }

      if (st.status === 'done') {
        const fileRes = await fetch(`/api/render-clip/file/${encodeURIComponent(jobId)}`, {
          signal,
        });
        if (!fileRes.ok) {
          const msg = await readErrorResponse(fileRes, 'Gagal mengunduh hasil render');
          throw new Error(msg);
        }
        const blob = await fileRes.blob();
        if (blob.size < 200) {
          throw new Error('File hasil render kosong.');
        }
        const url = URL.createObjectURL(blob);
        onProgress(100, {
          encoderUsed: latestEncoderUsed,
          fallbackNotice: latestFallbackNotice,
        });
        return {
          blob,
          url,
          fileName: st.fileName || fallbackName,
          format: (st.format || exportSettings.format) as ExportFormat,
          sizeBytes: blob.size,
          encoderUsed: latestEncoderUsed,
          fallbackNotice: latestFallbackNotice,
        };
      }

      if (st.status === 'error') {
        throw new Error(st.error || 'FFmpeg gagal merender klip.');
      }

      if (st.status === 'cancelled') {
        throw new Error('Ekspor dibatalkan.');
      }
    }
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export interface StreamUrlImportResult {
  sourceId: string;
  fileName: string;
  title: string;
  platform: 'youtube' | 'twitch' | 'tiktok' | 'kick';
  probe: ProbedSourceInfo;
  bytes?: number;
}

export interface StreamUrlInfoPayload {
  platform: 'youtube' | 'twitch' | 'tiktok' | 'kick';
  normalizedUrl: string;
  title: string;
  uploader: string;
  duration: number;
  isLive: boolean;
  wasLive: boolean;
  thumbnail: string | null;
  availableHeights: number[];
  maxHeight: number | null;
}

export async function fetchStreamUrlInfo(
  url: string,
  signal?: AbortSignal
): Promise<StreamUrlInfoPayload> {
  const res = await fetch('/api/import-url/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal,
  });

  if (!res.ok) {
    const msg = await readErrorResponse(res, 'Gagal membaca informasi video dari tautan');
    throw new Error(msg);
  }

  const data = await res.json();
  if (!data?.info) {
    throw new Error('Metadata video tidak ditemukan.');
  }
  return data.info as StreamUrlInfoPayload;
}

export async function importStreamUrlToServer(params: {
  url: string;
  quality: 'source' | '1080p' | '720p' | '480p';
  startTime?: number | null;
  endTime?: number | null;
  title?: string;
  signal?: AbortSignal;
  onProgress: (info: {
    percent: number;
    status: 'downloading' | 'merging' | 'probing';
    speed?: string;
    eta?: string;
  }) => void;
}): Promise<StreamUrlImportResult> {
  const { url, quality, startTime, endTime, title, signal, onProgress } = params;

  const startRes = await fetch('/api/import-url/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, quality, startTime, endTime, title }),
    signal,
  });

  if (!startRes.ok) {
    const msg = await readErrorResponse(startRes, 'Gagal memulai pengunduhan video dari tautan');
    throw new Error(msg);
  }

  const startData = await startRes.json();
  const jobId: string = startData.jobId;
  if (!jobId) {
    throw new Error('Server tidak mengembalikan ID tugas unduhan.');
  }

  const onAbort = () => {
    fetch(`/api/import-url/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' }).catch(() => {});
  };
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    onProgress({ percent: 1, status: 'downloading' });

    while (true) {
      if (signal?.aborted) {
        throw new Error('Pengunduhan dibatalkan.');
      }

      await new Promise((r) => setTimeout(r, 650));

      const statusRes = await fetch(`/api/import-url/status/${encodeURIComponent(jobId)}`, {
        signal,
      });
      if (!statusRes.ok) {
        const msg = await readErrorResponse(statusRes, 'Gagal membaca progres unduhan video');
        throw new Error(msg);
      }

      const st = await statusRes.json();
      if (st.status === 'downloading' || st.status === 'merging' || st.status === 'probing') {
        onProgress({
          percent: Math.max(1, Math.min(99, Number(st.progress) || 1)),
          status: st.status,
          speed: st.speed,
          eta: st.eta,
        });
        continue;
      }

      if (st.status === 'done' && st.sourceId) {
        onProgress({ percent: 100, status: 'probing' });
        return {
          sourceId: String(st.sourceId),
          fileName: String(st.fileName || `${st.platform || 'live'}-vod.mp4`),
          title: String(st.title || 'Live VOD'),
          platform: st.platform,
          probe: st.probe as ProbedSourceInfo,
          bytes: typeof st.bytes === 'number' ? st.bytes : undefined,
        };
      }

      if (st.status === 'cancelled') {
        throw new Error('Pengunduhan dibatalkan.');
      }

      if (st.status === 'error') {
        throw new Error(st.error || 'Gagal mengunduh video dari tautan.');
      }
    }
  } finally {
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}


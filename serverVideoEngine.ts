import fs from 'fs';
import { spawnSync } from 'child_process';

export type EncoderPreference = 'auto' | 'nvenc' | 'amf' | 'qsv' | 'cpu';
export type ResolvedEncoderId = 'nvenc' | 'amf' | 'qsv' | 'cpu';

export interface EncoderCapability {
  id: ResolvedEncoderId;
  label: string;
  vendor: string;
  codec: string;
  available: boolean;
  reason?: string;
}

export interface VideoProbeInfo {
  width: number;
  height: number;
  fps: number;
  duration: number;
  hasAudio: boolean;
}

export interface RenderSubtitleInput {
  start: number;
  end: number;
  text: string;
}

export interface DirectRenderConfig {
  inputPath: string;
  outputPath: string;
  assPath?: string;
  startTime: number;
  endTime: number;
  aspectRatio: '9:16' | '1:1' | '16:9';
  framingMode: 'cover' | 'blur-fit';
  cropX: number;
  format: 'mp4' | 'mov' | 'mkv' | 'webm';
  resolution: 'source' | '1080p' | '720p';
  quality: 'max' | 'high' | 'balanced';
  fps: 'source' | 30 | 60;
  encoder?: EncoderPreference;
  colorPreset?: string;
  probe: VideoProbeInfo;
}

function getCompiledEncoders(): Set<string> {
  try {
    const res = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const out = new Set<string>();
    if (res.status !== 0 || !res.stdout) return out;
    for (const line of res.stdout.split('\n')) {
      const m = line.match(/^\s*V[A-Z.]{5}\s+([a-zA-Z0-9_]+)/);
      if (m?.[1]) out.add(m[1]);
    }
    return out;
  } catch {
    return new Set();
  }
}

function getVaapiDevice(): string | null {
  try {
    if (fs.existsSync('/dev/dri/renderD128')) return '/dev/dri/renderD128';
    if (fs.existsSync('/dev/dri')) {
      const entries = fs.readdirSync('/dev/dri');
      const renderNode = entries.find((e) => e.startsWith('renderD'));
      if (renderNode) return `/dev/dri/${renderNode}`;
    }
  } catch {
    // ignore
  }
  return null;
}

function testEncoderUsable(codecName: string, useVaapi = false): boolean {
  try {
    const vaapiDev = useVaapi ? getVaapiDevice() : null;
    if (useVaapi && !vaapiDev) return false;

    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
    if (useVaapi && vaapiDev) {
      args.push('-vaapi_device', vaapiDev);
    }
    args.push('-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1');
    if (useVaapi) {
      args.push('-vf', 'format=nv12,hwupload');
    } else {
      args.push('-pix_fmt', codecName.includes('qsv') ? 'nv12' : 'yuv420p');
    }
    args.push('-frames:v', '1', '-c:v', codecName, '-f', 'null', '-');

    const res = spawnSync('ffmpeg', args, { stdio: 'ignore', timeout: 6000 });
    return res.status === 0;
  } catch {
    return false;
  }
}

let cachedCapabilities: {
  capabilities: EncoderCapability[];
  resolvedCodec: Record<ResolvedEncoderId, { h264: string; vp9?: string; vaapi?: boolean }>;
  vaapiDevice: string | null;
} | null = null;

export function detectHardwareEncoders(forceRefresh = false) {
  if (cachedCapabilities && !forceRefresh) {
    return cachedCapabilities;
  }

  const compiled = getCompiledEncoders();
  const vaapiDevice = getVaapiDevice();

  // NVIDIA NVENC
  const hasNvencCompiled = compiled.has('h264_nvenc');
  const nvencOk = hasNvencCompiled && testEncoderUsable('h264_nvenc', false);

  // AMD (AMF on Windows, VAAPI on Linux)
  const hasAmfCompiled = compiled.has('h264_amf');
  const amfNativeOk = hasAmfCompiled && testEncoderUsable('h264_amf', false);
  const amfVaapiOk = !amfNativeOk && compiled.has('h264_vaapi') && Boolean(vaapiDevice) && testEncoderUsable('h264_vaapi', true);
  const amdOk = amfNativeOk || amfVaapiOk;

  // Intel (Quick Sync QSV, or VAAPI on Linux)
  const hasQsvCompiled = compiled.has('h264_qsv');
  const qsvNativeOk = hasQsvCompiled && testEncoderUsable('h264_qsv', false);
  const qsvVaapiOk = !qsvNativeOk && compiled.has('h264_vaapi') && Boolean(vaapiDevice) && testEncoderUsable('h264_vaapi', true);
  const intelOk = qsvNativeOk || qsvVaapiOk;

  const vp9VaapiOk = compiled.has('vp9_vaapi') && Boolean(vaapiDevice) && testEncoderUsable('vp9_vaapi', true);
  const vp9QsvOk = compiled.has('vp9_qsv') && testEncoderUsable('vp9_qsv', false);

  const capabilities: EncoderCapability[] = [
    {
      id: 'nvenc',
      label: 'NVIDIA NVENC',
      vendor: 'NVIDIA',
      codec: 'h264_nvenc',
      available: nvencOk,
      reason: nvencOk
        ? 'GPU NVIDIA aktif'
        : hasNvencCompiled
        ? 'Perangkat GPU NVIDIA tidak terdeteksi'
        : 'Encoder NVENC belum tersedia di FFmpeg ini',
    },
    {
      id: 'amf',
      label: amfVaapiOk ? 'AMD VAAPI' : 'AMD AMF',
      vendor: 'AMD',
      codec: amfNativeOk ? 'h264_amf' : amfVaapiOk ? 'h264_vaapi' : 'h264_amf',
      available: amdOk,
      reason: amdOk
        ? amfNativeOk
          ? 'GPU AMD AMF aktif'
          : 'GPU AMD VAAPI aktif'
        : hasAmfCompiled || compiled.has('h264_vaapi')
        ? 'Perangkat GPU AMD tidak terdeteksi'
        : 'Encoder AMF/VAAPI belum tersedia di FFmpeg ini',
    },
    {
      id: 'qsv',
      label: qsvVaapiOk ? 'Intel VAAPI' : 'Intel Quick Sync',
      vendor: 'Intel',
      codec: qsvNativeOk ? 'h264_qsv' : qsvVaapiOk ? 'h264_vaapi' : 'h264_qsv',
      available: intelOk,
      reason: intelOk
        ? qsvNativeOk
          ? 'GPU Intel Quick Sync aktif'
          : 'GPU Intel VAAPI aktif'
        : hasQsvCompiled || compiled.has('h264_vaapi')
        ? 'Perangkat GPU Intel tidak terdeteksi'
        : 'Encoder QSV/VAAPI belum tersedia di FFmpeg ini',
    },
    {
      id: 'cpu',
      label: 'CPU (x264 / VP9)',
      vendor: 'CPU',
      codec: 'libx264',
      available: true,
      reason: 'Selalu tersedia (kualitas CRF tinggi)',
    },
  ];

  cachedCapabilities = {
    capabilities,
    vaapiDevice,
    resolvedCodec: {
      nvenc: { h264: 'h264_nvenc' },
      amf: {
        h264: amfNativeOk ? 'h264_amf' : 'h264_vaapi',
        vp9: amfVaapiOk && vp9VaapiOk ? 'vp9_vaapi' : undefined,
        vaapi: amfVaapiOk,
      },
      qsv: {
        h264: qsvNativeOk ? 'h264_qsv' : 'h264_vaapi',
        vp9: qsvNativeOk && vp9QsvOk ? 'vp9_qsv' : qsvVaapiOk && vp9VaapiOk ? 'vp9_vaapi' : undefined,
        vaapi: qsvVaapiOk,
      },
      cpu: { h264: 'libx264', vp9: 'libvpx-vp9' },
    },
  };

  return cachedCapabilities;
}

export function resolveEncoderSelection(
  requested: EncoderPreference,
  format: 'mp4' | 'mov' | 'mkv' | 'webm'
): {
  resolvedId: ResolvedEncoderId;
  codecName: string;
  label: string;
  useVaapi: boolean;
  vaapiDevice: string | null;
  fallbackNotice?: string;
} {
  const info = detectHardwareEncoders(false);
  const byId = new Map(info.capabilities.map((c) => [c.id, c]));

  const supportsFormat = (id: ResolvedEncoderId): boolean => {
    const cap = byId.get(id);
    if (!cap?.available) return false;
    if (format === 'webm') {
      return Boolean(info.resolvedCodec[id].vp9);
    }
    return true;
  };

  let chosen: ResolvedEncoderId = 'cpu';
  let fallbackNotice: string | undefined;

  if (requested === 'auto') {
    const order: ResolvedEncoderId[] = ['nvenc', 'amf', 'qsv', 'cpu'];
    chosen = order.find((id) => supportsFormat(id)) ?? 'cpu';
  } else if (supportsFormat(requested)) {
    chosen = requested;
  } else {
    const reqCap = byId.get(requested);
    chosen = 'cpu';
    if (format === 'webm' && reqCap?.available) {
      fallbackNotice = `${reqCap.label} belum mendukung format WebM pada sistem ini — dialihkan ke CPU (VP9).`;
    } else if (reqCap) {
      fallbackNotice = `${reqCap.label} tidak tersedia di sistem ini — dialihkan otomatis ke CPU.`;
    }
  }

  const codecCfg = info.resolvedCodec[chosen];
  const codecName = format === 'webm' ? codecCfg.vp9 || 'libvpx-vp9' : codecCfg.h264;
  const label = chosen === 'cpu' ? (format === 'webm' ? 'CPU (VP9)' : 'CPU (libx264)') : byId.get(chosen)?.label || codecName;

  return {
    resolvedId: chosen,
    codecName,
    label,
    useVaapi: Boolean(codecCfg.vaapi) && chosen !== 'cpu',
    vaapiDevice: info.vaapiDevice,
    fallbackNotice,
  };
}

function roundEven(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? Math.max(2, r) : Math.max(2, r + 1);
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 30;
  const parts = raw.split('/').map(Number);
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    const val = parts[0] / parts[1];
    if (Number.isFinite(val) && val > 1 && val <= 240) {
      return Number(val.toFixed(2));
    }
  }
  const num = Number(raw);
  return Number.isFinite(num) && num > 1 && num <= 240 ? Number(num.toFixed(2)) : 30;
}

export function probeVideoFile(filePath: string): VideoProbeInfo {
  const fallback: VideoProbeInfo = {
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 0,
    hasAudio: true,
  };

  try {
    const res = spawnSync(
      'ffprobe',
      [
        '-v', 'error',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { encoding: 'utf8', timeout: 15000 }
    );

    if (res.status !== 0 || !res.stdout) return fallback;
    const parsed = JSON.parse(res.stdout);
    const streams: any[] = Array.isArray(parsed?.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    const rawW = Number(videoStream?.width) || 1920;
    const rawH = Number(videoStream?.height) || 1080;

    // Respect rotation metadata on mobile videos (90/270 degrees swaps width & height)
    const sideRotation = Array.isArray(videoStream?.side_data_list)
      ? Number(videoStream.side_data_list.find((d: any) => d?.rotation !== undefined)?.rotation)
      : NaN;
    const tagRotation = Number(videoStream?.tags?.rotate);
    const rotation = Number.isFinite(sideRotation)
      ? sideRotation
      : Number.isFinite(tagRotation)
      ? tagRotation
      : 0;
    const isRotated = Math.abs(Math.round(rotation)) % 180 === 90;

    const width = isRotated ? rawH : rawW;
    const height = isRotated ? rawW : rawH;
    const fps = parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate);
    const duration = Number(parsed?.format?.duration) || Number(videoStream?.duration) || 0;

    return {
      width,
      height,
      fps,
      duration,
      hasAudio: Boolean(audioStream),
    };
  } catch {
    return fallback;
  }
}

export function computeOutputDimensions(
  aspectRatio: '9:16' | '1:1' | '16:9',
  resolution: 'source' | '1080p' | '720p',
  sourceWidth: number,
  sourceHeight: number
): { width: number; height: number } {
  const sourceShort = Math.max(480, Math.min(2160, Math.min(sourceWidth, sourceHeight)));
  const baseShort =
    resolution === '720p' ? 720 : resolution === '1080p' ? 1080 : sourceShort;

  if (aspectRatio === '1:1') {
    return { width: roundEven(baseShort), height: roundEven(baseShort) };
  }
  if (aspectRatio === '16:9') {
    return { width: roundEven((baseShort * 16) / 9), height: roundEven(baseShort) };
  }
  // 9:16 vertical
  return { width: roundEven(baseShort), height: roundEven((baseShort * 16) / 9) };
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe % 1) * 100);
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .trim();
}

function wrapWordsForAss(text: string, maxCharsPerLine: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

export function buildAssSubtitleContent(
  subtitles: RenderSubtitleInput[],
  clipStart: number,
  clipEnd: number,
  outW: number,
  outH: number,
  stylePreset: string
): string {
  const fontSize = Math.max(24, Math.round(Math.min(outW, outH) * 0.056));
  const marginV = Math.round(outH * 0.13);
  const marginH = Math.round(outW * 0.08);
  const outline = Math.max(2, Math.round(fontSize * 0.085));
  const shadow = stylePreset === 'minimal' ? Math.max(2, Math.round(fontSize * 0.06)) : 1;

  // ASS colors use &HAABBGGRR (alpha 00 = opaque, FF = transparent)
  let primaryColour = '&H00FFFFFF';
  let outlineColour = '&H00000000';
  let backColour = '&H80000000';
  let borderStyle = 1;
  let finalOutline = outline;

  if (stylePreset === 'card') {
    primaryColour = '&H00FAF8F8';
    outlineColour = '&H30120E0C';
    backColour = '&H30120E0C';
    borderStyle = 3;
    finalOutline = Math.round(fontSize * 0.28);
  } else if (stylePreset === 'minimal') {
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H80000000';
    backColour = '&H60000000';
    borderStyle = 1;
    finalOutline = 1;
  } else if (stylePreset === 'amber') {
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H00000000';
    backColour = '&H80000000';
    borderStyle = 1;
    finalOutline = outline;
  }

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${outW}
PlayResY: ${outH}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans,${fontSize},${primaryColour},&H0015CCFA,${outlineColour},${backColour},1,0,0,0,100,100,0,0,${borderStyle},${finalOutline},${shadow},2,${marginH},${marginH},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const maxChars = outW / outH < 0.75 ? 20 : outW / outH > 1.3 ? 42 : 28;
  const events: string[] = [];

  for (const seg of subtitles) {
    if (!seg?.text) continue;
    const rawText = escapeAssText(String(seg.text));
    if (!rawText) continue;
    if (seg.end <= clipStart || seg.start >= clipEnd) continue;

    const relStart = Math.max(0, seg.start - clipStart);
    const relEnd = Math.max(relStart + 0.25, Math.min(clipEnd - clipStart, seg.end - clipStart));
    const lines = wrapWordsForAss(rawText, maxChars);

    let formatted = lines.join('\\N');
    if (stylePreset === 'amber' && lines.length > 0) {
      // Highlight the last line in bright amber/yellow (#FACC15 -> BGR 15CCFA)
      formatted = lines
        .map((line, i) =>
          i === lines.length - 1 ? `{\\c&H0015CCFA&}${line}{\\c&H00FFFFFF&}` : line
        )
        .join('\\N');
    }

    events.push(
      `Dialogue: 0,${formatAssTime(relStart)},${formatAssTime(relEnd)},Default,,0,0,0,,${formatted}`
    );
  }

  return header + events.join('\n') + '\n';
}

export function buildDirectRenderArgs(cfg: DirectRenderConfig): {
  args: string[];
  outWidth: number;
  outHeight: number;
  targetFps: number;
  encoderId: ResolvedEncoderId;
  encoderCodec: string;
  encoderLabel: string;
  fallbackNotice?: string;
} {
  const {
    inputPath,
    outputPath,
    assPath,
    startTime,
    endTime,
    aspectRatio,
    framingMode,
    cropX,
    format,
    resolution,
    quality,
    fps,
    encoder = 'auto',
    probe,
  } = cfg;

  const selected = resolveEncoderSelection(encoder, format);
  const safeStart = Math.max(0, startTime);
  const clipDuration = Math.max(0.5, endTime - safeStart);
  const { width: outW, height: outH } = computeOutputDimensions(
    aspectRatio,
    resolution,
    probe.width,
    probe.height
  );

  const cropXRatio = (Math.max(0, Math.min(100, cropX)) / 100).toFixed(4);
  const filters: string[] = [];

  if (framingMode === 'blur-fit') {
    const bgSmallW = Math.max(64, roundEven(outW / 4));
    const bgSmallH = Math.max(64, roundEven(outH / 4));
    filters.push(
      `[0:v]split=2[bgsrc][fgsrc]`,
      `[bgsrc]scale=${bgSmallW}:${bgSmallH}:force_original_aspect_ratio=increase,crop=${bgSmallW}:${bgSmallH},gblur=sigma=8,eq=brightness=-0.18,scale=${outW}:${outH}:flags=bilinear[bg]`,
      `[fgsrc]scale=${outW}:${outH}:force_original_aspect_ratio=decrease:flags=lanczos[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1`
    );
  } else {
    filters.push(
      `[0:v]scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${outW}:${outH}:(iw-ow)*${cropXRatio}:(ih-oh)/2,setsar=1`
    );
  }

  // Color grading filter (LUT / eq)
  let colorExpr = '';
  const cp = String(cfg.colorPreset || 'none');
  if (cp === 'vibrant') {
    colorExpr = ',eq=saturation=1.32:contrast=1.12:brightness=0.03';
  } else if (cp === 'cinematic') {
    colorExpr = ',eq=saturation=1.15:contrast=1.22:gamma=0.96:brightness=-0.02';
  } else if (cp === 'punchy') {
    colorExpr = ',eq=saturation=1.25:contrast=1.28:brightness=0.02';
  } else if (cp === 'noir') {
    colorExpr = ',eq=saturation=0.0:contrast=1.35:brightness=-0.05';
  }

  if (colorExpr) {
    filters[filters.length - 1] += colorExpr;
  }
  filters[filters.length - 1] += '[base]';

  let videoOutLabel = '[base]';
  if (assPath) {
    const escapedPath = assPath
      .replace(/\\/g, '/')
      .replace(/:/g, '\\:')
      .replace(/'/g, "'\\''");
    filters.push(`[base]ass='${escapedPath}'[subbed]`);
    videoOutLabel = '[subbed]';
  }

  if (selected.useVaapi) {
    filters.push(`${videoOutLabel}format=nv12,hwupload[vout]`);
    videoOutLabel = '[vout]';
  }

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-progress', 'pipe:1',
  ];

  if (selected.useVaapi && selected.vaapiDevice) {
    args.push('-vaapi_device', selected.vaapiDevice);
  }

  args.push(
    '-ss', safeStart.toFixed(3),
    '-i', inputPath,
    '-t', clipDuration.toFixed(3),
    '-filter_complex', filters.join(';'),
    '-map', videoOutLabel,
    '-map', '0:a:0?'
  );

  // FPS control: preserve exact source FPS when fps === 'source'
  let targetFps = probe.fps;
  if (fps === 30 || fps === 60) {
    args.push('-r', String(fps));
    targetFps = fps;
  } else {
    args.push('-vsync', 'passthrough');
  }

  const qp = quality === 'max' ? '16' : quality === 'high' ? '19' : '23';
  const audioBitrate = quality === 'max' ? '256k' : quality === 'high' ? '192k' : '160k';

  if (selected.codecName === 'h264_nvenc') {
    const nvPreset = quality === 'max' ? 'slow' : quality === 'high' ? 'medium' : 'fast';
    args.push(
      '-c:v', 'h264_nvenc',
      '-preset', nvPreset,
      '-rc', 'vbr',
      '-cq', qp,
      '-b:v', '0',
      '-pix_fmt', 'yuv420p',
      '-profile:v', 'high'
    );
  } else if (selected.codecName === 'h264_amf') {
    const amfQuality = quality === 'max' ? 'quality' : quality === 'high' ? 'balanced' : 'speed';
    args.push(
      '-c:v', 'h264_amf',
      '-quality', amfQuality,
      '-rc', 'cqp',
      '-qp_i', qp,
      '-qp_p', qp,
      '-pix_fmt', 'yuv420p'
    );
  } else if (selected.codecName === 'h264_qsv') {
    const qsvPreset = quality === 'max' ? 'slow' : quality === 'high' ? 'medium' : 'veryfast';
    args.push(
      '-c:v', 'h264_qsv',
      '-preset', qsvPreset,
      '-global_quality', qp,
      '-look_ahead', '0',
      '-pix_fmt', 'nv12'
    );
  } else if (selected.codecName === 'h264_vaapi') {
    args.push(
      '-c:v', 'h264_vaapi',
      '-qp', qp
    );
  } else if (selected.codecName === 'vp9_vaapi') {
    const vp9Qp = quality === 'max' ? '18' : quality === 'high' ? '24' : '30';
    args.push('-c:v', 'vp9_vaapi', '-qp', vp9Qp);
  } else if (selected.codecName === 'vp9_qsv') {
    const vp9Gq = quality === 'max' ? '18' : quality === 'high' ? '24' : '30';
    args.push('-c:v', 'vp9_qsv', '-global_quality', vp9Gq);
  } else if (format === 'webm') {
    const crf = quality === 'max' ? '16' : quality === 'high' ? '22' : '28';
    args.push(
      '-c:v', 'libvpx-vp9',
      '-crf', crf,
      '-b:v', '0',
      '-row-mt', '1',
      '-deadline', 'good',
      '-cpu-used', quality === 'max' ? '2' : '4',
      '-pix_fmt', 'yuv420p'
    );
  } else {
    const crf = quality === 'max' ? '15' : quality === 'high' ? '18' : '22';
    const preset = quality === 'max' ? 'fast' : quality === 'high' ? 'faster' : 'veryfast';
    args.push(
      '-c:v', 'libx264',
      '-preset', preset,
      '-crf', crf,
      '-pix_fmt', 'yuv420p',
      '-profile:v', 'high'
    );
  }

  if (format === 'webm') {
    if (probe.hasAudio) {
      args.push('-c:a', 'libopus', '-b:a', audioBitrate);
    }
  } else {
    if (probe.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', audioBitrate, '-ar', '48000');
    }
    if (format === 'mp4' || format === 'mov') {
      args.push('-movflags', '+faststart');
    }
  }

  args.push('-avoid_negative_ts', 'make_zero', outputPath);

  return {
    args,
    outWidth: outW,
    outHeight: outH,
    targetFps,
    encoderId: selected.resolvedId,
    encoderCodec: selected.codecName,
    encoderLabel: selected.label,
    fallbackNotice: selected.fallbackNotice,
  };
}

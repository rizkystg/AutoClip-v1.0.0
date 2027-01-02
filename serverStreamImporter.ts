import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, spawnSync } from 'child_process';

export type StreamPlatform = 'youtube' | 'twitch' | 'tiktok' | 'kick';

export type UrlImportQuality = 'source' | '1080p' | '720p' | '480p';

export interface StreamMediaInfo {
  platform: StreamPlatform;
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

export interface YtDlpStatus {
  available: boolean;
  cmd: string | null;
  baseArgs: string[];
  version: string | null;
}

const PLATFORM_HOST_ALLOWLIST: Record<StreamPlatform, string[]> = {
  youtube: ['youtube.com', 'youtu.be'],
  twitch: ['twitch.tv'],
  tiktok: ['tiktok.com'],
  kick: ['kick.com'],
};

const MAX_IMPORT_FILESIZE = '4G';

function matchesAllowedDomain(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  return lower === domain || lower.endsWith(`.${domain}`);
}

export function detectStreamPlatform(rawUrl: string): StreamPlatform | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  for (const [platform, domains] of Object.entries(PLATFORM_HOST_ALLOWLIST) as Array<
    [StreamPlatform, string[]]
  >) {
    if (domains.some((d) => matchesAllowedDomain(host, d))) {
      return platform;
    }
  }
  return null;
}

export function validateStreamUrl(
  rawUrl: unknown
): { ok: true; url: string; platform: StreamPlatform } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'Tautan video tidak valid.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Tempel tautan video live/VOD terlebih dahulu.' };
  }
  if (trimmed.length > 2048 || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: 'Format tautan tidak valid.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Tautan harus diawali https:// (contoh: https://www.twitch.tv/videos/...).',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Hanya tautan http/https yang didukung.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Tautan tidak boleh mengandung kredensial login.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
    return { ok: false, error: 'Alamat host tidak diizinkan.' };
  }

  const platform = detectStreamPlatform(parsed.toString());
  if (!platform) {
    return {
      ok: false,
      error: 'Platform belum didukung. Gunakan tautan dari YouTube, Twitch, TikTok, atau Kick.',
    };
  }

  // Upgrade http to https for supported public streaming platforms
  parsed.protocol = 'https:';
  return { ok: true, url: parsed.toString(), platform };
}

export function getPlatformDisplayName(platform: StreamPlatform): string {
  switch (platform) {
    case 'youtube':
      return 'YouTube';
    case 'twitch':
      return 'Twitch';
    case 'tiktok':
      return 'TikTok';
    case 'kick':
      return 'Kick';
  }
}

let cachedYtDlp: YtDlpStatus | null = null;
let cachedAt = 0;

function probeYtDlpBinary(cmd: string, baseArgs: string[]): YtDlpStatus | null {
  try {
    const res = spawnSync(cmd, [...baseArgs, '--version'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
    if (res.status === 0 && typeof res.stdout === 'string' && res.stdout.trim()) {
      return {
        available: true,
        cmd,
        baseArgs,
        version: res.stdout.trim().split('\n')[0].trim(),
      };
    }
  } catch {
    // ignore missing binary
  }
  return null;
}

export function detectYtDlp(forceRefresh = false): YtDlpStatus {
  const now = Date.now();
  if (!forceRefresh && cachedYtDlp && now - cachedAt < 30_000) {
    return cachedYtDlp;
  }

  const candidates: Array<{ cmd: string; baseArgs: string[] }> = [
    { cmd: 'yt-dlp', baseArgs: [] },
    { cmd: path.join(process.cwd(), 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'), baseArgs: [] },
    { cmd: path.join(process.cwd(), 'desktop', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'), baseArgs: [] },
    { cmd: 'python3', baseArgs: ['-m', 'yt_dlp'] },
    { cmd: 'python', baseArgs: ['-m', 'yt_dlp'] },
  ];

  for (const cand of candidates) {
    if (path.isAbsolute(cand.cmd) && !fs.existsSync(cand.cmd)) continue;
    const found = probeYtDlpBinary(cand.cmd, cand.baseArgs);
    if (found) {
      cachedYtDlp = found;
      cachedAt = now;
      return found;
    }
  }

  cachedYtDlp = { available: false, cmd: null, baseArgs: [], version: null };
  cachedAt = now;
  return cachedYtDlp;
}

function sanitizeThumbnailUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function formatYtDlpError(stderr: string, platform: StreamPlatform): string {
  const label = getPlatformDisplayName(platform);
  const raw = stderr || '';
  if (/private|members[- ]only|subscribers[- ]only|sign in to confirm|login required|cookies/i.test(raw)) {
    return `Video ${label} ini bersifat privat, khusus subscriber, atau memerlukan login sehingga tidak dapat diunduh langsung.`;
  }
  if (/not available in your country|geo[- ]?restrict|blocked/i.test(raw)) {
    return `Video ${label} ini dibatasi wilayah atau aksesnya diblokir dari lokasi server saat ini.`;
  }
  if (/video unavailable|has been removed|404|not found|does not exist/i.test(raw)) {
    return `Video atau replay live ${label} tidak ditemukan atau sudah dihapus.`;
  }
  if (/HTTP Error 403|Forbidden|cloudflare|turnstile|impersonat/i.test(raw)) {
    return `Akses ke ${label} ditolak sementara oleh proteksi platform (403). Coba gunakan aplikasi AutoClip Desktop lokal di PC dengan yt-dlp terbaru, atau unggah file MP4 hasil rekaman.`;
  }
  if (/File is larger than max-filesize|max-filesize/i.test(raw)) {
    return 'Ukuran video melebihi batas maksimum 4 GB. Gunakan fitur rentang waktu (Mulai–Selesai) untuk mengambil bagian tertentu saja.';
  }
  if (/requested format is not available/i.test(raw)) {
    return `Resolusi yang dipilih tidak tersedia untuk video ${label} ini. Coba pilih kualitas "Asli" atau "720p".`;
  }
  const cleaned = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^ERROR:/i.test(l))
    .pop();
  if (cleaned) {
    return cleaned.replace(/^ERROR:\s*/i, '').slice(0, 260);
  }
  return `Gagal mengunduh video dari ${label}. Pastikan tautan publik masih aktif dan yt-dlp versi terbaru.`;
}

export async function fetchStreamMediaInfo(
  validatedUrl: string,
  platform: StreamPlatform
): Promise<StreamMediaInfo> {
  const tool = detectYtDlp();
  if (!tool.available || !tool.cmd) {
    throw new Error('YT_DLP_MISSING');
  }

  const args = [
    ...tool.baseArgs,
    '--dump-single-json',
    '--no-download',
    '--no-playlist',
    '--no-warnings',
    '--no-config',
    '--no-exec',
    '--socket-timeout',
    '20',
    '--',
    validatedUrl,
  ];

  const { stdout, stderr, code } = await new Promise<{
    stdout: string;
    stderr: string;
    code: number | null;
  }>((resolve, reject) => {
    const proc = spawn(tool.cmd!, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill('SIGTERM');
        reject(new Error(`Waktu membaca info video ${getPlatformDisplayName(platform)} habis (timeout).`));
      }
    }, 35_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (out.length < 10 * 1024 * 1024) {
        out += chunk.toString();
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString()).slice(-4000);
    });
    proc.on('error', (e) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(e);
      }
    });
    proc.on('close', (exitCode) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ stdout: out, stderr: err, code: exitCode });
      }
    });
  });

  if (code !== 0 || !stdout.trim()) {
    throw new Error(formatYtDlpError(stderr, platform));
  }

  let data: any;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new Error(`Respon metadata dari ${getPlatformDisplayName(platform)} tidak dapat dibaca.`);
  }

  const heightsSet = new Set<number>();
  if (Array.isArray(data?.formats)) {
    for (const fmt of data.formats) {
      const h = Number(fmt?.height);
      const hasVideo = fmt?.vcodec && fmt.vcodec !== 'none';
      if (hasVideo && Number.isFinite(h) && h >= 144 && h <= 4320) {
        heightsSet.add(Math.round(h));
      }
    }
  }
  const availableHeights = Array.from(heightsSet).sort((a, b) => b - a);
  const rawDur = Number(data?.duration);
  const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;

  return {
    platform,
    normalizedUrl: validatedUrl,
    title: String(data?.title || `${getPlatformDisplayName(platform)} Stream Video`).trim().slice(0, 180),
    uploader: String(data?.uploader || data?.channel || data?.creator || getPlatformDisplayName(platform)).trim().slice(0, 80),
    duration,
    isLive: Boolean(data?.is_live),
    wasLive: Boolean(data?.was_live),
    thumbnail: sanitizeThumbnailUrl(data?.thumbnail),
    availableHeights,
    maxHeight: availableHeights[0] ?? null,
  };
}

export function buildFormatSelector(quality: UrlImportQuality): string {
  const maxH =
    quality === '480p' ? 480 : quality === '720p' ? 720 : quality === '1080p' ? 1080 : null;

  if (maxH) {
    return `bv*[ext=mp4][height<=${maxH}]+ba[ext=m4a]/bv*[height<=${maxH}]+ba/b[ext=mp4][height<=${maxH}]/b[height<=${maxH}]/b`;
  }
  return 'bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b[ext=mp4]/b';
}

export function formatSectionTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface DownloadStreamOptions {
  url: string;
  platform: StreamPlatform;
  quality: UrlImportQuality;
  outputBasePath: string;
  startTime?: number | null;
  endTime?: number | null;
  onProgress: (info: {
    percent: number;
    stage: 'downloading' | 'merging';
    speed?: string;
    eta?: string;
  }) => void;
}

export function cleanupPartialStreamFiles(outputBasePath: string): void {
  const baseDir = path.resolve(os.tmpdir());
  const resolvedBase = path.resolve(outputBasePath);
  if (!resolvedBase.startsWith(baseDir + path.sep)) return;
  const prefix = path.basename(resolvedBase);
  try {
    for (const entry of fs.readdirSync(baseDir)) {
      if (entry.startsWith(`${prefix}.`) || entry === prefix) {
        const target = path.resolve(baseDir, entry);
        if (target.startsWith(baseDir + path.sep)) {
          try {
            fs.unlinkSync(target);
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

export function spawnStreamDownload(opts: DownloadStreamOptions): {
  proc: ReturnType<typeof spawn>;
  done: Promise<string>;
} {
  const tool = detectYtDlp();
  if (!tool.available || !tool.cmd) {
    throw new Error('YT_DLP_MISSING');
  }

  const baseDir = path.resolve(os.tmpdir());
  const resolvedBase = path.resolve(opts.outputBasePath);
  if (!resolvedBase.startsWith(baseDir + path.sep)) {
    throw new Error('Lokasi file unduhan tidak valid.');
  }

  const outputTemplate = `${resolvedBase}.%(ext)s`;
  const args: string[] = [
    ...tool.baseArgs,
    '--no-playlist',
    '--no-config',
    '--no-exec',
    '--no-warnings',
    '--newline',
    '--progress',
    '--restrict-filenames',
    '--max-filesize',
    MAX_IMPORT_FILESIZE,
    '--socket-timeout',
    '30',
    '--retries',
    '3',
    '--fragment-retries',
    '5',
    '-f',
    buildFormatSelector(opts.quality),
    '--merge-output-format',
    'mp4',
    '-o',
    outputTemplate,
  ];

  // Download only a specific highlight range from long Twitch/YouTube/Kick VODs
  const hasStart = typeof opts.startTime === 'number' && Number.isFinite(opts.startTime) && opts.startTime >= 0;
  const hasEnd = typeof opts.endTime === 'number' && Number.isFinite(opts.endTime) && opts.endTime > 0;
  if (hasStart || hasEnd) {
    const startSec = hasStart ? Math.max(0, opts.startTime!) : 0;
    const endPart = hasEnd && opts.endTime! > startSec ? formatSectionTimestamp(opts.endTime!) : 'inf';
    args.push('--download-sections', `*${formatSectionTimestamp(startSec)}-${endPart}`);
    args.push('--force-keyframes-at-cuts');
  }

  args.push('--', opts.url);

  const proc = spawn(tool.cmd, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });

  let stdoutBuf = '';
  let stderrTail = '';
  let lastPercent = 1;
  let detectedFile: string | null = null;

  const parseLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    // Example: [download]  42.3% of   123.45MiB at   4.50MiB/s ETA 00:15
    const pctMatch = trimmed.match(/\[download\]\s+(\d+(?:\.\d+)?)%/i);
    if (pctMatch) {
      const pct = Math.max(1, Math.min(94, Math.round(Number(pctMatch[1]) * 0.94)));
      if (pct >= lastPercent) lastPercent = pct;
      const speedMatch = trimmed.match(/\bat\s+([^\s]+\/s)/i);
      const etaMatch = trimmed.match(/\bETA\s+(\d+:\d+(?::\d+)?)/i);
      opts.onProgress({
        percent: lastPercent,
        stage: 'downloading',
        speed: speedMatch?.[1],
        eta: etaMatch?.[1],
      });
      return;
    }

    if (/^\[Merger\]/i.test(trimmed) || /Merging formats into/i.test(trimmed)) {
      opts.onProgress({ percent: 95, stage: 'merging' });
      const mergeMatch = trimmed.match(/Merging formats into\s+"([^"]+)"/i);
      if (mergeMatch?.[1]) {
        const candidate = path.resolve(mergeMatch[1]);
        if (candidate.startsWith(baseDir + path.sep)) {
          detectedFile = candidate;
        }
      }
      return;
    }

    const destMatch = trimmed.match(/^\[download\]\s+Destination:\s+(.+)$/i);
    if (destMatch?.[1]) {
      const candidate = path.resolve(destMatch[1].trim());
      if (candidate.startsWith(baseDir + path.sep)) {
        detectedFile = candidate;
      }
    }
  };

  proc.stdout.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? '';
    for (const line of lines) {
      parseLine(line);
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString();
    stderrTail = (stderrTail + text).slice(-4000);
    // FFmpeg section downloads sometimes report progress on stderr
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      parseLine(line);
    }
  });

  const done = new Promise<string>((resolve, reject) => {
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (stdoutBuf.trim()) parseLine(stdoutBuf);

      if (code !== 0) {
        reject(new Error(formatYtDlpError(stderrTail, opts.platform)));
        return;
      }

      const expectedMp4 = `${resolvedBase}.mp4`;
      const possibleFiles = [
        expectedMp4,
        ...(detectedFile ? [detectedFile] : []),
        `${resolvedBase}.mkv`,
        `${resolvedBase}.webm`,
        `${resolvedBase}.mov`,
      ];

      const found = possibleFiles.find((p) => {
        const r = path.resolve(p);
        return r.startsWith(baseDir + path.sep) && fs.existsSync(r);
      });

      if (!found) {
        reject(new Error('File hasil unduhan tidak ditemukan di penyimpanan sementara server.'));
        return;
      }

      resolve(found);
    });
  });

  return { proc, done };
}

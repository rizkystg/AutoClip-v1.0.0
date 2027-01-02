import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  buildAssSubtitleContent,
  buildDirectRenderArgs,
  detectHardwareEncoders,
  probeVideoFile,
  type EncoderPreference,
  type VideoProbeInfo,
} from './serverVideoEngine.ts';
import { buildStandaloneZipBuffer } from './serverZip.ts';
import { inspectVideoAudioAndFrames } from './serverAudioScanner.ts';
import {
  cleanupPartialStreamFiles,
  detectYtDlp,
  fetchStreamMediaInfo,
  getPlatformDisplayName,
  spawnStreamDownload,
  validateStreamUrl,
  type StreamPlatform,
  type UrlImportQuality,
} from './serverStreamImporter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function getCurrentAppVersion(): string {
  const fromEnv = (process.env.AUTOCLIP_VERSION || '').trim().replace(/^v/i, '');
  if (fromEnv) return fromEnv;
  try {
    const candidates = [
      path.join(__dirname, 'desktop', 'package.json'),
      path.join(__dirname, '..', 'package.json'),
      path.join(__dirname, 'package.json'),
    ];
    for (const cfgPath of candidates) {
      if (!fs.existsSync(cfgPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim().replace(/^v/i, '');
      }
    }
  } catch {
    // use default
  }
  return '1.0.0';
}

// Shared server-side Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const clipResponseSchema = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'Ringkasan singkat isi video dalam 1-2 kalimat.',
    },
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Judul klip pendek yang kuat, spesifik, maksimal 8 kata.',
          },
          hook: {
            type: 'string',
            description: 'Kalimat pembuka 3 detik pertama yang membuat penonton berhenti scroll.',
          },
          startTime: {
            type: 'number',
            description: 'Waktu mulai klip dalam detik (angka >= 0).',
          },
          endTime: {
            type: 'number',
            description: 'Waktu selesai klip dalam detik (harus lebih besar dari startTime).',
          },
          viralScore: {
            type: 'number',
            description: 'Skor potensi retensi dan daya tarik klip dari 60 sampai 99.',
          },
          category: {
            type: 'string',
            description: 'Kategori momen, misalnya Insight, Cerita, Opini, Tips, atau Lucu.',
          },
          reason: {
            type: 'string',
            description: 'Alasan singkat mengapa segmen ini menarik dijadikan klip pendek.',
          },
          suggestedCaption: {
            type: 'string',
            description: 'Caption siap unggah untuk TikTok/Reels/Shorts.',
          },
          hashtags: {
            type: 'array',
            items: { type: 'string' },
            description: '3 sampai 5 tagar relevan tanpa spasi.',
          },
          subtitles: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                start: { type: 'number', description: 'Waktu mulai baris subtitle (detik absolut pada video).' },
                end: { type: 'number', description: 'Waktu selesai baris subtitle (detik absolut pada video).' },
                text: { type: 'string', description: 'Teks subtitle pendek 4-8 kata per baris.' },
              },
              required: ['start', 'end', 'text'],
            },
          },
        },
        required: [
          'title',
          'hook',
          'startTime',
          'endTime',
          'viralScore',
          'category',
          'reason',
          'suggestedCaption',
          'hashtags',
          'subtitles',
        ],
      },
    },
  },
  required: ['summary', 'clips'],
};

const refineResponseSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hook: { type: 'string' },
    suggestedCaption: { type: 'string' },
    hashtags: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['title', 'hook', 'suggestedCaption', 'hashtags'],
};

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (/\b401\b|UNAUTHENTICATED|API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 401,
      message:
        'API Key Gemini ditolak (401). Pastikan GEMINI_API_KEY di file .env sudah diisi dengan kunci aktif dari Google AI Studio (bukan MY_GEMINI_API_KEY), lalu tutup dan buka ulang aplikasi.',
    };
  }
  if (/RESOURCE_EXHAUSTED|quota|429/i.test(raw)) {
    return {
      status: 429,
      message: 'Kuota API sedang penuh (429). Tunggu beberapa saat atau gunakan kunci API dengan kuota lebih tinggi di Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: raw || 'Terjadi gangguan saat memproses video dengan Gemini.',
  };
}

function getDurationRangeText(target: string): string {
  if (target === 'fast') {
    return 'padat dan cepat (8 hingga 20 detik per klip: langsung masuk 2-3 detik sebelum aksi puncak/kill/fail dan potong segera setelah reaksi selesai, hindari jeda jalan/lobby)';
  }
  if (target === 'dynamic') {
    return 'bervariasi secara dinamis mengikuti ritme momen (8–20 detik untuk kill cepat/reaksi/fail, 22–40 detik untuk clutch/teamfight/alur utuh, sesekali 42–58 detik jika ketegangan terus berlanjut)';
  }
  if (target === '15-30') return '15 hingga 30 detik';
  if (target === '60-90') return '60 hingga 90 detik';
  return '30 hingga 60 detik';
}

function getLanguageInstruction(language: string): string {
  if (language === 'en') return 'Tulis judul, hook, alasan, caption, dan subtitle dalam Bahasa Inggris.';
  if (language === 'source') return 'Ikuti bahasa asli dari audio/transkrip video.';
  return 'Tulis judul, hook, alasan, caption, tagar, dan subtitle dalam Bahasa Indonesia yang natural dan ringkas.';
}

function sanitizeClips(rawClips: unknown[], duration: number) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 60;
  return rawClips
    .map((item: any, idx: number) => {
      const startRaw = Number(item?.startTime);
      const endRaw = Number(item?.endTime);
      let start = Number.isFinite(startRaw) ? Math.max(0, Math.min(startRaw, safeDuration - 2)) : 0;
      let end = Number.isFinite(endRaw) ? Math.max(start + 2, Math.min(endRaw, safeDuration)) : Math.min(start + 25, safeDuration);

      if (safeDuration <= 5) {
        start = 0;
        end = safeDuration;
      }

      const rawSubs = Array.isArray(item?.subtitles) ? item.subtitles : [];
      const subtitles = rawSubs
        .map((sub: any, sIdx: number) => {
          const sStart = Number(sub?.start);
          const sEnd = Number(sub?.end);
          const text = String(sub?.text ?? '').trim();
          if (!text) return null;
          const clampedStart = Number.isFinite(sStart) ? Math.max(start, Math.min(sStart, end - 0.3)) : start + sIdx * 2;
          const clampedEnd = Number.isFinite(sEnd) ? Math.max(clampedStart + 0.4, Math.min(sEnd, end)) : Math.min(clampedStart + 2.5, end);
          return {
            id: `sub-${idx}-${sIdx}-${Date.now()}`,
            start: Number(clampedStart.toFixed(2)),
            end: Number(clampedEnd.toFixed(2)),
            text,
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => a.start - b.start);

      const hashtags = Array.isArray(item?.hashtags)
        ? item.hashtags
            .map((h: any) => String(h).trim())
            .filter(Boolean)
            .map((h: string) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
            .slice(0, 6)
        : [];

      const rawScore = Number(item?.viralScore);
      const viralScore = Number.isFinite(rawScore) ? Math.max(1, Math.min(99, Math.round(rawScore))) : 80;

      return {
        id: `clip-${idx + 1}-${Date.now()}`,
        title: String(item?.title || `Klip ${idx + 1}`).trim(),
        hook: String(item?.hook || '').trim(),
        startTime: Number(start.toFixed(1)),
        endTime: Number(end.toFixed(1)),
        viralScore,
        category: String(item?.category || 'Sorotan').trim(),
        reason: String(item?.reason || '').trim(),
        suggestedCaption: String(item?.suggestedCaption || '').trim(),
        hashtags,
        subtitles,
        selected: idx < 5,
        cropX: 50,
      };
    })
    .sort((a, b) => b.viralScore - a.viralScore);
}

function deduplicateOverlappingClips<T extends { startTime: number; endTime: number }>(
  clips: T[],
  maxCount: number,
  excludeRanges: Array<{ startTime: number; endTime: number }> = []
): T[] {
  const overlapsExisting = (cand: { startTime: number; endTime: number }, list: Array<{ startTime: number; endTime: number }>, threshold: number) => {
    const candLen = Math.max(0.5, cand.endTime - cand.startTime);
    return list.some((k) => {
      const kLen = Math.max(0.5, k.endTime - k.startTime);
      const overlap = Math.max(0, Math.min(cand.endTime, k.endTime) - Math.max(cand.startTime, k.startTime));
      const minLen = Math.min(candLen, kLen);
      return overlap / minLen > threshold;
    });
  };

  const validCandidates = clips.filter((c) => !overlapsExisting(c, excludeRanges, 0.35));

  const kept: T[] = [];
  const deferred: T[] = [];
  for (const cand of validCandidates) {
    if (kept.length >= maxCount) break;
    const tooClose = kept.some((k) => Math.abs(k.startTime - cand.startTime) < 3 && Math.abs(k.endTime - cand.endTime) < 3);
    if (!tooClose && !overlapsExisting(cand, kept, 0.42)) {
      kept.push(cand);
    } else {
      deferred.push(cand);
    }
  }

  // Second pass: if strict non-overlap fell short of maxCount, allow slightly closer adjacent cuts
  if (kept.length < maxCount) {
    for (const cand of deferred) {
      if (kept.length >= maxCount) break;
      const identical = kept.some((k) => Math.abs(k.startTime - cand.startTime) < 4);
      if (!identical && !overlapsExisting(cand, kept, 0.68)) {
        kept.push(cand);
      }
    }
  }

  return kept.map((c, idx) => ({ ...c, selected: idx < Math.min(8, maxCount) }));
}

const FORMAT_ALLOWLIST = new Set(['mp4', 'mov', 'mkv', 'webm']);
const QUALITY_ALLOWLIST = new Set(['max', 'high', 'balanced']);

function checkFfmpegAvailable(): boolean {
  try {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return res.status === 0;
  } catch {
    return false;
  }
}

const ffmpegAvailable = checkFfmpegAvailable();

function getFormatContentType(format: string): string {
  switch (format) {
    case 'mp4':
      return 'video/mp4';
    case 'mov':
      return 'video/quicktime';
    case 'mkv':
      return 'video/x-matroska';
    default:
      return 'video/webm';
  }
}

function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  format: string,
  quality: string,
  fps: number
): string[] {
  const safeFps = fps === 60 ? 60 : 30;

  if (format === 'webm') {
    const crf = quality === 'max' ? '18' : quality === 'high' ? '23' : '28';
    return [
      '-y',
      '-fflags', '+genpts',
      '-err_detect', 'ignore_err',
      '-i', inputPath,
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-vsync', 'cfr',
      '-r', String(safeFps),
      '-c:v', 'libvpx-vp9',
      '-crf', crf,
      '-b:v', '0',
      '-row-mt', '1',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'libopus',
      '-b:a', '192k',
      outputPath,
    ];
  }

  // H.264 + AAC for mp4, mov, mkv (highest compatibility and sharp output)
  const crf = quality === 'max' ? '16' : quality === 'high' ? '18' : '22';
  const preset = quality === 'max' ? 'fast' : quality === 'high' ? 'faster' : 'veryfast';
  const audioBitrate = quality === 'max' ? '256k' : quality === 'high' ? '192k' : '160k';

  const args = [
    '-y',
    '-fflags', '+genpts',
    '-err_detect', 'ignore_err',
    '-i', inputPath,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-vsync', 'cfr',
    '-r', String(safeFps),
    '-c:v', 'libx264',
    '-preset', preset,
    '-crf', crf,
    '-pix_fmt', 'yuv420p',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:a', 'aac',
    '-b:a', audioBitrate,
    '-ar', '48000',
  ];

  if (format === 'mp4' || format === 'mov') {
    args.push('-movflags', '+faststart');
  }

  args.push(outputPath);
  return args;
}

function safeUnlink(filePath: string) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function sanitizeUploadId(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(s)) return null;
  return s;
}

const activeChunkUploads = new Map<string, { path: string; createdAt: number; bytes: number }>();

interface StoredSource {
  path: string;
  ext: string;
  createdAt: number;
  bytes: number;
  probe?: VideoProbeInfo;
}

interface RenderJob {
  id: string;
  status: 'rendering' | 'done' | 'error' | 'cancelled';
  progress: number;
  outputPath: string;
  assPath?: string;
  fileName: string;
  format: 'mp4' | 'mov' | 'mkv' | 'webm';
  encoderUsed?: string;
  encoderCodec?: string;
  fallbackNotice?: string;
  sizeBytes?: number;
  error?: string;
  createdAt: number;
  proc?: ReturnType<typeof spawn>;
}

interface UrlImportJob {
  id: string;
  sourceId: string;
  outputBasePath: string;
  platform: StreamPlatform;
  title: string;
  sourceUrl: string;
  status: 'downloading' | 'merging' | 'probing' | 'done' | 'error' | 'cancelled';
  progress: number;
  speed?: string;
  eta?: string;
  fileName?: string;
  probe?: VideoProbeInfo;
  bytes?: number;
  error?: string;
  createdAt: number;
  proc?: ReturnType<typeof spawn>;
}

const storedSources = new Map<string, StoredSource>();
const renderJobs = new Map<string, RenderJob>();
const urlImportJobs = new Map<string, UrlImportJob>();

function cleanupStaleUploads() {
  const now = Date.now();
  for (const [id, info] of activeChunkUploads.entries()) {
    if (now - info.createdAt > 15 * 60 * 1000) {
      safeUnlink(info.path);
      activeChunkUploads.delete(id);
    }
  }
  for (const [id, src] of storedSources.entries()) {
    if (now - src.createdAt > 2 * 60 * 60 * 1000) {
      safeUnlink(src.path);
      storedSources.delete(id);
    }
  }
  for (const [id, job] of renderJobs.entries()) {
    if (now - job.createdAt > 30 * 60 * 1000 && job.status !== 'rendering') {
      safeUnlink(job.outputPath);
      if (job.assPath) safeUnlink(job.assPath);
      renderJobs.delete(id);
    }
  }
  for (const [id, job] of urlImportJobs.entries()) {
    if (now - job.createdAt > 30 * 60 * 1000 && job.status !== 'downloading' && job.status !== 'merging' && job.status !== 'probing') {
      if (job.status !== 'done') {
        cleanupPartialStreamFiles(job.outputBasePath);
      }
      urlImportJobs.delete(id);
    }
  }
}

function getSafeVideoExt(rawName: unknown): string {
  const ext = path.extname(String(rawName || '')).toLowerCase();
  if (['.mp4', '.mov', '.webm', '.mkv', '.m4v'].includes(ext)) return ext;
  return '.mp4';
}

async function runFfmpegAndSend(
  inputPath: string,
  outputPath: string,
  format: string,
  quality: string,
  fps: number,
  rawFileName: string,
  res: Response
) {
  const ffmpegArgs = buildFfmpegArgs(inputPath, outputPath, format, quality, fps);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', ffmpegArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrTail = '';

    proc.stderr.on('data', (d: Buffer) => {
      stderrTail = (stderrTail + d.toString()).slice(-1800);
    });

    // Listen on `res` close (NOT `req` close, which fires right after request body finishes in Node 20+)
    const onClientAbort = () => {
      if (!res.writableEnded && proc.exitCode === null) {
        proc.kill('SIGTERM');
      }
    };
    res.on('close', onClientAbort);

    proc.on('error', (err) => {
      res.off('close', onClientAbort);
      reject(err);
    });

    proc.on('close', (code) => {
      res.off('close', onClientAbort);
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve();
      } else {
        reject(new Error(stderrTail.trim() || `Konversi FFmpeg gagal (kode ${code}).`));
      }
    });
  });

  const stat = fs.statSync(outputPath);
  const outputName = `${rawFileName}.${format}`;

  res.setHeader('Content-Type', getFormatContentType(format));
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', `attachment; filename="${outputName}"`);
  res.setHeader('X-Export-Filename', outputName);

  await new Promise<void>((resolve, reject) => {
    const readStream = fs.createReadStream(outputPath);
    readStream.pipe(res);
    readStream.on('end', () => resolve());
    readStream.on('error', reject);
  });
}

async function startServer() {
  const app = express();

  // Chunked binary upload endpoint (bypasses Cloud Run 32 MiB single-request body limit)
  app.post('/api/convert-export/chunk', async (req: Request, res: Response) => {
    cleanupStaleUploads();
    if (!ffmpegAvailable) {
      res.status(501).json({
        error: 'Konversi format lanjutan (FFmpeg) belum tersedia di server ini. Gunakan format WebM.',
      });
      return;
    }

    const uploadId = sanitizeUploadId(req.query.uploadId);
    if (!uploadId) {
      res.status(400).json({ error: 'ID unggahan tidak valid.' });
      return;
    }

    const existing = activeChunkUploads.get(uploadId);
    const inputPath = existing?.path ?? path.join(os.tmpdir(), `klip-chunk-${uploadId}.webm`);
    let chunkBytes = 0;
    const maxTotalBytes = 400 * 1024 * 1024;
    const currentTotal = existing?.bytes ?? 0;

    try {
      await new Promise<void>((resolve, reject) => {
        const writeStream = fs.createWriteStream(inputPath, { flags: existing ? 'a' : 'w' });
        req.on('data', (chunk: Buffer) => {
          chunkBytes += chunk.length;
          if (currentTotal + chunkBytes > maxTotalBytes) {
            writeStream.destroy();
            req.destroy();
            reject(new Error('Ukuran rekaman sementara melebihi batas 400 MB.'));
          }
        });
        req.pipe(writeStream);
        writeStream.on('finish', () => resolve());
        writeStream.on('error', reject);
        req.on('error', reject);
      });

      activeChunkUploads.set(uploadId, {
        path: inputPath,
        createdAt: Date.now(),
        bytes: currentTotal + chunkBytes,
      });

      res.json({ ok: true, bytes: currentTotal + chunkBytes });
    } catch (err) {
      console.error('[convert-export/chunk]', err);
      safeUnlink(inputPath);
      activeChunkUploads.delete(uploadId);
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengirim potongan video ke server.',
        });
      }
    }
  });

  app.post('/api/convert-export/finish', async (req: Request, res: Response) => {
    if (!ffmpegAvailable) {
      res.status(501).json({
        error: 'Konversi format lanjutan (FFmpeg) belum tersedia di server ini. Gunakan format WebM.',
      });
      return;
    }

    const uploadId = sanitizeUploadId(req.query.uploadId);
    if (!uploadId) {
      res.status(400).json({ error: 'ID unggahan tidak valid.' });
      return;
    }

    const entry = activeChunkUploads.get(uploadId);
    if (!entry || !fs.existsSync(entry.path)) {
      res.status(404).json({ error: 'Data sementara video tidak ditemukan. Silakan ekspor ulang.' });
      return;
    }

    const formatRaw = String(req.query.format || 'mp4').toLowerCase();
    const qualityRaw = String(req.query.quality || 'high').toLowerCase();
    const fpsRaw = Number(req.query.fps) === 60 ? 60 : 30;
    const rawFileName =
      String(req.query.fileName || 'klip').replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 64) || 'klip';

    const format = FORMAT_ALLOWLIST.has(formatRaw) ? formatRaw : 'mp4';
    const quality = QUALITY_ALLOWLIST.has(qualityRaw) ? qualityRaw : 'high';
    const outputPath = path.join(os.tmpdir(), `klip-out-${uploadId}.${format}`);

    try {
      await runFfmpegAndSend(entry.path, outputPath, format, quality, fpsRaw, rawFileName, res);
    } catch (err) {
      console.error('[convert-export/finish]', err);
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengonversi format video.',
        });
      }
    } finally {
      safeUnlink(entry.path);
      safeUnlink(outputPath);
      activeChunkUploads.delete(uploadId);
    }
  });

  // Streaming single-request binary endpoint (for small clips / direct API callers)
  app.post('/api/convert-export', async (req: Request, res: Response) => {
    if (!ffmpegAvailable) {
      res.status(501).json({
        error: 'Konversi format lanjutan (FFmpeg) belum tersedia di server ini. Gunakan format WebM.',
      });
      return;
    }

    const formatRaw = String(req.query.format || 'mp4').toLowerCase();
    const qualityRaw = String(req.query.quality || 'high').toLowerCase();
    const fpsRaw = Number(req.query.fps) === 60 ? 60 : 30;
    const rawFileName =
      String(req.query.fileName || 'klip').replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 64) || 'klip';

    const format = FORMAT_ALLOWLIST.has(formatRaw) ? formatRaw : 'mp4';
    const quality = QUALITY_ALLOWLIST.has(qualityRaw) ? qualityRaw : 'high';

    const id = crypto.randomBytes(8).toString('hex');
    const tmpDir = os.tmpdir();
    const inputPath = path.join(tmpDir, `klip-in-${id}.webm`);
    const outputPath = path.join(tmpDir, `klip-out-${id}.${format}`);
    const maxBytes = 350 * 1024 * 1024;

    let receivedBytes = 0;
    let aborted = false;

    try {
      await new Promise<void>((resolve, reject) => {
        const writeStream = fs.createWriteStream(inputPath);
        req.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > maxBytes) {
            aborted = true;
            writeStream.destroy();
            req.destroy();
            reject(new Error('Ukuran rekaman sementara melebihi batas 350 MB.'));
          }
        });
        req.pipe(writeStream);
        writeStream.on('finish', () => resolve());
        writeStream.on('error', reject);
        req.on('error', reject);
      });

      if (aborted || receivedBytes < 100) {
        if (!res.headersSent) {
          res.status(400).json({ error: 'Data video tidak lengkap untuk dikonversi.' });
        }
        return;
      }

      await runFfmpegAndSend(inputPath, outputPath, format, quality, fpsRaw, rawFileName, res);
    } catch (err) {
      console.error('[convert-export]', err);
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengonversi format video.',
        });
      }
    } finally {
      safeUnlink(inputPath);
      safeUnlink(outputPath);
    }
  });

  // Direct source video chunk upload (uploaded once, reused across all clip exports!)
  app.post('/api/source-upload/chunk', async (req: Request, res: Response) => {
    cleanupStaleUploads();
    if (!ffmpegAvailable) {
      res.status(501).json({ error: 'FFmpeg tidak tersedia di server.' });
      return;
    }

    const sourceId = sanitizeUploadId(req.query.sourceId);
    if (!sourceId) {
      res.status(400).json({ error: 'sourceId tidak valid.' });
      return;
    }

    const existing = storedSources.get(sourceId);
    const ext = existing?.ext ?? getSafeVideoExt(req.query.fileName);
    const filePath = existing?.path ?? path.join(os.tmpdir(), `klip-src-${sourceId}${ext}`);
    const currentTotal = existing?.bytes ?? 0;
    const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : currentTotal;
    const writeOffset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : currentTotal;
    const maxSourceBytes = 10 * 1024 * 1024 * 1024; // 10 GB guard
    const maxChunkBytes = 24 * 1024 * 1024; // 24 MB per-chunk guard

    // Reject before writing if already beyond limit or disk space is critically low
    if (writeOffset >= maxSourceBytes) {
      safeUnlink(filePath);
      storedSources.delete(sourceId);
      res.status(413).json({
        error: 'Ukuran video sumber melebihi batas maksimum 10 GB.',
      });
      return;
    }

    try {
      const statFs = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number } }).statfsSync;
      if (typeof statFs === 'function') {
        const info = statFs(os.tmpdir());
        const freeBytes = info.bavail * info.bsize;
        if (freeBytes < 256 * 1024 * 1024) {
          safeUnlink(filePath);
          storedSources.delete(sourceId);
          res.status(507).json({
            error: 'Ruang penyimpanan sementara server hampir penuh. Coba hapus file lama atau gunakan resolusi/durasi lebih kecil.',
          });
          return;
        }
      }
    } catch {
      // Skip free-space check if unsupported by platform
    }

    let chunkBytes = 0;
    let limitStatus = 0;
    let limitMessage = '';

    try {
      await new Promise<void>((resolve, reject) => {
        const fileExists = fs.existsSync(filePath);
        const writeStream = fileExists && writeOffset < currentTotal
          ? fs.createWriteStream(filePath, { flags: 'r+', start: writeOffset })
          : fs.createWriteStream(filePath, { flags: fileExists ? 'a' : 'w' });

        req.on('data', (chunk: Buffer) => {
          chunkBytes += chunk.length;
          if (chunkBytes > maxChunkBytes) {
            limitStatus = 413;
            limitMessage = 'Ukuran satu potongan unggahan terlalu besar.';
            req.unpipe(writeStream);
            writeStream.destroy();
            req.resume();
            reject(new Error(limitMessage));
          } else if (writeOffset + chunkBytes > maxSourceBytes) {
            limitStatus = 413;
            limitMessage = 'Ukuran video sumber melebihi batas maksimum 10 GB.';
            req.unpipe(writeStream);
            writeStream.destroy();
            req.resume();
            reject(new Error(limitMessage));
          }
        });
        req.pipe(writeStream);
        writeStream.on('finish', () => resolve());
        writeStream.on('error', reject);
        req.on('error', reject);
      });

      const nextTotal = Math.max(currentTotal, writeOffset + chunkBytes);
      storedSources.set(sourceId, {
        path: filePath,
        ext,
        createdAt: Date.now(),
        bytes: nextTotal,
      });

      res.json({ ok: true, sourceId, bytes: nextTotal });
    } catch (err) {
      safeUnlink(filePath);
      storedSources.delete(sourceId);
      if (limitStatus > 0) {
        if (!res.headersSent) {
          res.status(limitStatus).json({ error: limitMessage });
        }
        return;
      }
      console.error('[source-upload/chunk]', err);
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Gagal mengunggah potongan video sumber.',
        });
      }
    }
  });

  app.post('/api/source-upload/cancel', (req: Request, res: Response) => {
    const sourceId = sanitizeUploadId(req.query.sourceId);
    if (sourceId) {
      const existing = storedSources.get(sourceId);
      if (existing) {
        safeUnlink(existing.path);
        storedSources.delete(sourceId);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/source-upload/complete', (req: Request, res: Response) => {
    const sourceId = sanitizeUploadId(req.query.sourceId);
    if (!sourceId) {
      res.status(400).json({ error: 'sourceId tidak valid.' });
      return;
    }

    const src = storedSources.get(sourceId);
    if (!src || !fs.existsSync(src.path)) {
      res.status(404).json({ error: 'File video sumber tidak ditemukan di server.' });
      return;
    }

    const probe = probeVideoFile(src.path);
    src.probe = probe;
    src.createdAt = Date.now();

    res.json({ ok: true, sourceId, probe });
  });

  // Stream a stored source video (e.g., downloaded live VOD) with HTTP Range support
  app.get('/api/source-file/:sourceId', (req: Request, res: Response) => {
    const sourceId = sanitizeUploadId(req.params.sourceId);
    if (!sourceId) {
      res.status(400).json({ error: 'sourceId tidak valid.' });
      return;
    }

    const src = storedSources.get(sourceId);
    if (!src || !fs.existsSync(src.path)) {
      res.status(404).json({ error: 'File video sumber tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }

    const baseDir = path.resolve(os.tmpdir());
    const resolvedPath = path.resolve(src.path);
    if (!resolvedPath.startsWith(baseDir + path.sep)) {
      res.status(403).json({ error: 'Akses file ditolak.' });
      return;
    }

    src.createdAt = Date.now();
    const stat = fs.statSync(resolvedPath);
    const totalSize = stat.size;
    const extKey = src.ext.replace(/^\./, '').toLowerCase();
    const contentType = getFormatContentType(extKey || 'mp4');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Type', contentType);
      const stream = fs.createReadStream(resolvedPath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    res.setHeader('Content-Type', contentType);
    const stream = fs.createReadStream(resolvedPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  });

  app.use(express.json({ limit: '60mb' }));

  // Start direct single-pass FFmpeg clip render job (native 60fps & full original quality!)
  app.post('/api/render-clip/start', (req: Request, res: Response) => {
    cleanupStaleUploads();
    if (!ffmpegAvailable) {
      res.status(501).json({ error: 'FFmpeg tidak tersedia di server.' });
      return;
    }

    const {
      sourceId,
      startTime,
      endTime,
      aspectRatio = '9:16',
      framingMode = 'blur-fit',
      cropX = 50,
      subtitles = [],
      subtitleStyle = 'amber',
      burnSubtitles = true,
      exportSettings = {},
      baseName = 'klip',
    } = req.body ?? {};

    const safeSourceId = sanitizeUploadId(sourceId);
    if (!safeSourceId) {
      res.status(400).json({ error: 'sourceId tidak valid.' });
      return;
    }

    const src = storedSources.get(safeSourceId);
    if (!src || !fs.existsSync(src.path)) {
      res.status(404).json({ error: 'Sumber video belum diunggah atau telah kedaluwarsa.' });
      return;
    }

    const probe = src.probe ?? probeVideoFile(src.path);
    src.probe = probe;
    src.createdAt = Date.now();

    const rawFormat = String(exportSettings.format || 'mp4').toLowerCase();
    const format = (['mp4', 'mov', 'mkv', 'webm'].includes(rawFormat)
      ? rawFormat
      : 'mp4') as 'mp4' | 'mov' | 'mkv' | 'webm';
    const rawRes = String(exportSettings.resolution || 'source');
    const resolution = (['source', '1080p', '720p'].includes(rawRes)
      ? rawRes
      : 'source') as 'source' | '1080p' | '720p';
    const rawQuality = String(exportSettings.quality || 'high');
    const quality = (['max', 'high', 'balanced'].includes(rawQuality)
      ? rawQuality
      : 'high') as 'max' | 'high' | 'balanced';
    const rawFps = exportSettings.fps;
    const fps: 'source' | 30 | 60 = rawFps === 60 ? 60 : rawFps === 30 ? 30 : 'source';
    const rawEncoder = String(exportSettings.encoder || 'auto').toLowerCase();
    const encoder: EncoderPreference = (['auto', 'nvenc', 'amf', 'qsv', 'cpu'].includes(rawEncoder)
      ? rawEncoder
      : 'auto') as EncoderPreference;

    const safeAspect = (['9:16', '1:1', '16:9'].includes(aspectRatio)
      ? aspectRatio
      : '9:16') as '9:16' | '1:1' | '16:9';
    const safeFraming = framingMode === 'cover' ? 'cover' : 'blur-fit';

    const safeStart = Math.max(0, Number(startTime) || 0);
    const maxDur = probe.duration > 0 ? probe.duration : safeStart + 600;
    const safeEnd = Math.min(maxDur, Math.max(safeStart + 0.5, Number(endTime) || safeStart + 10));
    const clipDurSec = Math.max(0.5, safeEnd - safeStart);

    const jobId = crypto.randomBytes(10).toString('hex');
    const safeBase =
      String(baseName || 'klip').replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 64) || 'klip';
    const outputPath = path.join(os.tmpdir(), `klip-render-${jobId}.${format}`);

    const activeSubs = Array.isArray(subtitles)
      ? subtitles.filter((s: any) => s && s.end > safeStart && s.start < safeEnd && String(s.text || '').trim())
      : [];

    const rawColor = String(exportSettings.colorPreset || 'none').toLowerCase();
    const colorPreset = ['none', 'vibrant', 'cinematic', 'punchy', 'noir'].includes(rawColor)
      ? rawColor
      : 'none';

    // Pre-calculate output dimensions for ASS vector subtitles
    const prelimArgs = buildDirectRenderArgs({
      inputPath: src.path,
      outputPath,
      startTime: safeStart,
      endTime: safeEnd,
      aspectRatio: safeAspect,
      framingMode: safeFraming,
      cropX: Number(cropX) || 50,
      format,
      resolution,
      quality,
      fps,
      encoder,
      colorPreset,
      probe,
    });

    let assPath: string | undefined;
    if (burnSubtitles && activeSubs.length > 0) {
      assPath = path.join(os.tmpdir(), `klip-sub-${jobId}.ass`);
      const assContent = buildAssSubtitleContent(
        activeSubs,
        safeStart,
        safeEnd,
        prelimArgs.outWidth,
        prelimArgs.outHeight,
        String(subtitleStyle || 'amber')
      );
      fs.writeFileSync(assPath, assContent, 'utf8');
    }

    const renderPlan = buildDirectRenderArgs({
      inputPath: src.path,
      outputPath,
      assPath,
      startTime: safeStart,
      endTime: safeEnd,
      aspectRatio: safeAspect,
      framingMode: safeFraming,
      cropX: Number(cropX) || 50,
      format,
      resolution,
      quality,
      fps,
      encoder,
      colorPreset,
      probe,
    });

    const { outWidth, outHeight, targetFps } = renderPlan;
    const finalFileName = `${safeBase}-${safeAspect.replace(':', 'x')}-${outWidth}x${outHeight}.${format}`;

    const job: RenderJob = {
      id: jobId,
      status: 'rendering',
      progress: 1,
      outputPath,
      assPath,
      fileName: finalFileName,
      format,
      encoderUsed: renderPlan.encoderLabel,
      encoderCodec: renderPlan.encoderCodec,
      fallbackNotice: renderPlan.fallbackNotice,
      createdAt: Date.now(),
    };
    renderJobs.set(jobId, job);

    const totalUs = clipDurSec * 1_000_000;

    const launchFfmpegPass = (plan: ReturnType<typeof buildDirectRenderArgs>, allowCpuRetry: boolean) => {
      const proc = spawn('ffmpeg', plan.args, { stdio: ['ignore', 'pipe', 'pipe'] });
      job.proc = proc;

      let stderrTail = '';
      let stdoutBuf = '';

      proc.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString();
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('out_time_us=')) {
            const val = Number(trimmed.slice('out_time_us='.length));
            if (Number.isFinite(val) && val >= 0) {
              job.progress = Math.max(1, Math.min(98, Math.round((val / totalUs) * 98)));
            }
          } else if (trimmed.startsWith('out_time_ms=')) {
            const val = Number(trimmed.slice('out_time_ms='.length));
            if (Number.isFinite(val) && val >= 0) {
              job.progress = Math.max(1, Math.min(98, Math.round((val / totalUs) * 98)));
            }
          } else if (trimmed === 'progress=end') {
            job.progress = 99;
          }
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-1800);
      });

      proc.on('error', (err) => {
        if (job.status === 'cancelled') return;
        if (allowCpuRetry && plan.encoderId !== 'cpu') {
          safeUnlink(outputPath);
          const cpuPlan = buildDirectRenderArgs({
            inputPath: src.path,
            outputPath,
            assPath,
            startTime: safeStart,
            endTime: safeEnd,
            aspectRatio: safeAspect,
            framingMode: safeFraming,
            cropX: Number(cropX) || 50,
            format,
            resolution,
            quality,
            fps,
            encoder: 'cpu',
            probe,
          });
          job.progress = 1;
          job.encoderUsed = cpuPlan.encoderLabel;
          job.encoderCodec = cpuPlan.encoderCodec;
          job.fallbackNotice = `${plan.encoderLabel} gagal dijalankan saat render — otomatis dialihkan ke ${cpuPlan.encoderLabel}.`;
          launchFfmpegPass(cpuPlan, false);
          return;
        }
        job.status = 'error';
        job.error = err.message;
        if (assPath) safeUnlink(assPath);
        safeUnlink(outputPath);
      });

      proc.on('close', (code) => {
        job.proc = undefined;
        if (job.status === 'cancelled') {
          if (assPath) safeUnlink(assPath);
          safeUnlink(outputPath);
          return;
        }
        if (code === 0 && fs.existsSync(outputPath)) {
          if (assPath) safeUnlink(assPath);
          const st = fs.statSync(outputPath);
          job.status = 'done';
          job.progress = 100;
          job.sizeBytes = st.size;
          return;
        }
        if (allowCpuRetry && plan.encoderId !== 'cpu') {
          safeUnlink(outputPath);
          const cpuPlan = buildDirectRenderArgs({
            inputPath: src.path,
            outputPath,
            assPath,
            startTime: safeStart,
            endTime: safeEnd,
            aspectRatio: safeAspect,
            framingMode: safeFraming,
            cropX: Number(cropX) || 50,
            format,
            resolution,
            quality,
            fps,
            encoder: 'cpu',
            probe,
          });
          job.progress = 1;
          job.encoderUsed = cpuPlan.encoderLabel;
          job.encoderCodec = cpuPlan.encoderCodec;
          job.fallbackNotice = `${plan.encoderLabel} mengalami kendala driver saat render — otomatis dialihkan ke ${cpuPlan.encoderLabel}.`;
          launchFfmpegPass(cpuPlan, false);
          return;
        }
        if (assPath) safeUnlink(assPath);
        job.status = 'error';
        job.error = stderrTail.trim() || `FFmpeg gagal merender klip (kode ${code}).`;
        safeUnlink(outputPath);
      });
    };

    launchFfmpegPass(renderPlan, renderPlan.encoderId !== 'cpu');

    res.json({
      ok: true,
      jobId,
      fileName: finalFileName,
      outWidth,
      outHeight,
      targetFps,
      encoderUsed: job.encoderUsed,
      encoderCodec: job.encoderCodec,
      fallbackNotice: job.fallbackNotice,
    });
  });

  app.get('/api/render-clip/status/:jobId', (req: Request, res: Response) => {
    const job = renderJobs.get(String(req.params.jobId || ''));
    if (!job) {
      res.status(404).json({ error: 'Status render tidak ditemukan.' });
      return;
    }
    res.json({
      status: job.status,
      progress: job.progress,
      fileName: job.fileName,
      format: job.format,
      encoderUsed: job.encoderUsed,
      encoderCodec: job.encoderCodec,
      fallbackNotice: job.fallbackNotice,
      sizeBytes: job.sizeBytes,
      error: job.error,
    });
  });

  app.get('/api/render-clip/file/:jobId', async (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const job = renderJobs.get(jobId);
    if (!job || job.status !== 'done' || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'File hasil render tidak ditemukan.' });
      return;
    }

    const stat = fs.statSync(job.outputPath);
    res.setHeader('Content-Type', getFormatContentType(job.format));
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${job.fileName}"`);

    const readStream = fs.createReadStream(job.outputPath);
    readStream.pipe(res);
    readStream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    res.on('finish', () => {
      safeUnlink(job.outputPath);
      renderJobs.delete(jobId);
    });
  });

  app.post('/api/render-clip/cancel/:jobId', (req: Request, res: Response) => {
    const job = renderJobs.get(String(req.params.jobId || ''));
    if (job) {
      job.status = 'cancelled';
      if (job.proc && job.proc.exitCode === null) {
        job.proc.kill('SIGTERM');
      }
      safeUnlink(job.outputPath);
      if (job.assPath) safeUnlink(job.assPath);
    }
    res.json({ ok: true });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, version: getCurrentAppVersion() });
  });

  app.get('/api/download-standalone', (_req: Request, res: Response) => {
    try {
      const ver = getCurrentAppVersion();
      const zipBuf = buildStandaloneZipBuffer(__dirname, `AutoClip-v${ver}`);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Content-Disposition', `attachment; filename="AutoClip-v${ver}-Standalone-PC.zip"`);
      res.send(zipBuf);
    } catch (err) {
      console.error('[download-standalone]', err);
      res.status(500).json({ error: 'Gagal membuat paket ZIP standalone.' });
    }
  });

  app.get('/api/download-setup-exe', async (_req: Request, res: Response) => {
    let owner = 'rizkystg';
    let repo = 'AutoClip';
    try {
      const candidates = [
        path.join(__dirname, 'desktop', 'package.json'),
        path.join(__dirname, '..', 'package.json'),
      ];
      for (const cfgPath of candidates) {
        if (!fs.existsSync(cfgPath)) continue;
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const pub = parsed?.build?.publish?.[0];
        if (pub?.owner && pub?.repo && pub.owner !== 'GANTI_USERNAME_GITHUB') {
          owner = String(pub.owner);
          repo = String(pub.repo);
          break;
        }
      }
    } catch {
      // use defaults
    }

    const fallbackUrl = `https://github.com/${owner}/${repo}/releases/latest`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'AutoClip',
        },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (ghRes.ok) {
        const release = (await ghRes.json()) as {
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };
        const assets = Array.isArray(release.assets) ? release.assets : [];
        const setupAsset =
          assets.find((a) => typeof a.name === 'string' && /setup.*\.exe$/i.test(a.name)) ||
          assets.find((a) => typeof a.name === 'string' && /\.exe$/i.test(a.name));
        if (setupAsset?.browser_download_url) {
          res.redirect(302, setupAsset.browser_download_url);
          return;
        }
      }
    } catch {
      // fall through to releases page
    }

    res.redirect(302, fallbackUrl);
  });

  app.get('/api/latest-release-info', async (_req: Request, res: Response) => {
    let owner = 'rizkystg';
    let repo = 'AutoClip';
    const currentVersion = getCurrentAppVersion();
    try {
      const candidates = [
        path.join(__dirname, 'desktop', 'package.json'),
        path.join(__dirname, '..', 'package.json'),
      ];
      for (const cfgPath of candidates) {
        if (!fs.existsSync(cfgPath)) continue;
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        const pub = parsed?.build?.publish?.[0];
        if (pub?.owner && pub?.repo && pub.owner !== 'GANTI_USERNAME_GITHUB') {
          owner = String(pub.owner);
          repo = String(pub.repo);
          break;
        }
      }
    } catch {
      // use defaults
    }

    const parseVer = (raw: string): [number, number, number] | null => {
      const m = raw.trim().match(/(\d+)\.(\d+)\.(\d+)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    const isNewer = (latest: string, current: string): boolean => {
      const a = parseVer(latest);
      const b = parseVer(current);
      if (!a || !b) return false;
      for (let i = 0; i < 3; i++) {
        if (a[i] > b[i]) return true;
        if (a[i] < b[i]) return false;
      }
      return false;
    };

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const ghRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'AutoClip',
        },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));

      if (ghRes.status === 404) {
        res.json({
          currentVersion,
          latestVersion: currentVersion,
          hasUpdate: false,
          hasInstaller: false,
          hasLatestYml: false,
          releaseUrl: `https://github.com/${owner}/${repo}/releases`,
        });
        return;
      }

      if (!ghRes.ok) {
        res.status(502).json({ error: `Gagal menghubungi GitHub (HTTP ${ghRes.status}).` });
        return;
      }

      const release = (await ghRes.json()) as {
        tag_name?: string;
        name?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const setupAsset =
        assets.find((a) => typeof a.name === 'string' && /setup.*\.exe$/i.test(a.name)) ||
        assets.find((a) => typeof a.name === 'string' && /\.exe$/i.test(a.name));
      const hasLatestYml = assets.some(
        (a) => typeof a.name === 'string' && a.name.toLowerCase() === 'latest.yml'
      );

      const candidateVerText = `${setupAsset?.name || ''} ${release.tag_name || ''} ${release.name || ''}`;
      const parsedLatest = parseVer(candidateVerText);
      const latestVersion = parsedLatest ? parsedLatest.join('.') : currentVersion;
      const hasUpdate = isNewer(latestVersion, currentVersion);

      res.json({
        currentVersion,
        latestVersion,
        hasUpdate,
        hasInstaller: Boolean(setupAsset?.browser_download_url),
        hasLatestYml,
        tagName: release.tag_name || '',
        releaseUrl: release.html_url || `https://github.com/${owner}/${repo}/releases/latest`,
        downloadUrl: setupAsset?.browser_download_url || '/api/download-setup-exe',
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Gagal memeriksa pembaruan dari GitHub.',
      });
    }
  });

  app.get('/api/export-capabilities', (req: Request, res: Response) => {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const encoders = ffmpegAvailable ? detectHardwareEncoders(refresh).capabilities : [];
    const ytdlp = detectYtDlp(refresh);
    res.json({
      ffmpeg: ffmpegAvailable,
      formats: ffmpegAvailable ? ['mp4', 'mov', 'mkv', 'webm'] : ['webm'],
      encoders,
      urlImport: {
        available: ytdlp.available && ffmpegAvailable,
        ytDlpAvailable: ytdlp.available,
        ytDlpVersion: ytdlp.version,
        platforms: ['youtube', 'twitch', 'tiktok', 'kick'],
      },
    });
  });

  // Inspect live/VOD metadata from YouTube, Twitch, TikTok, or Kick
  app.post('/api/import-url/info', async (req: Request, res: Response) => {
    const checked = validateStreamUrl(req.body?.url);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }

    const ytdlp = detectYtDlp();
    if (!ytdlp.available) {
      res.status(501).json({
        error:
          'Fitur unduh langsung tautan YouTube/Twitch/TikTok/Kick membutuhkan yt-dlp di PC atau server. Pasang dengan perintah "winget install yt-dlp.yt-dlp" di Windows (atau "brew install yt-dlp" di Mac), lalu jalankan ulang AutoClip — atau unggah file rekaman MP4/MKV langsung.',
        code: 'YT_DLP_MISSING',
      });
      return;
    }

    try {
      const info = await fetchStreamMediaInfo(checked.url, checked.platform);
      res.json({ ok: true, info });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw === 'YT_DLP_MISSING') {
        res.status(501).json({
          error:
            'yt-dlp belum terpasang. Pasang yt-dlp untuk mengunduh tautan live/VOD secara langsung.',
          code: 'YT_DLP_MISSING',
        });
        return;
      }
      res.status(422).json({ error: raw });
    }
  });

  // Start background download job from YouTube, Twitch, TikTok, or Kick
  app.post('/api/import-url/start', (req: Request, res: Response) => {
    cleanupStaleUploads();
    const checked = validateStreamUrl(req.body?.url);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }

    if (!ffmpegAvailable) {
      res.status(501).json({ error: 'FFmpeg tidak tersedia di server untuk memproses video tautan.' });
      return;
    }

    const ytdlp = detectYtDlp();
    if (!ytdlp.available) {
      res.status(501).json({
        error:
          'yt-dlp belum terpasang di server ini. Jalankan AutoClip Desktop di PC dengan yt-dlp terpasang (winget install yt-dlp.yt-dlp) atau unggah file video secara langsung.',
        code: 'YT_DLP_MISSING',
      });
      return;
    }

    try {
      const statFs = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number } }).statfsSync;
      if (typeof statFs === 'function') {
        const info = statFs(os.tmpdir());
        if (info.bavail * info.bsize < 256 * 1024 * 1024) {
          res.status(507).json({
            error: 'Ruang penyimpanan sementara hampir penuh. Hapus file lama atau pilih rentang waktu lebih pendek.',
          });
          return;
        }
      }
    } catch {
      // ignore on platforms without statfsSync
    }

    const rawQuality = String(req.body?.quality || '720p').toLowerCase();
    const quality: UrlImportQuality = (['source', '1080p', '720p', '480p'].includes(rawQuality)
      ? rawQuality
      : '720p') as UrlImportQuality;

    const rawStart = req.body?.startTime;
    const rawEnd = req.body?.endTime;
    const startTime =
      rawStart !== null && rawStart !== undefined && rawStart !== '' && Number.isFinite(Number(rawStart))
        ? Math.max(0, Number(rawStart))
        : null;
    const endTime =
      rawEnd !== null && rawEnd !== undefined && rawEnd !== '' && Number.isFinite(Number(rawEnd))
        ? Math.max(0, Number(rawEnd))
        : null;

    if (startTime !== null && endTime !== null && endTime > 0 && endTime <= startTime) {
      res.status(400).json({ error: 'Waktu selesai harus lebih besar daripada waktu mulai.' });
      return;
    }

    const jobId = crypto.randomBytes(10).toString('hex');
    const sourceId = crypto.randomBytes(12).toString('hex');
    const outputBasePath = path.join(os.tmpdir(), `klip-src-${sourceId}`);
    const rawTitle = String(req.body?.title || `${getPlatformDisplayName(checked.platform)} Live VOD`).trim().slice(0, 140);

    const job: UrlImportJob = {
      id: jobId,
      sourceId,
      outputBasePath,
      platform: checked.platform,
      title: rawTitle || `${getPlatformDisplayName(checked.platform)} Stream`,
      sourceUrl: checked.url,
      status: 'downloading',
      progress: 1,
      createdAt: Date.now(),
    };
    urlImportJobs.set(jobId, job);

    try {
      const { proc, done } = spawnStreamDownload({
        url: checked.url,
        platform: checked.platform,
        quality,
        outputBasePath,
        startTime,
        endTime,
        onProgress: (info) => {
          if (job.status === 'cancelled') return;
          job.status = info.stage;
          job.progress = info.percent;
          if (info.speed) job.speed = info.speed;
          if (info.eta) job.eta = info.eta;
        },
      });
      job.proc = proc;

      done
        .then((downloadedPath) => {
          if (job.status === 'cancelled') {
            safeUnlink(downloadedPath);
            cleanupPartialStreamFiles(outputBasePath);
            return;
          }

          job.status = 'probing';
          job.progress = 97;

          const stat = fs.statSync(downloadedPath);
          const ext = getSafeVideoExt(downloadedPath);
          const probe = probeVideoFile(downloadedPath);

          if (!probe.duration || probe.duration < 1) {
            safeUnlink(downloadedPath);
            cleanupPartialStreamFiles(outputBasePath);
            job.status = 'error';
            job.error = 'Video yang diunduh kosong atau durasinya tidak terbaca.';
            return;
          }

          const safeSlug =
            job.title
              .replace(/[^a-zA-Z0-9 _-]/g, '')
              .trim()
              .replace(/\s+/g, '-')
              .slice(0, 64) || `${job.platform}-vod`;
          const finalFileName = `${safeSlug}${ext}`;

          storedSources.set(sourceId, {
            path: downloadedPath,
            ext,
            createdAt: Date.now(),
            bytes: stat.size,
            probe,
          });

          job.fileName = finalFileName;
          job.probe = probe;
          job.bytes = stat.size;
          job.progress = 100;
          job.status = 'done';
        })
        .catch((err) => {
          if (job.status === 'cancelled') return;
          cleanupPartialStreamFiles(outputBasePath);
          job.status = 'error';
          job.error = err instanceof Error ? err.message : 'Gagal mengunduh video dari tautan.';
        });
    } catch (err) {
      cleanupPartialStreamFiles(outputBasePath);
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Gagal memulai pengunduhan video.';
      res.status(500).json({ error: job.error });
      return;
    }

    res.json({
      ok: true,
      jobId,
      sourceId,
      platform: checked.platform,
    });
  });

  app.get('/api/import-url/status/:jobId', (req: Request, res: Response) => {
    const job = urlImportJobs.get(String(req.params.jobId || ''));
    if (!job) {
      res.status(404).json({ error: 'Status unduhan tidak ditemukan.' });
      return;
    }
    res.json({
      status: job.status,
      progress: job.progress,
      speed: job.speed,
      eta: job.eta,
      sourceId: job.status === 'done' ? job.sourceId : undefined,
      fileName: job.fileName,
      title: job.title,
      platform: job.platform,
      probe: job.probe,
      bytes: job.bytes,
      error: job.error,
    });
  });

  app.post('/api/import-url/cancel/:jobId', (req: Request, res: Response) => {
    const job = urlImportJobs.get(String(req.params.jobId || ''));
    if (job) {
      job.status = 'cancelled';
      if (job.proc && job.proc.exitCode === null) {
        job.proc.kill('SIGTERM');
      }
      cleanupPartialStreamFiles(job.outputBasePath);
      const stored = storedSources.get(job.sourceId);
      if (stored) {
        safeUnlink(stored.path);
        storedSources.delete(job.sourceId);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/inspect-source', async (req: Request, res: Response) => {
    if (!ffmpegAvailable) {
      res.status(501).json({ error: 'FFmpeg tidak tersedia di server.' });
      return;
    }

    const sourceId = sanitizeUploadId(req.body?.sourceId);
    if (!sourceId) {
      res.status(400).json({ error: 'sourceId tidak valid.' });
      return;
    }

    const src = storedSources.get(sourceId);
    if (!src || !fs.existsSync(src.path)) {
      res.status(404).json({ error: 'File video sumber tidak ditemukan di server.' });
      return;
    }

    src.createdAt = Date.now();
    const probedDur = src.probe?.duration && src.probe.duration > 0 ? src.probe.duration : Number(req.body?.duration) || 60;
    const targetFrames = Math.max(12, Math.min(34, Number(req.body?.targetFrames) || 30));

    try {
      const inspected = await inspectVideoAudioAndFrames(src.path, probedDur, targetFrames);
      res.json(inspected);
    } catch (err) {
      console.error('[inspect-source]', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal memindai audio dan cuplikan video.',
      });
    }
  });

  app.post('/api/analyze-clips', async (req: Request, res: Response) => {
    try {
      const activeKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!activeKey || activeKey === 'MY_GEMINI_API_KEY') {
        res.status(401).json({
          error:
            'GEMINI_API_KEY belum diisi atau masih berisi placeholder MY_GEMINI_API_KEY di file .env. Simpan kunci aktif lalu buka ulang aplikasi.',
        });
        return;
      }

      const {
        duration = 60,
        fileName = 'video.mp4',
        audioBase64,
        audioMimeType = 'audio/wav',
        keyframes = [],
        audioSpikes = [],
        excludeRanges = [],
        transcript = '',
        options = {},
      } = req.body ?? {};

      const durationSec = Number(duration);
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        res.status(400).json({ error: 'Durasi video tidak valid.' });
        return;
      }

      const hasAudio = typeof audioBase64 === 'string' && audioBase64.length > 100;
      const hasFrames = Array.isArray(keyframes) && keyframes.length > 0;
      const hasTranscript = typeof transcript === 'string' && transcript.trim().length > 10;

      if (!hasAudio && !hasFrames && !hasTranscript) {
        res.status(400).json({
          error: 'Tidak ada data audio, cuplikan gambar, maupun transkrip yang dapat dianalisis.',
        });
        return;
      }

      const maxClips = Math.max(1, Math.min(35, Number(options.maxClips) || 15));
      const candidateGoal = Math.min(42, maxClips + Math.max(4, Math.ceil(maxClips * 0.35)));
      const contentPreset = String(options.contentPreset || 'gaming');
      const durationTarget = String(options.durationTarget || 'dynamic');
      const language = String(options.language || 'id');
      const focusPrompt = String(options.focusPrompt || '').trim();

      const sanitizedSpikes = Array.isArray(audioSpikes)
        ? audioSpikes
            .map((s: any) => ({
              time: Number(s?.time),
              intensity: Number(s?.intensity) || 70,
            }))
            .filter((s) => Number.isFinite(s.time) && s.time >= 0 && s.time <= durationSec)
            .slice(0, 35)
        : [];

      const sanitizedExcludes = Array.isArray(excludeRanges)
        ? excludeRanges
            .map((r: any) => ({
              startTime: Number(r?.startTime),
              endTime: Number(r?.endTime),
            }))
            .filter((r) => Number.isFinite(r.startTime) && Number.isFinite(r.endTime) && r.endTime > r.startTime)
        : [];

      const inputBlocks: any[] = [];

      if (hasAudio) {
        inputBlocks.push({
          type: 'audio',
          mime_type: audioMimeType,
          data: audioBase64,
        });
      }

      if (hasFrames) {
        const limitedFrames = keyframes.slice(0, 34);
        const frameLabels: string[] = [];
        for (const frame of limitedFrames) {
          if (frame?.data && frame?.mimeType) {
            const tsLabel = `${Number(frame.timestamp || 0).toFixed(1)}s${frame.isPeak ? ' [LONJAKAN AUDIO]' : ''}`;
            frameLabels.push(tsLabel);
            inputBlocks.push({
              type: 'image',
              mime_type: frame.mimeType,
              data: frame.data,
            });
          }
        }
        if (frameLabels.length > 0) {
          inputBlocks.push({
            type: 'text',
            text: `Urutan timestamp gambar cuplikan layar video di atas: ${frameLabels.join(', ')}. Amati dengan teliti tampilan game/HUD/kill feed/aksi visual/reaksi webcam/teks layar pada setiap timestamp.`,
          });
        }
      }

      const spikeSummaryText =
        sanitizedSpikes.length > 0
          ? `PETA LONJAKAN AUDIO TERDETEKSI (titik keramaian suara / teriakan / tembakan / tawa di video): ${sanitizedSpikes
              .map((s) => `${s.time.toFixed(1)}s (intensitas ${s.intensity}%)`)
              .join(', ')}. Gunakan titik-titik lonjakan audio ini sebagai acuan utama untuk menemukan aksi klimaks dan memotong tepat 2-4 detik sebelumnya hingga reaksi selesai!`
          : '';

      const excludeText =
        sanitizedExcludes.length > 0
          ? `HINDARI RENTANG WAKTU YANG SUDAH DIPOTONG SEBELUMNYA: ${sanitizedExcludes
              .map((r) => `${r.startTime.toFixed(1)}s-${r.endTime.toFixed(1)}s`)
              .join(', ')}. WAJIB cari momen BARU di luar rentang waktu tersebut.`
          : '';

      const gamingInstruction =
        contentPreset === 'gaming'
          ? [
              `MODE STREAMING GAME AKTIF — ATURAN CUT KETAT:`,
              `- Potong AGRESIF dan PADAT: jangan mulai terlalu awal saat masih jalan kaki, looting sepi, atau diam di lobby. Mulai klip 2-4 detik tepat sebelum aksi/ketegangan terjadi, dan tutup klip 2-4 detik setelah hasil/reaksi streamer tuntas.`,
              `- Jika ada momen panjang dengan jeda bosan di tengah, pecah menjadi potongan-potongan pendek yang padat aksi (misalnya 10-25 detik per cut) daripada satu klip panjang yang hambar.`,
              `- Prioritaskan: kill beruntun / multi-kill / ace / wipe, clutch 1vX / HP kritis, fail / blunder lucu, jumpscare / panik / rage, boss fight, comeback skor, serta reaksi webcam/suara pecah.`,
            ].join('\n')
          : `Sesuaikan potongan klip dengan kejadian visual nyata, puncak argumen/cerita, atau reaksi penting dari video.`;

      const promptParts = [
        `Analisis konten video "${fileName}" dengan total durasi ${durationSec.toFixed(1)} detik (0 hingga ${durationSec.toFixed(1)} detik).`,
        `Kembalikan ${candidateGoal} kandidat klip terbaik agar setelah penyaringan tetap tersedia minimal ${maxClips} klip yang BERBEDA, PADAT, TIDAK MONOTON, dan tersebar merata dari awal, tengah, hingga akhir video (hindari potongan yang bertumpuk atau berulang).`,
        durationSec < 25
          ? `Karena video berdurasi pendek (${durationSec.toFixed(1)} detik), sesuaikan durasi tiap klip secara proporsional tanpa melebihi total durasi video.`
          : `Durasi tiap klip sebaiknya ${getDurationRangeText(durationTarget)} dan tidak melebihi batas total durasi ${durationSec.toFixed(1)} detik.`,
        focusPrompt
          ? `PRIORITAS UTAMA — ARAHAN MOMEN DARI PENGGUNA (WAJIB DIIKUTI KETAT): "${focusPrompt}". Setiap klip yang dipilih harus benar-benar relevan dengan arahan ini. Di kolom "reason", jelaskan secara spesifik mengapa momen tersebut sesuai dengan arahan dan apa yang terlihat di layar game/video.`
          : '',
        gamingInstruction,
        spikeSummaryText,
        excludeText,
        `WAJIB VARIATIF & TIDAK MONOTON:`,
        `- Variasikan kategori antar klip (misalnya: Clutch, Eliminasi, Mekanik, Reaksi, Fail/Lucu, Strategi, Momen Tegang, Komedi, Highlight, Comeback). Jangan semua klip berkategori sama.`,
        `- Variasikan gaya judul dan gaya kalimat hook 3 detik pertama (jangan mengulang pola kalimat pembuka yang sama).`,
        `Untuk setiap klip, sertakan potongan subtitle sinkron (start & end dalam detik absolut pada video asli) dengan teks pendek 4-8 kata per baris agar mudah dibaca di layar vertikal. Jika audio game minim dialog, buat callout/narasi subtitle singkat sesuai aksi layar yang nyata.`,
        getLanguageInstruction(language),
        hasTranscript ? `\nTranskrip / Naskah dari pengguna:\n${transcript.trim()}` : '',
        !hasAudio && !hasTranscript
          ? `Gunakan urutan gambar cuplikan layar game, titik lonjakan audio, dan timestamp secara teliti untuk menentukan potongan momen terbaik dan buat subtitle callout singkat yang relevan.`
          : '',
      ].filter(Boolean);

      inputBlocks.push({
        type: 'text',
        text: promptParts.join('\n'),
      });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Anda adalah editor highlight livestream gaming dan konten pendek vertikal profesional. Anda selalu membaca peta lonjakan audio, tampilan layar game (HUD, kill feed, clutch, HP kritis, boss fight, fail visual, ekspresi webcam), dan audio secara bersamaan. Aturan mutlak: (1) patuhi arahan momen pengguna sebagai prioritas #1, (2) untuk streaming game, potong ketat tepat sebelum aksi pecah tanpa membuang durasi pada jalan/looting sepi, (3) hasil klip harus penuh jumlahnya, tersebar di seluruh durasi video, tanpa tumpang tindih berlebihan, dengan kategori, panjang durasi, judul, dan hook yang beragam, (4) seluruh nilai startTime, endTime, subtitle.start, dan subtitle.end harus berada di rentang 0 sampai durasi total video.',
        input: inputBlocks,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: clipResponseSchema,
        },
        generation_config: {
          thinking_level: 'medium',
        },
        store: false,
      });

      const outputText = interaction.output_text?.trim();
      if (!outputText) {
        res.status(502).json({
          error: 'Model tidak mengembalikan hasil analisis. Silakan coba kembali.',
        });
        return;
      }

      const parsed = JSON.parse(outputText);
      const rawSanitized = sanitizeClips(Array.isArray(parsed?.clips) ? parsed.clips : [], durationSec);
      const clips = deduplicateOverlappingClips(rawSanitized, maxClips, sanitizedExcludes);

      if (clips.length === 0) {
        res.status(502).json({
          error: 'Tidak ada momen klip baru yang terdeteksi dari video tersebut.',
        });
        return;
      }

      res.json({
        summary: String(parsed?.summary || '').trim(),
        clips,
      });
    } catch (err) {
      console.error('[analyze-clips]', err);
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/refine-clip', async (req: Request, res: Response) => {
    try {
      const activeKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!activeKey || activeKey === 'MY_GEMINI_API_KEY') {
        res.status(401).json({
          error:
            'GEMINI_API_KEY belum diisi atau masih berisi placeholder MY_GEMINI_API_KEY di file .env.',
        });
        return;
      }

      const {
        title = '',
        hook = '',
        subtitlesText = '',
        tone = 'santai',
        language = 'id',
      } = req.body ?? {};

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'Anda adalah penulis naskah video pendek yang menulis judul padat, hook tajam tanpa clickbait palsu, caption siap unggah, dan tagar relevan.',
        input: [
          {
            type: 'text',
            text: `Tulis ulang metadata klip berikut dengan gaya bahasa "${tone}".
${getLanguageInstruction(String(language))}
Judul saat ini: ${title}
Hook saat ini: ${hook}
Isi subtitle / transkrip klip:
${subtitlesText || '(tidak tersedia)'}`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: refineResponseSchema,
        },
        generation_config: {
          thinking_level: 'minimal',
        },
        store: false,
      });

      const outputText = interaction.output_text?.trim();
      if (!outputText) {
        res.status(502).json({ error: 'Gagal memperbarui teks klip.' });
        return;
      }

      const parsed = JSON.parse(outputText);
      const hashtags = Array.isArray(parsed.hashtags)
        ? parsed.hashtags
            .map((h: any) => String(h).trim())
            .filter(Boolean)
            .map((h: string) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`))
            .slice(0, 6)
        : [];

      res.json({
        title: String(parsed.title || title).trim(),
        hook: String(parsed.hook || hook).trim(),
        suggestedCaption: String(parsed.suggestedCaption || '').trim(),
        hashtags,
      });
    } catch (err) {
      console.error('[refine-clip]', err);
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AutoClip v${getCurrentAppVersion()} server listening on http://localhost:${PORT}`);
    if (ffmpegAvailable) {
      const caps = detectHardwareEncoders(false).capabilities;
      const gpus = caps.filter((c) => c.id !== 'cpu' && c.available).map((c) => c.label);
      console.log(
        gpus.length > 0
          ? `Hardware GPU aktif: ${gpus.join(', ')}`
          : 'Hardware GPU tidak terdeteksi — render otomatis menggunakan CPU (libx264 / VP9).'
      );
    } else {
      console.log('FFmpeg belum terpasang — render lokal akan dialihkan ke mode browser (WebM).');
    }
    if (!process.env.GEMINI_API_KEY) {
      console.log('Peringatan: GEMINI_API_KEY belum diisi di .env (analisis AI membutuhkan kunci Google AI Studio).');
    }
  });
}

// Keep reference so dist assets check stays quiet when inspecting
export const _hasDist = fs.existsSync(path.resolve(__dirname, 'dist'));

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

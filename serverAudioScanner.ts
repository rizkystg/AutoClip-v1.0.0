import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

export interface AudioSpikePoint {
  time: number;
  intensity: number; // 0 - 100 relative excitement score
}

export interface KeyframeExtractItem {
  timestamp: number;
  mimeType: string;
  data: string;
  isPeak?: boolean;
}

export interface SourceInspectionResult {
  peaks: number[];
  audioSpikes: AudioSpikePoint[];
  keyframes: KeyframeExtractItem[];
  audioBase64: string | null;
  audioMimeType: string;
  duration: number;
}

function buildWaveformFromSeconds(secRms: number[], barCount = 220): number[] {
  if (secRms.length === 0) return [];
  const peaks: number[] = [];
  let maxVal = 0.0001;
  for (let i = 0; i < barCount; i++) {
    const startIdx = Math.floor((i * secRms.length) / barCount);
    const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * secRms.length) / barCount));
    let bucketMax = 0;
    for (let j = startIdx; j < endIdx && j < secRms.length; j++) {
      if (secRms[j] > bucketMax) bucketMax = secRms[j];
    }
    peaks.push(bucketMax);
    if (bucketMax > maxVal) maxVal = bucketMax;
  }
  return peaks.map((v) => Number(Math.max(0.06, v / maxVal).toFixed(3)));
}

export function detectSpikesFromSecondEnergy(
  secRms: number[],
  desiredCount = 28,
  minGapSec = 12
): AudioSpikePoint[] {
  if (secRms.length < 4) return [];

  let globalMax = 0;
  let globalSum = 0;
  for (const v of secRms) {
    if (v > globalMax) globalMax = v;
    globalSum += v;
  }
  if (globalMax <= 0.0001) return [];
  const globalMean = globalSum / secRms.length;

  // Score each 3-second window by peak intensity + local contrast over surrounding +/-18s baseline
  const scored: { time: number; score: number }[] = [];
  for (let t = 1; t < secRms.length - 1; t++) {
    const burst = Math.max(secRms[t], (secRms[t - 1] + secRms[t] + secRms[t + 1]) / 3);
    if (burst < globalMean * 0.95) continue;

    const winStart = Math.max(0, t - 18);
    const winEnd = Math.min(secRms.length, t + 19);
    let localSum = 0;
    for (let k = winStart; k < winEnd; k++) localSum += secRms[k];
    const localAvg = localSum / Math.max(1, winEnd - winStart);

    const contrast = localAvg > 0.0001 ? Math.min(3.5, burst / localAvg) : 1;
    if (burst < globalMean * 1.15 && contrast < 1.22) continue;

    const normalizedGlobal = burst / globalMax;
    const combinedScore = normalizedGlobal * 0.62 + (contrast / 3.5) * 0.38;
    scored.push({ time: t, score: combinedScore });
  }

  scored.sort((a, b) => b.score - a.score);

  const selected: { time: number; score: number }[] = [];
  for (const cand of scored) {
    const tooClose = selected.some((s) => Math.abs(s.time - cand.time) < minGapSec);
    if (!tooClose) {
      selected.push(cand);
      if (selected.length >= desiredCount) break;
    }
  }

  const topScore = selected[0]?.score || 1;
  return selected
    .map((s) => ({
      time: Number(s.time.toFixed(1)),
      intensity: Math.max(35, Math.min(100, Math.round((s.score / topScore) * 100))),
    }))
    .sort((a, b) => a.time - b.time);
}

async function scanSecondRmsWithFfmpeg(filePath: string): Promise<number[]> {
  return new Promise((resolve) => {
    const sampleRate = 4000;
    const bytesPerSecond = sampleRate * 2; // s16le mono
    const proc = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const secRms: number[] = [];
    let sumSq = 0;
    let sampleCount = 0;
    let leftoverByte: number | null = null;

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve(secRms);
    }, 90_000);

    proc.stdout.on('data', (chunk: Buffer) => {
      let buf = chunk;
      if (leftoverByte !== null) {
        buf = Buffer.concat([Buffer.from([leftoverByte]), chunk]);
        leftoverByte = null;
      }
      if (buf.length % 2 === 1) {
        leftoverByte = buf[buf.length - 1];
        buf = buf.subarray(0, buf.length - 1);
      }

      for (let i = 0; i < buf.length; i += 2) {
        const sample = buf.readInt16LE(i) / 32768;
        sumSq += sample * sample;
        sampleCount++;
        if (sampleCount >= sampleRate) {
          secRms.push(Math.sqrt(sumSq / sampleCount));
          sumSq = 0;
          sampleCount = 0;
        }
      }
    });

    proc.on('error', () => {
      clearTimeout(timer);
      resolve([]);
    });

    proc.on('close', () => {
      clearTimeout(timer);
      if (sampleCount > 0) {
        secRms.push(Math.sqrt(sumSq / sampleCount));
      }
      resolve(secRms);
    });

    void bytesPerSecond;
  });
}

async function extractCompactAudioWithFfmpeg(
  filePath: string,
  durationSec: number
): Promise<{ base64: string; mimeType: string } | null> {
  const tmpAudio = path.join(os.tmpdir(), `autoclip-aud-${crypto.randomBytes(6).toString('hex')}.mp3`);
  const maxCaptureSec = Math.min(Math.max(10, Math.ceil(durationSec)), 90 * 60); // up to 90 min stream audio
  const bitrate = maxCaptureSec > 2700 ? '16k' : '24k';

  const runEncode = (args: string[], outPath: string): Promise<boolean> =>
    new Promise((resolve) => {
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'ignore'] });
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGTERM');
        } catch {
          // ignore
        }
        resolve(false);
      }, 90_000);
      proc.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
      proc.on('close', (code) => {
        clearTimeout(timer);
        resolve(code === 0 && fs.existsSync(outPath));
      });
    });

  try {
    const okMp3 = await runEncode(
      [
        '-y',
        '-v',
        'error',
        '-t',
        String(maxCaptureSec),
        '-i',
        filePath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '12000',
        '-c:a',
        'libmp3lame',
        '-b:a',
        bitrate,
        tmpAudio,
      ],
      tmpAudio
    );

    if (okMp3) {
      const stat = fs.statSync(tmpAudio);
      if (stat.size > 200 && stat.size <= 22 * 1024 * 1024) {
        return {
          base64: fs.readFileSync(tmpAudio).toString('base64'),
          mimeType: 'audio/mp3',
        };
      }
    }

    // Fallback to compact 8kHz WAV (up to 16 minutes) if libmp3lame unavailable
    const wavPath = tmpAudio.replace(/\.mp3$/, '.wav');
    try {
      const wavCap = Math.min(maxCaptureSec, 15 * 60);
      const okWav = await runEncode(
        [
          '-y',
          '-v',
          'error',
          '-t',
          String(wavCap),
          '-i',
          filePath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '8000',
          '-c:a',
          'pcm_s16le',
          wavPath,
        ],
        wavPath
      );
      if (okWav) {
        const stat = fs.statSync(wavPath);
        if (stat.size > 200 && stat.size <= 22 * 1024 * 1024) {
          return {
            base64: fs.readFileSync(wavPath).toString('base64'),
            mimeType: 'audio/wav',
          };
        }
      }
    } finally {
      try {
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
      } catch {
        // ignore
      }
    }

    return null;
  } finally {
    try {
      if (fs.existsSync(tmpAudio)) fs.unlinkSync(tmpAudio);
    } catch {
      // ignore
    }
  }
}

function extractSingleJpegFrame(filePath: string, timestamp: number): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-ss',
        timestamp.toFixed(2),
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=512:-2',
        '-q:v',
        '5',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );

    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve(null);
    }, 10_000);

    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && chunks.length > 0) {
        const buf = Buffer.concat(chunks);
        if (buf.length > 300) {
          resolve(buf.toString('base64'));
          return;
        }
      }
      resolve(null);
    });
  });
}

async function extractSmartKeyframesWithFfmpeg(
  filePath: string,
  durationSec: number,
  spikes: AudioSpikePoint[],
  targetCount = 30
): Promise<KeyframeExtractItem[]> {
  const safeDur = Math.max(1, durationSec);
  const safeTarget = Math.max(8, Math.min(34, targetCount));

  // Combine spike timestamps (up to 18) + evenly spaced anchors across entire stream
  const chosen: { timestamp: number; isPeak: boolean }[] = [];
  const topSpikes = [...spikes].sort((a, b) => b.intensity - a.intensity).slice(0, 18);

  for (const sp of topSpikes) {
    const ts = Math.min(Math.max(0.2, sp.time), Math.max(0.2, safeDur - 0.2));
    if (!chosen.some((c) => Math.abs(c.timestamp - ts) < 4)) {
      chosen.push({ timestamp: Number(ts.toFixed(1)), isPeak: true });
    }
  }

  const remainingSlots = Math.max(6, safeTarget - chosen.length);
  const step = safeDur / (remainingSlots + 1);
  for (let i = 1; i <= remainingSlots; i++) {
    const ts = Number(Math.min(Math.max(0.2, i * step), Math.max(0.2, safeDur - 0.2)).toFixed(1));
    if (!chosen.some((c) => Math.abs(c.timestamp - ts) < 3)) {
      chosen.push({ timestamp: ts, isPeak: false });
    }
  }

  chosen.sort((a, b) => a.timestamp - b.timestamp);
  const finalList = chosen.slice(0, safeTarget);

  const results: KeyframeExtractItem[] = [];
  const concurrency = 4;
  for (let i = 0; i < finalList.length; i += concurrency) {
    const batch = finalList.slice(i, i + concurrency);
    const decoded = await Promise.all(
      batch.map(async (item) => {
        const b64 = await extractSingleJpegFrame(filePath, item.timestamp);
        if (!b64) return null;
        return {
          timestamp: item.timestamp,
          mimeType: 'image/jpeg',
          data: b64,
          isPeak: item.isPeak,
        } satisfies KeyframeExtractItem;
      })
    );
    for (const r of decoded) {
      if (r) results.push(r);
    }
  }

  return results;
}

export async function inspectVideoAudioAndFrames(
  filePath: string,
  durationSec: number,
  targetFrames = 30
): Promise<SourceInspectionResult> {
  const secRms = await scanSecondRmsWithFfmpeg(filePath);
  const peaks = buildWaveformFromSeconds(secRms, 220);
  const spikeLimit = Math.min(35, Math.max(12, Math.round(durationSec / 90)));
  const audioSpikes = detectSpikesFromSecondEnergy(secRms, spikeLimit, 12);

  const [audioResult, keyframes] = await Promise.all([
    extractCompactAudioWithFfmpeg(filePath, durationSec),
    extractSmartKeyframesWithFfmpeg(filePath, durationSec, audioSpikes, targetFrames),
  ]);

  return {
    peaks,
    audioSpikes,
    keyframes,
    audioBase64: audioResult?.base64 ?? null,
    audioMimeType: audioResult?.mimeType ?? 'audio/mp3',
    duration: durationSec,
  };
}

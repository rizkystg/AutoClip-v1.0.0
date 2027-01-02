import type { AudioSpike, KeyframeInput } from '../types';

export interface ProcessedAudioResult {
  peaks: number[];
  audioSpikes: AudioSpike[];
  audioBase64: string | null;
  audioMimeType: string;
  hasAudio: boolean;
  sampleRateUsed: number;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return buffer;
}

function mixAndResample(audioBuffer: AudioBuffer, targetSampleRate: number, maxSeconds: number): Float32Array {
  const duration = Math.min(audioBuffer.duration, maxSeconds);
  const sourceLength = Math.floor(duration * audioBuffer.sampleRate);
  const targetLength = Math.max(1, Math.floor(duration * targetSampleRate));
  const out = new Float32Array(targetLength);
  const ratio = sourceLength / targetLength;
  const numChannels = audioBuffer.numberOfChannels;

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  for (let i = 0; i < targetLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(sourceLength, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      let sample = 0;
      for (let c = 0; c < numChannels; c++) {
        sample += channels[c][j] || 0;
      }
      sum += sample / numChannels;
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
  }

  return out;
}

export function computeWaveformPeaks(audioBuffer: AudioBuffer, barCount = 220): number[] {
  const channel = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / barCount));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let max = 0;
    for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 64))) {
      const val = Math.abs(channel[j] || 0);
      if (val > max) max = val;
    }
    peaks.push(max);
    if (max > maxPeak) maxPeak = max;
  }

  return peaks.map((p) => Number(Math.max(0.06, p / maxPeak).toFixed(3)));
}

export function detectAudioSpikesFromBuffer(
  audioBuffer: AudioBuffer,
  desiredCount = 24,
  minGapSec = 10
): AudioSpike[] {
  const channel = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate || 44100;
  const totalSec = Math.floor(audioBuffer.duration);
  if (totalSec < 4) return [];

  const secRms: number[] = [];
  const stride = Math.max(1, Math.floor(sr / 400));
  for (let s = 0; s < totalSec; s++) {
    const start = s * sr;
    const end = Math.min(channel.length, (s + 1) * sr);
    let sumSq = 0;
    let cnt = 0;
    for (let j = start; j < end; j += stride) {
      const v = channel[j] || 0;
      sumSq += v * v;
      cnt++;
    }
    secRms.push(cnt > 0 ? Math.sqrt(sumSq / cnt) : 0);
  }

  let globalMax = 0;
  let globalSum = 0;
  for (const v of secRms) {
    if (v > globalMax) globalMax = v;
    globalSum += v;
  }
  if (globalMax <= 0.0001) return [];
  const globalMean = globalSum / secRms.length;

  const scored: { time: number; score: number }[] = [];
  for (let t = 1; t < secRms.length - 1; t++) {
    const burst = Math.max(secRms[t], (secRms[t - 1] + secRms[t] + secRms[t + 1]) / 3);
    if (burst < globalMean * 0.95) continue;

    const winStart = Math.max(0, t - 16);
    const winEnd = Math.min(secRms.length, t + 17);
    let localSum = 0;
    for (let k = winStart; k < winEnd; k++) localSum += secRms[k];
    const localAvg = localSum / Math.max(1, winEnd - winStart);

    const contrast = localAvg > 0.0001 ? Math.min(3.5, burst / localAvg) : 1;
    if (burst < globalMean * 1.15 && contrast < 1.22) continue;

    const normalizedGlobal = burst / globalMax;
    const score = normalizedGlobal * 0.62 + (contrast / 3.5) * 0.38;
    scored.push({ time: t, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const selected: { time: number; score: number }[] = [];
  for (const cand of scored) {
    if (!selected.some((s) => Math.abs(s.time - cand.time) < minGapSec)) {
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

export async function extractWaveformAndAudio(file: File): Promise<ProcessedAudioResult> {
  // For very large files (> 220MB), avoid browser OOM (desktop/FFmpeg scanner handles full audio!)
  if (file.size > 220 * 1024 * 1024) {
    return {
      peaks: [],
      audioSpikes: [],
      audioBase64: null,
      audioMimeType: 'audio/wav',
      hasAudio: false,
      sampleRateUsed: 8000,
    };
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return {
      peaks: [],
      audioSpikes: [],
      audioBase64: null,
      audioMimeType: 'audio/wav',
      hasAudio: false,
      sampleRateUsed: 8000,
    };
  }

  const ctx = new AudioCtx();
  try {
    const rawBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(rawBuffer.slice(0));
    const peaks = computeWaveformPeaks(audioBuffer, 220);
    const spikeTarget = Math.min(30, Math.max(10, Math.round(audioBuffer.duration / 45)));
    const audioSpikes = detectAudioSpikesFromBuffer(audioBuffer, spikeTarget, 10);

    // Choose sample rate so payload stays compact (< ~20MB raw WAV)
    const duration = audioBuffer.duration;
    let targetSampleRate = 12000;
    if (duration > 480) targetSampleRate = 8000;
    else if (duration > 240) targetSampleRate = 10000;

    // Limit browser WAV capture to 18 minutes if extremely long
    const maxSeconds = 18 * 60;
    const monoSamples = mixAndResample(audioBuffer, targetSampleRate, maxSeconds);
    const wavBuffer = encodeMonoWav(monoSamples, targetSampleRate);
    const audioBase64 = arrayBufferToBase64(wavBuffer);

    return {
      peaks,
      audioSpikes,
      audioBase64,
      audioMimeType: 'audio/wav',
      hasAudio: true,
      sampleRateUsed: targetSampleRate,
    };
  } catch {
    return {
      peaks: [],
      audioSpikes: [],
      audioBase64: null,
      audioMimeType: 'audio/wav',
      hasAudio: false,
      sampleRateUsed: 8000,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function extractKeyframes(
  videoUrl: string,
  duration: number,
  count = 16,
  audioSpikes: AudioSpike[] = []
): Promise<KeyframeInput[]> {
  if (!Number.isFinite(duration) || duration <= 0) return [];

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Timeout loading video metadata')), 12000);
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('Failed to load video for frames'));
    };
  });

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 360;
  const targetWidth = 512;
  const targetHeight = Math.max(144, Math.round((vh / vw) * targetWidth));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const safeCount = Math.max(8, Math.min(32, count));
  const targets: { ts: number; isPeak: boolean }[] = [];

  // Prioritize loudest audio spike timestamps first so AI visually sees the climax
  const topSpikes = [...audioSpikes]
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, Math.floor(safeCount * 0.55));

  for (const sp of topSpikes) {
    const ts = Math.min(Math.max(0.2, sp.time), Math.max(0.2, duration - 0.2));
    if (!targets.some((t) => Math.abs(t.ts - ts) < 3.5)) {
      targets.push({ ts: Number(ts.toFixed(1)), isPeak: true });
    }
  }

  // Fill remaining slots evenly across the whole timeline
  const anchorCount = Math.max(8, safeCount - targets.length);
  const step = duration / (anchorCount + 1);
  for (let i = 1; i <= anchorCount; i++) {
    const ts = Number(Math.min(Math.max(0.2, i * step), Math.max(0.2, duration - 0.2)).toFixed(1));
    if (!targets.some((t) => Math.abs(t.ts - ts) < 2.5)) {
      targets.push({ ts, isPeak: false });
    }
  }

  targets.sort((a, b) => a.ts - b.ts);
  const finalTargets = targets.slice(0, safeCount);

  const frames: KeyframeInput[] = [];
  for (const target of finalTargets) {
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 2500);
      video.onseeked = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.currentTime = target.ts;
    });

    ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    const base64 = dataUrl.split(',')[1];
    if (base64) {
      frames.push({
        timestamp: target.ts,
        mimeType: 'image/jpeg',
        data: base64,
        isPeak: target.isPeak,
      });
    }
  }

  video.src = '';
  return frames;
}

export function loadVideoMetadata(videoUrl: string): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const timer = window.setTimeout(() => {
      video.src = '';
      reject(new Error('Waktu pembacaan metadata video habis.'));
    }, 10000);

    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;
      video.src = '';
      resolve({ duration, width, height });
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      video.src = '';
      reject(new Error('Format video tidak dapat dibaca oleh browser ini. Gunakan MP4 (H.264) atau WebM.'));
    };
  });
}

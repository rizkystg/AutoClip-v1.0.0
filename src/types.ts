export interface SubtitleSegment {
  id: string;
  start: number; // seconds relative to original video start
  end: number;   // seconds relative to original video start
  text: string;
}

export interface ClipItem {
  id: string;
  title: string;
  hook: string;
  startTime: number;
  endTime: number;
  viralScore: number;
  category: string;
  reason: string;
  suggestedCaption: string;
  hashtags: string[];
  subtitles: SubtitleSegment[];
  selected: boolean;
  cropX: number; // 0 to 100 horizontal focus percentage for 9:16 crop
}

export type AspectRatioPreset = '9:16' | '1:1' | '16:9';

export type FramingMode = 'cover' | 'blur-fit';

export type SubtitleStylePreset = 'classic' | 'amber' | 'card' | 'minimal';

export type DurationTarget = 'fast' | 'dynamic' | '15-30' | '30-60' | '60-90';

export type ContentPreset = 'gaming' | 'general';

export type OutputLanguage = 'id' | 'source' | 'en';

export type ClipTone = 'edukatif' | 'provokatif' | 'santai' | 'profesional';

export interface AnalysisOptions {
  contentPreset: ContentPreset;
  durationTarget: DurationTarget;
  maxClips: number;
  language: OutputLanguage;
  focusPrompt: string;
}

export interface AudioSpike {
  time: number;
  intensity: number;
}

export interface KeyframeInput {
  timestamp: number;
  mimeType: string;
  data: string; // base64 without data URL prefix
  isPeak?: boolean;
}

export type ExportFormat = 'mp4' | 'mov' | 'mkv' | 'webm';

export type ExportResolution = 'source' | '1080p' | '720p';

export type ExportQuality = 'max' | 'high' | 'balanced';

export type ExportFps = 'source' | 30 | 60;

export type ExportEncoder = 'auto' | 'nvenc' | 'amf' | 'qsv' | 'cpu';

export interface EncoderCapability {
  id: Exclude<ExportEncoder, 'auto'>;
  label: string;
  vendor: string;
  codec: string;
  available: boolean;
  reason?: string;
}

export type ColorGradingPreset = 'none' | 'vibrant' | 'cinematic' | 'punchy' | 'noir';

export interface ExportSettings {
  format: ExportFormat;
  resolution: ExportResolution;
  quality: ExportQuality;
  fps: ExportFps;
  encoder: ExportEncoder;
  colorPreset: ColorGradingPreset;
}

export interface ExportJobState {
  status: 'idle' | 'uploading' | 'rendering' | 'converting' | 'done' | 'error';
  progress: number; // 0 - 100
  statusText?: string;
  downloadUrl?: string;
  fileName?: string;
  format?: ExportFormat;
  encoderUsed?: string;
  fallbackNotice?: string;
  error?: string;
  sizeBytes?: number;
}

export interface SavedProjectMeta {
  id: string;
  fileName: string;
  duration: number;
  width: number;
  height: number;
  updatedAt: string;
  clips: ClipItem[];
}

export type StreamPlatform = 'youtube' | 'twitch' | 'tiktok' | 'kick';

export type UrlImportQuality = 'source' | '1080p' | '720p' | '480p';

export interface UrlImportCapability {
  available: boolean;
  ytDlpAvailable: boolean;
  ytDlpVersion?: string | null;
  platforms: StreamPlatform[];
}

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

export interface UrlImportParams {
  url: string;
  quality: UrlImportQuality;
  startTime?: number | null;
  endTime?: number | null;
  title?: string;
}


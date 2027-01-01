import React, { useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  Repeat,
} from 'lucide-react';
import type {
  AspectRatioPreset,
  ClipItem,
  FramingMode,
  SubtitleStylePreset,
} from '../types';
import { drawFramedVideoFrame } from '../utils/videoRenderer';
import { formatTimeWithTenths } from '../utils/time';

interface StudioMonitorProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  videoUrl: string;
  activeClip: ClipItem | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isMuted: boolean;
  loopClip: boolean;
  aspectRatio: AspectRatioPreset;
  framingMode: FramingMode;
  subtitleStyle: SubtitleStylePreset;
  burnSubtitles: boolean;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onToggleLoop: () => void;
  onSeek: (time: number) => void;
  onChangeAspect: (aspect: AspectRatioPreset) => void;
  onChangeFraming: (mode: FramingMode) => void;
  onChangeCropX: (val: number) => void;
}

export const StudioMonitor: React.FC<StudioMonitorProps> = ({
  videoRef,
  activeClip,
  currentTime,
  duration,
  isPlaying,
  isMuted,
  loopClip,
  aspectRatio,
  framingMode,
  subtitleStyle,
  burnSubtitles,
  onTogglePlay,
  onToggleMute,
  onToggleLoop,
  onSeek,
  onChangeAspect,
  onChangeFraming,
  onChangeCropX,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const canvasDims =
    aspectRatio === '1:1'
      ? { width: 540, height: 540 }
      : aspectRatio === '16:9'
      ? { width: 768, height: 432 }
      : { width: 396, height: 704 };

  const activeSubtitleText = React.useMemo(() => {
    if (!burnSubtitles || !activeClip) return '';
    const found = activeClip.subtitles.find(
      (s) => currentTime >= s.start && currentTime <= s.end
    );
    return found ? found.text : '';
  }, [activeClip, burnSubtitles, currentTime]);

  // Continuous WYSIWYG frame rendering onto canvas
  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (canvas && video && video.readyState >= 2) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawFramedVideoFrame(
            ctx,
            video,
            canvas.width,
            canvas.height,
            framingMode,
            activeClip?.cropX ?? 50,
            activeSubtitleText,
            subtitleStyle
          );
        }
      }
      if (isPlaying) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    videoRef,
    isPlaying,
    currentTime,
    framingMode,
    activeClip?.cropX,
    activeSubtitleText,
    subtitleStyle,
    aspectRatio,
  ]);

  const clipStart = activeClip?.startTime ?? 0;
  const clipEnd = activeClip?.endTime ?? duration;
  const clipRel = Math.max(0, currentTime - clipStart);
  const clipLen = Math.max(0, clipEnd - clipStart);

  return (
    <div className="flex h-full flex-col bg-[#0E1014]">
      {/* Canvas monitor stage */}
      <div className="relative flex min-h-[340px] flex-1 items-center justify-center overflow-hidden p-4 lg:p-6">
        <div
          onClick={onTogglePlay}
          className={`relative flex max-h-[500px] cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#090A0D] shadow-2xl ${
            aspectRatio === '9:16'
              ? 'aspect-[9/16] h-full max-h-[470px]'
              : aspectRatio === '1:1'
              ? 'aspect-square h-full max-h-[430px]'
              : 'aspect-video w-full max-w-[700px]'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={canvasDims.width}
            height={canvasDims.height}
            className="h-full w-full object-contain"
          />

          {!isPlaying && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm">
                <Play className="ml-0.5 h-6 w-6 fill-white" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transport & aspect toolbar */}
      <div className="border-t border-white/[0.08] bg-[#15181F] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Playback controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSeek(clipStart)}
              title="Ulangi dari awal klip"
              className="rounded-md p-2 text-[#9AA2B0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 3))}
              title="Mundur 3 detik"
              className="rounded-md p-2 text-[#9AA2B0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              title={isPlaying ? 'Jeda' : 'Putar'}
              className="flex h-9 w-9 items-center justify-center rounded-md bg-orange-500 text-white transition-colors hover:bg-orange-600"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, currentTime + 3))}
              title="Maju 3 detik"
              className="rounded-md p-2 text-[#9AA2B0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
            >
              <SkipForward className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              title={isMuted ? 'Nyalakan suara' : 'Bisukan'}
              className="rounded-md p-2 text-[#9AA2B0] transition-colors hover:bg-white/[0.06] hover:text-[#F1F3F6]"
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleLoop}
              title="Ulang klip otomatis"
              className={`rounded-md p-2 transition-colors ${
                loopClip
                  ? 'bg-orange-500/15 text-orange-400'
                  : 'text-[#9AA2B0] hover:bg-white/[0.06] hover:text-[#F1F3F6]'
              }`}
            >
              <Repeat className="h-4 w-4" />
            </button>

            <span className="ml-2 font-mono text-xs text-[#F1F3F6] tabular-nums whitespace-nowrap">
              {formatTimeWithTenths(activeClip ? clipRel : currentTime)}
              <span className="mx-1 text-[#6B7382]">/</span>
              <span className="text-[#9AA2B0]">
                {formatTimeWithTenths(activeClip ? clipLen : duration)}
              </span>
            </span>
          </div>

          {/* Aspect ratio & framing controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md bg-[#0E1014] p-0.5">
              {(['9:16', '1:1', '16:9'] as AspectRatioPreset[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => onChangeAspect(ratio)}
                  className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                    aspectRatio === ratio
                      ? 'bg-[#262B37] text-[#F1F3F6]'
                      : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>

            <div className="flex rounded-md bg-[#0E1014] p-0.5">
              <button
                type="button"
                onClick={() => onChangeFraming('cover')}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  framingMode === 'cover'
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                Crop
              </button>
              <button
                type="button"
                onClick={() => onChangeFraming('blur-fit')}
                className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  framingMode === 'blur-fit'
                    ? 'bg-[#262B37] text-[#F1F3F6]'
                    : 'text-[#8E96A4] hover:text-[#F1F3F6]'
                }`}
              >
                Blur Fit
              </button>
            </div>
          </div>
        </div>

        {/* Horizontal crop focus slider when using cover mode */}
        {framingMode === 'cover' && activeClip && (
          <div className="mt-2.5 flex items-center gap-3 border-t border-white/[0.06] pt-2.5">
            <label htmlFor="crop-x-slider" className="whitespace-nowrap text-xs text-[#8E96A4]">
              Fokus bingkai horizontal
            </label>
            <input
              id="crop-x-slider"
              type="range"
              min={0}
              max={100}
              value={activeClip.cropX}
              onChange={(e) => onChangeCropX(Number(e.target.value))}
              className="studio-slider flex-1"
            />
            <span className="w-10 text-right font-mono text-xs text-[#9AA2B0] tabular-nums">
              {activeClip.cropX}%
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

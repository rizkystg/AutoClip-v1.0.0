import React, { useRef, useState } from 'react';
import type { ClipItem } from '../types';
import { formatTime } from '../utils/time';

interface TimelineBarProps {
  duration: number;
  currentTime: number;
  peaks: number[];
  clips: ClipItem[];
  activeClipId: string | null;
  onSeek: (time: number) => void;
  onSelectClip: (clipId: string) => void;
  onTrimClip: (clipId: string, startTime: number, endTime: number) => void;
}

type DragMode = 'scrub' | 'trim-start' | 'trim-end' | null;

export const TimelineBar: React.FC<TimelineBarProps> = ({
  duration,
  currentTime,
  peaks,
  clips,
  activeClipId,
  onSeek,
  onSelectClip,
  onTrimClip,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const dragClipRef = useRef<string | null>(null);

  const safeDuration = Math.max(1, duration);

  const clientXToTime = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const handlePointerDownTrack = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.handle) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragMode('scrub');
    onSeek(clientXToTime(e.clientX));
  };

  const handlePointerDownHandle = (
    e: React.PointerEvent<HTMLDivElement>,
    clipId: string,
    mode: 'trim-start' | 'trim-end'
  ) => {
    e.stopPropagation();
    trackRef.current?.setPointerCapture(e.pointerId);
    dragClipRef.current = clipId;
    setDragMode(mode);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragMode) return;
    const t = clientXToTime(e.clientX);
    if (dragMode === 'scrub') {
      onSeek(t);
      return;
    }
    const targetId = dragClipRef.current;
    const clip = clips.find((c) => c.id === targetId);
    if (!clip) return;

    if (dragMode === 'trim-start') {
      const nextStart = Math.max(0, Math.min(t, clip.endTime - 2));
      onTrimClip(clip.id, Number(nextStart.toFixed(1)), clip.endTime);
      onSeek(nextStart);
    } else if (dragMode === 'trim-end') {
      const nextEnd = Math.min(safeDuration, Math.max(t, clip.startTime + 2));
      onTrimClip(clip.id, clip.startTime, Number(nextEnd.toFixed(1)));
      onSeek(nextEnd);
    }
  };

  const handlePointerUp = () => {
    setDragMode(null);
    dragClipRef.current = null;
  };

  const rulerTickCount = Math.min(10, Math.max(4, Math.floor(safeDuration / 15)));
  const rulerTicks = Array.from({ length: rulerTickCount + 1 }, (_, i) => {
    const pct = (i / rulerTickCount) * 100;
    const sec = (i / rulerTickCount) * safeDuration;
    return { pct, sec };
  });

  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  const displayPeaks =
    peaks.length > 0
      ? peaks
      : Array.from({ length: 120 }, (_, i) => 0.14 + Math.abs(Math.sin(i * 0.42)) * 0.18);

  return (
    <section
      aria-label="Linimasa video"
      className="select-none border-t border-white/[0.08] bg-[#12151B] px-5 py-3.5"
    >
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#8E96A4]">
        <span>Linimasa · Geser tepi oranye untuk memotong klip aktif</span>
        <span className="font-mono tabular-nums text-[#C4CBD6]">
          {formatTime(currentTime)} / {formatTime(safeDuration)}
        </span>
      </div>

      {/* Ruler */}
      <div className="relative mb-1 h-4 w-full">
        {rulerTicks.map((tick, idx) => (
          <div
            key={idx}
            style={{ left: `${tick.pct}%` }}
            className={`absolute top-0 font-mono text-[10px] text-[#6B7382] tabular-nums ${
              idx === 0
                ? 'translate-x-0'
                : idx === rulerTicks.length - 1
                ? '-translate-x-full'
                : '-translate-x-1/2'
            }`}
          >
            {formatTime(tick.sec)}
          </div>
        ))}
      </div>

      {/* Main interactive track */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDownTrack}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative h-[68px] w-full cursor-pointer overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0D11]"
      >
        {/* Audio waveform bars */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-between gap-[1px] px-1">
          {displayPeaks.map((p, idx) => (
            <div
              key={idx}
              style={{ height: `${Math.max(10, Math.round(p * 82))}%` }}
              className={`flex-1 rounded-full ${
                peaks.length > 0 ? 'bg-white/20' : 'bg-white/[0.08]'
              }`}
            />
          ))}
        </div>

        {/* Highlighted clip regions */}
        {clips.map((clip, idx) => {
          const leftPct = (clip.startTime / safeDuration) * 100;
          const widthPct = Math.max(1.2, ((clip.endTime - clip.startTime) / safeDuration) * 100);
          const isActive = clip.id === activeClipId;

          return (
            <div
              key={clip.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectClip(clip.id);
              }}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              title={`${idx + 1}. ${clip.title}`}
              className={`absolute top-1.5 bottom-1.5 rounded-md transition-colors ${
                isActive
                  ? 'z-20 border border-orange-400 bg-orange-500/25'
                  : 'z-10 border border-white/20 bg-white/[0.08] hover:bg-white/[0.14]'
              }`}
            >
              <span
                className={`pointer-events-none block truncate px-2 pt-1 text-[10px] font-medium ${
                  isActive ? 'text-orange-100' : 'text-white/75'
                }`}
              >
                {idx + 1}. {clip.title}
              </span>

              {isActive && (
                <>
                  <div
                    data-handle="start"
                    onPointerDown={(e) => handlePointerDownHandle(e, clip.id, 'trim-start')}
                    title="Geser titik mulai"
                    className="absolute inset-y-0 left-0 flex w-2.5 cursor-ew-resize items-center justify-center rounded-l-md bg-orange-500 hover:bg-orange-400"
                  >
                    <div className="h-5 w-[2px] rounded-full bg-white/90" />
                  </div>
                  <div
                    data-handle="end"
                    onPointerDown={(e) => handlePointerDownHandle(e, clip.id, 'trim-end')}
                    title="Geser titik selesai"
                    className="absolute inset-y-0 right-0 flex w-2.5 cursor-ew-resize items-center justify-center rounded-r-md bg-orange-500 hover:bg-orange-400"
                  >
                    <div className="h-5 w-[2px] rounded-full bg-white/90" />
                  </div>
                </>
              )}
            </div>
          );
        })}

        {/* Playhead line */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="pointer-events-none absolute inset-y-0 z-30 w-[2px] -translate-x-1/2 bg-[#F1F3F6]"
        >
          <div className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-sm bg-[#F1F3F6]" />
        </div>
      </div>
    </section>
  );
};

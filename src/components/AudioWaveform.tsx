import { useEffect, useRef } from 'react';
import type { AudioStreamer } from '../lib/audioStreamer';
import type { SessionState } from '../types/assistant';

interface AudioWaveformProps {
  state: SessionState;
  muted: boolean;
  audioRef: React.RefObject<AudioStreamer>;
  barCount?: number;
  className?: string;
}

export function AudioWaveform({
  state,
  muted,
  audioRef,
  barCount = 16,
  className = '',
}: AudioWaveformProps) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let rafId = 0;
    const smoothLevels = new Array<number>(barCount).fill(0);

    const draw = (time: number) => {
      const streamer = audioRef.current;
      const isSpeaking = state === 'speaking';
      const isListening = state === 'listening' && !muted;
      const isConnecting = state === 'connecting';

      const raw = isSpeaking
        ? streamer.sampleBars('output', barCount)
        : isListening
          ? streamer.sampleBars('input', barCount)
          : null;

      for (let i = 0; i < barCount; i++) {
        let target = 0.08;
        if (raw) {
          // Symmetric mirror curve feels calmer and more vocal.
          const mirroredIdx = Math.abs(i - (barCount - 1) / 2);
          const envelope = 1 - (mirroredIdx / (barCount / 2)) * 0.42;
          target = Math.max(0.1, raw[i] * envelope);
        } else if (isConnecting) {
          const wave = Math.sin(time * 0.006 + i * 0.55) * 0.5 + 0.5;
          target = 0.14 + wave * 0.28;
        }

        smoothLevels[i] += (target - smoothLevels[i]) * 0.26;
        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${smoothLevels[i].toFixed(3)})`;
          el.style.opacity =
            state === 'disconnected' || (state === 'listening' && muted)
              ? '0.28'
              : (0.45 + smoothLevels[i] * 0.55).toFixed(3);
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [state, muted, audioRef, barCount]);

  const barColor = state === 'speaking' ? 'bg-[#cbd2dc]' : 'bg-[#d9a88f]';

  return (
    <div
      className={`flex h-7 items-center gap-[3px] ${className}`}
      aria-hidden="true"
    >
      {Array.from({ length: barCount }).map((_, idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className={`h-full w-[2.5px] origin-center rounded-full transition-colors duration-300 will-change-transform ${barColor}`}
          style={{ transform: 'scaleY(0.1)' }}
        />
      ))}
    </div>
  );
}

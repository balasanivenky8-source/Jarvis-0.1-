import { useEffect, useRef, useState } from 'react';
import type { AudioStreamer } from '../lib/audioStreamer';
import type { SessionState } from '../types/assistant';

const ORB_IMAGE_URL = '/src/assets/images/jarvis_voice_orb_1798265977942.jpg';

interface VoiceOrbProps {
  state: SessionState;
  audioRef: React.RefObject<AudioStreamer>;
  size?: 'hero' | 'compact';
}

export function VoiceOrb({ state, audioRef, size = 'hero' }: VoiceOrbProps) {
  const glowRef = useRef<HTMLDivElement>(null);
  const sphereRef = useRef<HTMLDivElement>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let smoothed = 0;

    const tick = () => {
      const streamer = audioRef.current;
      let rawEnergy = 0;
      if (state === 'listening') {
        rawEnergy = streamer.getInputEnergy();
      } else if (state === 'speaking') {
        rawEnergy = streamer.getOutputEnergy();
      }

      smoothed += (rawEnergy - smoothed) * 0.22;

      const scale =
        state === 'speaking'
          ? 1 + smoothed * 0.14
          : state === 'listening'
            ? 1 + smoothed * 0.1
            : 1;

      if (sphereRef.current) {
        sphereRef.current.style.transform = `scale(${scale.toFixed(4)})`;
      }
      if (glowRef.current) {
        const glowScale = 1 + smoothed * 0.28;
        const glowOpacity =
          state === 'disconnected'
            ? 0.22
            : state === 'connecting'
              ? 0.42
              : state === 'speaking'
                ? 0.36 + smoothed * 0.55
                : 0.28 + smoothed * 0.5;
        glowRef.current.style.transform = `scale(${glowScale.toFixed(4)})`;
        glowRef.current.style.opacity = glowOpacity.toFixed(3);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [state, audioRef]);

  const isHero = size === 'hero';
  const dimClass = isHero ? 'h-48 w-48 sm:h-56 sm:w-56' : 'h-16 w-16';
  const accentColor =
    state === 'speaking'
      ? 'rgba(203, 210, 220, 0.34)'
      : state === 'listening'
        ? 'rgba(217, 168, 143, 0.38)'
        : state === 'connecting'
          ? 'rgba(217, 168, 143, 0.28)'
          : 'rgba(217, 168, 143, 0.2)';

  return (
    <div
      className={`relative flex items-center justify-center select-none ${dimClass}`}
      aria-hidden="true"
    >
      {/* Soft ambient light field */}
      <div
        ref={glowRef}
        className="pointer-events-none absolute inset-[-18%] rounded-full transition-colors duration-500 will-change-transform"
        style={{
          background: `radial-gradient(circle, ${accentColor} 0%, rgba(14,14,17,0) 68%)`,
        }}
      />

      {/* Subtle orbital ring during connecting or speaking */}
      {(state === 'connecting' || state === 'speaking') && (
        <div
          className={`pointer-events-none absolute inset-[2%] rounded-full border ${
            state === 'connecting'
              ? 'border-[#d9a88f]/40 border-t-[#e6c2ae] animate-orb-ring'
              : 'border-[#cbd2dc]/25'
          }`}
        />
      )}

      {/* Expanding pulse halo when actively listening */}
      {state === 'listening' && (
        <div className="pointer-events-none absolute inset-[8%] rounded-full border border-[#d9a88f]/35 animate-ripple" />
      )}

      {/* Sculptural Orb Core */}
      <div
        ref={sphereRef}
        className={`relative h-full w-full overflow-hidden rounded-full will-change-transform ${
          state === 'disconnected' ? 'animate-orb-breathe' : ''
        }`}
      >
        {!imgFailed ? (
          <img
            src={ORB_IMAGE_URL}
            alt="JARVIS voice orb"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full scale-[1.22] object-cover"
          />
        ) : (
          <div
            className="h-full w-full rounded-full"
            style={{
              background:
                'radial-gradient(circle at 38% 32%, #f0dacb 0%, #c99b82 42%, #242126 88%)',
            }}
          />
        )}
        {/* Soft vignette edge so the orb merges effortlessly into #0e0e11 */}
        <div
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background:
              'radial-gradient(circle, rgba(14,14,17,0) 56%, rgba(14,14,17,0.82) 86%, rgba(14,14,17,1) 100%)',
          }}
        />
      </div>
    </div>
  );
}

import { Loader2, Mic, MicOff, Power, Square, Images } from 'lucide-react';
import type { AudioStreamer } from '../lib/audioStreamer';
import type { SessionState } from '../types/assistant';
import { AudioWaveform } from './AudioWaveform';

interface VoiceDockProps {
  state: SessionState;
  muted: boolean;
  elapsedSeconds: number;
  hasPhotos: boolean;
  audioRef: React.RefObject<AudioStreamer>;
  onToggleConnect: () => void;
  onToggleMute: () => void;
  onInterrupt: () => void;
  onScrollToPhotos: () => void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VoiceDock({
  state,
  muted,
  elapsedSeconds,
  hasPhotos,
  audioRef,
  onToggleConnect,
  onToggleMute,
  onInterrupt,
  onScrollToPhotos,
}: VoiceDockProps) {
  const isConnected = state === 'listening' || state === 'speaking';
  const isConnecting = state === 'connecting';

  const statusLabel =
    state === 'disconnected'
      ? 'Tap microphone to start talking'
      : state === 'connecting'
        ? 'Connecting to JARVIS'
        : state === 'speaking'
          ? 'Speaking'
          : muted
            ? 'Microphone muted'
            : 'Listening';

  return (
    <footer className="relative shrink-0 border-t border-white/[0.07] bg-[#0e0e11]/95 px-4 pt-3 pb-safe backdrop-blur-md">
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-2">
        <div className="flex w-full items-center justify-center gap-4 sm:gap-6">
          {/* Left: Mute/Unmute control */}
          <div className="flex w-12 items-center justify-end sm:w-32 sm:justify-end sm:gap-4">
            <AudioWaveform
              state={state}
              muted={muted}
              audioRef={audioRef}
              barCount={12}
              className="hidden sm:flex"
            />
            <button
              type="button"
              onClick={onToggleMute}
              disabled={!isConnected}
              aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              aria-pressed={muted}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] ${
                !isConnected
                  ? 'cursor-not-allowed border-white/[0.06] text-[#5c5955]'
                  : muted
                    ? 'border-[#d9a88f]/50 bg-[#d9a88f]/15 text-[#e6c2ae]'
                    : 'border-white/[0.12] bg-[#16161b] text-[#f2f0ec] hover:bg-[#1e1e25]'
              }`}
            >
              {muted ? (
                <MicOff className="h-[18px] w-[18px]" aria-hidden="true" />
              ) : (
                <Mic className="h-[18px] w-[18px]" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Center: Primary Voice / Power Trigger */}
          <div className="relative flex items-center justify-center">
            {isConnected && (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute -inset-1.5 rounded-full opacity-55 animate-ripple ${
                  state === 'speaking'
                    ? 'border border-[#cbd2dc]/45'
                    : 'border border-[#d9a88f]/45'
                }`}
              />
            )}
            <button
              type="button"
              onClick={onToggleConnect}
              disabled={isConnecting}
              aria-label={
                state === 'disconnected'
                  ? 'Start voice conversation'
                  : state === 'connecting'
                    ? 'Connecting'
                    : 'End voice conversation'
              }
              className={`relative flex h-14 w-14 items-center justify-center rounded-full transition-all duration-200 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e0e11] ${
                state === 'disconnected'
                  ? 'bg-[#f2f0ec] text-[#0e0e11] hover:bg-white'
                  : isConnecting
                    ? 'cursor-wait bg-[#25252e] text-[#d9a88f]'
                    : state === 'speaking'
                      ? 'bg-[#cbd2dc] text-[#0e0e11] hover:bg-white'
                      : 'bg-[#d9a88f] text-[#0e0e11] hover:bg-[#e6c2ae]'
              }`}
            >
              {isConnecting ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : isConnected ? (
                <Power className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Mic className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Right: Interrupt when speaking, else quick jump to photos */}
          <div className="flex w-12 items-center justify-start sm:w-32 sm:justify-start sm:gap-4">
            {state === 'speaking' ? (
              <button
                type="button"
                onClick={onInterrupt}
                aria-label="Interrupt response"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.14] bg-[#16161b] text-[#f2f0ec] transition-colors hover:bg-[#23232c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f]"
              >
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onScrollToPhotos}
                disabled={!hasPhotos}
                aria-label="Jump to photos"
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] ${
                  hasPhotos
                    ? 'border-white/[0.12] bg-[#16161b] text-[#f2f0ec] hover:bg-[#1e1e25]'
                    : 'cursor-not-allowed border-white/[0.06] text-[#5c5955]'
                }`}
              >
                <Images className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
            <AudioWaveform
              state={state}
              muted={muted}
              audioRef={audioRef}
              barCount={12}
              className="hidden sm:flex"
            />
          </div>
        </div>

        {/* Single-line quiet state caption & live tabular timer */}
        <div className="flex items-center gap-2 text-xs text-[#9a968f]">
          <span>{statusLabel}</span>
          {isConnected && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#cbc7c0]">
                {formatDuration(elapsedSeconds)}
              </span>
            </>
          )}
        </div>
      </div>
    </footer>
  );
}

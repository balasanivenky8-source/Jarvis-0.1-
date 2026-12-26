import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  RotateCcw,
  Smartphone,
  X,
} from 'lucide-react';
import { AudioStreamer } from './lib/audioStreamer';
import { LiveSession } from './lib/liveSession';
import {
  VOICE_OPTIONS,
  type PhotoItem,
  type PhotoShowcase,
  type SessionState,
  type TranscriptEntry,
  type VoiceOption,
  type WebsiteAction,
} from './types/assistant';
import { VoiceOrb } from './components/VoiceOrb';
import { PhotoShowcasePanel } from './components/PhotoShowcasePanel';
import { VoiceDock } from './components/VoiceDock';
import { AndroidApkModal } from './components/AndroidApkModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const ORB_AVATAR_URL = '/src/assets/images/jarvis_voice_orb_1798265977942.jpg';

const SPOKEN_HINTS = [
  '“Show me photos of Kyoto at night”',
  '“What does the James Webb Telescope look like?”',
  '“Pull up pictures of Santorini”',
];

function appendCaptionText(existing: string, chunk: string): string {
  if (!existing) return chunk.trimStart();
  if (!chunk) return existing;
  // Preserve natural spacing when chunks arrive without leading whitespace
  if (/^\s/.test(chunk) || /\s$/.test(existing) || /^[,.;:!?'"’)]/.test(chunk)) {
    return `${existing}${chunk}`;
  }
  return `${existing}${chunk}`;
}

export default function App() {
  const [sessionState, setSessionState] = useState<SessionState>('disconnected');
  const [selectedVoice, setSelectedVoice] = useState<VoiceOption['id']>('Aoede');
  const [muted, setMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [messages, setMessages] = useState<TranscriptEntry[]>([]);
  const [showcases, setShowcases] = useState<PhotoShowcase[]>([]);
  const [activeShowcaseId, setActiveShowcaseId] = useState<string | null>(null);
  const [loadingPhotoQuery, setLoadingPhotoQuery] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<PhotoItem | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [apkModalOpen, setApkModalOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const audioRef = useRef<AudioStreamer>(new AudioStreamer());
  const sessionRef = useRef<LiveSession | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const photoTopRef = useRef<HTMLDivElement>(null);
  const activeUserMsgIdRef = useRef<string | null>(null);
  const activeAssistantMsgIdRef = useRef<string | null>(null);
  const reconnectVoiceTimerRef = useRef<number | null>(null);

  const finalizeLiveTurns = useCallback(() => {
    activeUserMsgIdRef.current = null;
    activeAssistantMsgIdRef.current = null;
    setMessages((prev) =>
      prev.map((m) => (m.isLive ? { ...m, isLive: false } : m))
    );
  }, []);

  const handleInputTranscript = useCallback((text: string) => {
    // Switching from assistant turn to user turn seals the previous assistant caption.
    if (activeAssistantMsgIdRef.current) {
      const assistantId = activeAssistantMsgIdRef.current;
      activeAssistantMsgIdRef.current = null;
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, isLive: false } : m))
      );
    }

    const currentId = activeUserMsgIdRef.current;
    if (!currentId) {
      const newId = `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeUserMsgIdRef.current = newId;
      setMessages((prev) => [
        ...prev,
        {
          id: newId,
          role: 'user',
          text: text.trimStart(),
          timestamp: Date.now(),
          isLive: true,
        },
      ]);
      return;
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === currentId
          ? { ...m, text: appendCaptionText(m.text, text), isLive: true }
          : m
      )
    );
  }, []);

  const handleOutputTranscript = useCallback((text: string) => {
    // Seal any active user caption once JARVIS begins replying.
    if (activeUserMsgIdRef.current) {
      const userId = activeUserMsgIdRef.current;
      activeUserMsgIdRef.current = null;
      setMessages((prev) =>
        prev.map((m) => (m.id === userId ? { ...m, isLive: false } : m))
      );
    }

    const currentId = activeAssistantMsgIdRef.current;
    if (!currentId) {
      const newId = `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeAssistantMsgIdRef.current = newId;
      setMessages((prev) => [
        ...prev,
        {
          id: newId,
          role: 'assistant',
          text: text.trimStart(),
          timestamp: Date.now(),
          isLive: true,
        },
      ]);
      return;
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === currentId
          ? { ...m, text: appendCaptionText(m.text, text), isLive: true }
          : m
      )
    );
  }, []);

  const handlePhotosResult = useCallback((showcase: PhotoShowcase) => {
    setLoadingPhotoQuery(null);
    setShowcases((prev) => [...prev.slice(-4), showcase]);
    setActiveShowcaseId(showcase.id);
    // Scroll smoothly to top so the newly fetched photos sit immediately in view.
    window.setTimeout(() => {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }, 60);
  }, []);

  const handleWebsiteResult = useCallback((action: WebsiteAction) => {
    setMessages((prev) => [
      ...prev,
      {
        id: action.id,
        role: 'assistant',
        text: `Ready whenever you want to open ${action.label}.`,
        timestamp: action.createdAt,
        website: action,
      },
    ]);
  }, []);

  // Initialize LiveSession once on mount and clean up on unmount.
  useEffect(() => {
    const session = new LiveSession(audioRef.current, {
      onStateChange: (next) => {
        setSessionState(next);
        if (next === 'disconnected') {
          setMuted(false);
          finalizeLiveTurns();
        }
      },
      onInputTranscript: handleInputTranscript,
      onOutputTranscript: handleOutputTranscript,
      onTurnComplete: finalizeLiveTurns,
      onInterrupted: finalizeLiveTurns,
      onPhotosLoading: (query) => {
        setLoadingPhotoQuery(query);
        window.setTimeout(() => {
          scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        }, 40);
      },
      onPhotosResult: handlePhotosResult,
      onWebsiteResult: handleWebsiteResult,
      onError: (message) => {
        setErrorMsg(message);
        setLoadingPhotoQuery(null);
      },
    });
    sessionRef.current = session;

    return () => {
      if (reconnectVoiceTimerRef.current !== null) {
        window.clearTimeout(reconnectVoiceTimerRef.current);
      }
      session.disconnect();
      audioRef.current.dispose();
    };
  }, [
    finalizeLiveTurns,
    handleInputTranscript,
    handleOutputTranscript,
    handlePhotosResult,
    handleWebsiteResult,
  ]);

  // Live session timer
  useEffect(() => {
    if (sessionState === 'disconnected' || sessionState === 'connecting') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionState]);

  // Auto-scroll conversation down when new live captions appear (unless photos just loaded)
  useEffect(() => {
    if (messages.length === 0 || loadingPhotoQuery) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distanceFromBottom < 180) {
      container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, loadingPhotoQuery]);

  // Close lightbox on Escape key
  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxPhoto(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxPhoto]);

  // Capture Android Chrome PWA install prompt when available
  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleInstallApp = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
      setApkModalOpen(false);
    }
  }, [installPrompt]);

  const handleToggleConnect = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    setErrorMsg(null);
    if (sessionState === 'disconnected') {
      void session.connect(selectedVoice);
    } else {
      session.disconnect();
    }
  }, [sessionState, selectedVoice]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    sessionRef.current?.setMuted(nextMuted);
  }, [muted]);

  const handleInterrupt = useCallback(() => {
    sessionRef.current?.interruptPlayback();
  }, []);

  const handleVoiceSelect = useCallback(
    (voiceId: VoiceOption['id']) => {
      if (voiceId === selectedVoice) return;
      setSelectedVoice(voiceId);
      setErrorMsg(null);

      // Reconnect smoothly if currently live so the new voice takes effect immediately.
      if (sessionState === 'listening' || sessionState === 'speaking') {
        sessionRef.current?.disconnect();
        if (reconnectVoiceTimerRef.current !== null) {
          window.clearTimeout(reconnectVoiceTimerRef.current);
        }
        reconnectVoiceTimerRef.current = window.setTimeout(() => {
          void sessionRef.current?.connect(voiceId);
        }, 220);
      }
    },
    [selectedVoice, sessionState]
  );

  const handleResetChat = useCallback(() => {
    sessionRef.current?.interruptPlayback();
    finalizeLiveTurns();
    setMessages([]);
    setShowcases([]);
    setActiveShowcaseId(null);
    setLoadingPhotoQuery(null);
    setErrorMsg(null);
  }, [finalizeLiveTurns]);

  const handleScrollToPhotos = useCallback(() => {
    photoTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const hasPhotos = showcases.length > 0 || Boolean(loadingPhotoQuery);
  const isEmpty = messages.length === 0 && !hasPhotos;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#0e0e11] text-[#f2f0ec]">
      {/* Compact single-row Top Bar (3 zones, <= 52px height) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-white/[0.07] bg-[#0e0e11]/95 px-4 backdrop-blur-md sm:px-6">
        <span className="font-display text-[15px] font-semibold tracking-tight text-[#f2f0ec] whitespace-nowrap shrink-0">
          JARVIS AI
        </span>

        {/* Interactive voice selector */}
        <nav
          aria-label="Assistant voice"
          className="flex items-center gap-0.5 rounded-lg bg-[#16161b] p-0.5"
        >
          {VOICE_OPTIONS.map((voice) => {
            const active = selectedVoice === voice.id;
            return (
              <button
                key={voice.id}
                type="button"
                onClick={() => handleVoiceSelect(voice.id)}
                title={`${voice.name} · ${voice.tone}`}
                className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] sm:px-3 ${
                  active
                    ? 'bg-[#25252f] text-[#f2f0ec]'
                    : 'text-[#9a968f] hover:text-[#f2f0ec]'
                }`}
              >
                {voice.name}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setApkModalOpen(true)}
            aria-label="Open Android APK options"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-[#d9a88f] transition-colors hover:bg-white/[0.06] hover:text-[#e6c2ae] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f]"
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            <span>APK</span>
          </button>

          <button
            type="button"
            onClick={handleResetChat}
            disabled={isEmpty}
            aria-label="Clear conversation"
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] ${
              isEmpty
                ? 'cursor-not-allowed text-[#4e4b47]'
                : 'text-[#cbc7c0] hover:bg-white/[0.06] hover:text-[#f2f0ec]'
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Clear</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Stage */}
      <main
        ref={scrollContainerRef}
        className="jarvis-scroll flex-1 overflow-y-auto px-4 sm:px-6"
      >
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col py-4 sm:py-6">
          {/* Non-blocking error notice */}
          {errorMsg && (
            <div
              role="alert"
              className="animate-caption-in mb-4 flex items-start gap-3 rounded-xl border border-[#d9a88f]/30 bg-[#1f1918] px-4 py-3 text-sm text-[#f2dcd0]"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[#d9a88f]"
                aria-hidden="true"
              />
              <p className="flex-1 leading-relaxed">{errorMsg}</p>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="Dismiss error"
                className="shrink-0 rounded-md p-1 text-[#c9a898] hover:bg-white/[0.06] hover:text-[#f2f0ec]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Top-anchored Photo Showcase (Photos ONLY on top, Detailed Info below) */}
          <div ref={photoTopRef}>
            <PhotoShowcasePanel
              showcases={showcases}
              activeShowcaseId={activeShowcaseId}
              onSelectShowcase={setActiveShowcaseId}
              loadingQuery={loadingPhotoQuery}
              onOpenLightbox={setLightboxPhoto}
              onDismiss={() => {
                setShowcases([]);
                setActiveShowcaseId(null);
                setLoadingPhotoQuery(null);
              }}
            />
          </div>

          {/* Empty / Idle Stage */}
          {isEmpty ? (
            <div className="my-auto flex flex-col items-center justify-center py-6 text-center">
              <button
                type="button"
                onClick={handleToggleConnect}
                aria-label="Tap to start talking with JARVIS"
                className="group rounded-full transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f] focus-visible:ring-offset-4 focus-visible:ring-offset-[#0e0e11]"
              >
                <VoiceOrb state={sessionState} audioRef={audioRef} size="hero" />
              </button>

              <h1 className="font-display mt-6 text-2xl font-semibold tracking-tight text-[#f2f0ec] sm:text-3xl">
                {sessionState === 'connecting'
                  ? 'Warming up my voice…'
                  : sessionState === 'listening'
                    ? 'I’m listening. Impress me.'
                    : sessionState === 'speaking'
                      ? 'Hold on, I’m talking.'
                      : 'Hey, stranger. Tap to talk.'}
              </h1>

              <p className="mt-2 max-w-md text-sm leading-relaxed text-[#9a968f]">
                Real-time voice conversation with live captions and instant photo lookup.
                No typing needed—just speak.
              </p>

              {/* Quiet unboxed spoken prompt suggestions */}
              <div className="mt-7 flex flex-col items-center gap-2 text-xs text-[#9a968f]">
                <span className="text-[#c2beb8]">Try saying out loud</span>
                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[#87837d]">
                  {SPOKEN_HINTS.map((hint, idx) => (
                    <span key={hint} className="inline-flex items-center gap-4">
                      <span>{hint}</span>
                      {idx < SPOKEN_HINTS.length - 1 && (
                        <span aria-hidden="true" className="hidden text-[#44423f] sm:inline">
                          ·
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* ChatGPT-Inspired Live Caption Conversation Stream */
            <div className="flex flex-1 flex-col gap-5 pb-4">
              {/* Compact orb header inside conversation when no photos are open */}
              {!hasPhotos && (
                <div className="flex justify-center pt-1 pb-2">
                  <VoiceOrb state={sessionState} audioRef={audioRef} size="compact" />
                </div>
              )}

              {messages.map((entry) => {
                if (entry.role === 'user') {
                  return (
                    <div
                      key={entry.id}
                      className="animate-caption-in flex justify-end"
                    >
                      <div className="max-w-[85%] rounded-2xl bg-[#1b1b22] px-4 py-2.5 text-[15px] leading-relaxed text-[#f2f0ec] sm:max-w-[75%]">
                        <p className="whitespace-pre-wrap break-words">{entry.text}</p>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={entry.id}
                    className="animate-caption-in flex items-start gap-3"
                  >
                    <div className="mt-0.5 h-7 w-7 shrink-0 overflow-hidden rounded-full bg-[#1a1a21]">
                      {!avatarFailed ? (
                        <img
                          src={ORB_AVATAR_URL}
                          alt="JARVIS"
                          referrerPolicy="no-referrer"
                          onError={() => setAvatarFailed(true)}
                          className="h-full w-full scale-[1.28] object-cover"
                        />
                      ) : (
                        <div className="h-full w-full bg-gradient-to-br from-[#e6c2ae] to-[#4a3e38]" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs text-[#9a968f]">
                        <span className="font-medium text-[#d7d4ce]">JARVIS</span>
                        {entry.isLive && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#d9a88f]">Live</span>
                          </>
                        )}
                      </div>

                      <p className="max-w-[68ch] whitespace-pre-wrap break-words text-[15px] leading-relaxed text-[#f2f0ec]">
                        {entry.text}
                      </p>

                      {entry.website && (
                        <a
                          href={entry.website.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex max-w-full items-center gap-3 rounded-xl border border-white/[0.1] bg-[#16161b] px-4 py-3 text-left transition-colors hover:border-[#d9a88f]/45 hover:bg-[#1c1c23] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-[#f2f0ec]">
                              {entry.website.label}
                            </div>
                            <div className="truncate text-xs text-[#9a968f]">
                              {entry.website.hostname}
                            </div>
                          </div>
                          <ExternalLink
                            className="h-4 w-4 shrink-0 text-[#d9a88f]"
                            aria-hidden="true"
                          />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Subtle waiting indicator when connected and user hasn't spoken yet */}
              {messages.length === 0 &&
                (sessionState === 'listening' || sessionState === 'connecting') && (
                  <p className="py-6 text-center text-sm text-[#9a968f]">
                    {sessionState === 'connecting'
                      ? 'Connecting live audio…'
                      : 'Go ahead—say anything and live captions will appear here.'}
                  </p>
                )}
            </div>
          )}
        </div>
      </main>

      {/* Bottom Voice-Only Control Dock */}
      <VoiceDock
        state={sessionState}
        muted={muted}
        elapsedSeconds={elapsedSeconds}
        hasPhotos={hasPhotos}
        audioRef={audioRef}
        onToggleConnect={handleToggleConnect}
        onToggleMute={handleToggleMute}
        onInterrupt={handleInterrupt}
        onScrollToPhotos={handleScrollToPhotos}
      />

      {/* Fullscreen Photo Lightbox */}
      {lightboxPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxPhoto.title}
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/88 p-4 backdrop-blur-sm sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#141418]"
          >
            <button
              type="button"
              onClick={() => setLightboxPhoto(null)}
              aria-label="Close photo preview"
              className="absolute top-3 right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-[#f2f0ec] backdrop-blur-sm transition-colors hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a88f]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="flex min-h-0 flex-1 items-center justify-center bg-[#0c0c0f]">
              <img
                src={lightboxPhoto.imageUrl}
                alt={lightboxPhoto.title}
                referrerPolicy="no-referrer"
                className="max-h-[62dvh] w-full object-contain"
              />
            </div>

            <div className="border-t border-white/[0.08] p-4 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-[#f2f0ec] sm:text-lg">
                  {lightboxPhoto.title}
                </h3>
                <a
                  href={lightboxPhoto.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-[#d9a88f] hover:text-[#e6c2ae]"
                >
                  <span>View on {lightboxPhoto.source}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
              <p className="mt-2 max-h-28 overflow-y-auto text-sm leading-relaxed text-[#d7d4ce]">
                {lightboxPhoto.details}
              </p>
            </div>
          </div>
        </div>
      )}
      {/* Android APK Options Modal */}
      <AndroidApkModal
        open={apkModalOpen}
        onClose={() => setApkModalOpen(false)}
        installPrompt={installPrompt}
        onInstallApp={handleInstallApp}
      />
    </div>
  );
}

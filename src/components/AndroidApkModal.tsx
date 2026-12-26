import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Loader2,
  Smartphone,
  X,
} from 'lucide-react';
import {
  getStoredBackendUrl,
  resolveBackendBaseUrl,
  setStoredBackendUrl,
} from '../lib/liveSession';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface AndroidApkModalProps {
  open: boolean;
  onClose: () => void;
  installPrompt: BeforeInstallPromptEvent | null;
  onInstallApp: () => Promise<void>;
}

export function AndroidApkModal({
  open,
  onClose,
  installPrompt,
  onInstallApp,
}: AndroidApkModalProps) {
  const [serverUrl, setServerUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setServerUrl(getStoredBackendUrl());
    setStatusMsg(null);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const currentOrigin = resolveBackendBaseUrl();

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(currentOrigin);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMsg({
        kind: 'error',
        text: 'Could not copy automatically. Select the URL manually.',
      });
    }
  };

  const handleSaveAndTest = async () => {
    const trimmed = serverUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
      setStoredBackendUrl('');
      setStatusMsg({
        kind: 'ok',
        text: 'Cleared override. Using the default app origin.',
      });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Protocol must be https:// or http://');
      }
    } catch {
      setStatusMsg({
        kind: 'error',
        text: 'Enter a valid full URL starting with https://',
      });
      return;
    }

    setTesting(true);
    setStatusMsg(null);
    try {
      const normalized = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      const res = await fetch(`${normalized}/api/health`, {
        method: 'GET',
      });
      if (!res.ok) {
        throw new Error(`Server responded with ${res.status}`);
      }
      const data = (await res.json()) as { ok?: boolean; configured?: boolean };
      if (!data?.ok) {
        throw new Error('Health check did not return ok.');
      }
      setStoredBackendUrl(normalized);
      setServerUrl(normalized);
      setStatusMsg({
        kind: 'ok',
        text: data.configured
          ? 'Connected and saved for live voice.'
          : 'Server reached, but its API key is not configured yet.',
      });
    } catch (err) {
      setStoredBackendUrl(trimmed);
      setStatusMsg({
        kind: 'error',
        text: `Saved URL, but health check failed (${
          err instanceof Error ? err.message : 'unreachable'
        }).`,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Android APK setup"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl border border-white/[0.1] bg-[#141418] p-5 text-[#f2f0ec] shadow-2xl sm:rounded-2xl sm:p-6"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-5 w-5 text-[#d9a88f]" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold text-[#f2f0ec]">
              Android APK
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Android APK dialog"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#9a968f] transition-colors hover:bg-white/[0.06] hover:text-[#f2f0ec]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-sm leading-relaxed text-[#a8a49d]">
          Install JARVIS AI on your Android phone right away, or build the standalone
          <span className="font-mono text-[13px] text-[#e6dfd6]"> JARVIS-AI.apk</span> via
          GitHub Actions.
        </p>

        {/* Quick Install Option */}
        <div className="mt-5 border-t border-white/[0.07] pt-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-[#f2f0ec]">
                Quick Android install
              </h3>
              <p className="mt-0.5 text-xs text-[#9a968f]">
                {installPrompt
                  ? 'Add JARVIS AI directly to your home screen.'
                  : 'In Chrome on Android, open menu and tap Add to Home screen.'}
              </p>
            </div>
            {installPrompt && (
              <button
                type="button"
                onClick={() => void onInstallApp()}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#d9a88f] px-3.5 text-xs font-semibold text-[#0e0e11] transition-colors hover:bg-[#e6c2ae]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Install</span>
              </button>
            )}
          </div>
        </div>

        {/* GitHub Actions APK Build Summary */}
        <div className="mt-4 border-t border-white/[0.07] pt-4">
          <h3 className="text-sm font-medium text-[#f2f0ec]">
            GitHub Actions APK build
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#9a968f]">
            Sync this app to GitHub, set repository variable{' '}
            <span className="font-mono text-[#d9a88f]">BACKEND_URL</span> to the URL below,
            then download <span className="font-mono text-[#e6dfd6]">JARVIS-AI.apk</span>{' '}
            from Actions artifacts or Releases.
          </p>

          <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0e0e11] px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#cbc7c0]">
              {currentOrigin}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyOrigin()}
              aria-label="Copy backend URL"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-[#d9a88f] transition-colors hover:bg-white/[0.06]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Server URL Override for packaged APK */}
        <div className="mt-4 border-t border-white/[0.07] pt-4">
          <label
            htmlFor="apk-backend-url"
            className="block text-sm font-medium text-[#f2f0ec]"
          >
            APK server URL
          </label>
          <p className="mt-0.5 text-xs text-[#9a968f]">
            Optional override used inside the installed APK to reach the live voice server.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <input
              id="apk-backend-url"
              type="url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://your-jarvis-app.run.app"
              className="h-11 min-w-0 flex-1 rounded-xl border border-white/[0.1] bg-[#0e0e11] px-3 text-xs text-[#f2f0ec] placeholder:text-[#63605b] focus:border-[#d9a88f]/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSaveAndTest()}
              disabled={testing}
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-white/[0.12] bg-[#1e1e26] px-4 text-xs font-medium text-[#f2f0ec] transition-colors hover:bg-[#272731] disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                'Save'
              )}
            </button>
          </div>
          {statusMsg && (
            <p
              className={`mt-2 text-xs ${
                statusMsg.kind === 'ok' ? 'text-[#d9a88f]' : 'text-[#f0a599]'
              }`}
            >
              {statusMsg.text}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

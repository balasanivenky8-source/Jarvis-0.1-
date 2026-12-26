import type { PhotoShowcase, SessionState, WebsiteAction } from '../types/assistant';
import { AudioStreamer } from './audioStreamer';

export const BACKEND_URL_STORAGE_KEY = 'jarvis_backend_url';

export interface LiveSessionHandlers {
  onStateChange: (state: SessionState) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onPhotosLoading: (query: string) => void;
  onPhotosResult: (showcase: PhotoShowcase) => void;
  onWebsiteResult: (action: WebsiteAction) => void;
  onError: (message: string) => void;
}

interface ServerMessage {
  type: string;
  data?: string;
  text?: string;
  message?: string;
  query?: string;
  name?: string;
  payload?: unknown;
}

export function getStoredBackendUrl(): string {
  try {
    return (window.localStorage.getItem(BACKEND_URL_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredBackendUrl(url: string): void {
  try {
    const cleaned = url.trim().replace(/\/+$/, '');
    if (cleaned) {
      window.localStorage.setItem(BACKEND_URL_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function resolveBackendBaseUrl(): string {
  const stored = getStoredBackendUrl();
  if (stored) return stored;

  const envUrl = (import.meta.env.VITE_BACKEND_URL as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');

  return window.location.origin;
}

function isPackagedMobileOrigin(): boolean {
  const proto = window.location.protocol;
  const host = window.location.hostname;
  return (
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    proto === 'file:' ||
    (host === 'localhost' && window.location.port === '')
  );
}

/**
 * LiveSession manages the full-duplex WebSocket connection to our server-side
 * Gemini Live bridge, with keepalive pings, automatic transient reconnect,
 * accurate error reporting, and Android APK backend URL support.
 */
export class LiveSession {
  private ws: WebSocket | null = null;
  private audio: AudioStreamer;
  private handlers: LiveSessionHandlers;
  private state: SessionState = 'disconnected';
  private intentionalClose = false;
  private hasPendingAudioChunk = false;
  private receivedExplicitError = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private currentVoice = 'Aoede';

  private static readonly MAX_RECONNECT_ATTEMPTS = 2;

  constructor(audio: AudioStreamer, handlers: LiveSessionHandlers) {
    this.audio = audio;
    this.handlers = handlers;

    this.audio.setCallbacks({
      onChunk: (base64Pcm16) => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN && this.state !== 'disconnected') {
          this.ws.send(
            JSON.stringify({
              type: 'audio',
              audio: base64Pcm16,
              mimeType: 'audio/pcm;rate=16000',
            })
          );
        }
      },
      onPlaybackIdle: () => {
        if (this.state === 'speaking') {
          this.setState('listening');
        }
      },
    });
  }

  public getState(): SessionState {
    return this.state;
  }

  public async connect(voiceName: string): Promise<void> {
    if (this.state === 'connecting' || this.state === 'listening' || this.state === 'speaking') {
      return;
    }

    this.clearTimers();
    this.intentionalClose = false;
    this.receivedExplicitError = false;
    this.reconnectAttempts = 0;
    this.currentVoice = voiceName;
    this.setState('connecting');

    try {
      await this.audio.startCapture();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Please allow microphone access to talk with JARVIS.'
            : err.message
          : 'Could not start microphone capture.';
      this.audio.dispose();
      this.setState('disconnected');
      this.handlers.onError(msg);
      return;
    }

    this.openSocket();
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.clearTimers();
    this.audio.interrupt();
    if (this.ws) {
      try {
        this.ws.close(1000, 'User ended session');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.audio.dispose();
    this.setState('disconnected');
  }

  public interruptPlayback(): void {
    this.audio.interrupt();
    this.hasPendingAudioChunk = false;
    if (this.state === 'speaking') {
      this.setState('listening');
    }
    this.handlers.onInterrupted();
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  private buildWebSocketUrl(voiceName: string): string {
    const base = resolveBackendBaseUrl();
    try {
      const parsed = new URL(base);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const basePath = parsed.pathname.replace(/\/+$/, '');
      return `${wsProtocol}//${parsed.host}${basePath}/ws/live?voice=${encodeURIComponent(voiceName)}`;
    } catch {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${protocol}//${window.location.host}/ws/live?voice=${encodeURIComponent(voiceName)}`;
    }
  }

  private openSocket(): void {
    if (this.intentionalClose) return;

    const wsUrl = this.buildWebSocketUrl(this.currentVoice);
    let socket: WebSocket;

    try {
      socket = new WebSocket(wsUrl);
    } catch (err) {
      this.audio.dispose();
      this.setState('disconnected');
      this.handlers.onError(
        err instanceof Error ? err.message : 'Unable to open live voice connection.'
      );
      return;
    }

    this.ws = socket;
    let opened = false;

    socket.onopen = () => {
      opened = true;
      this.clearPing();
      this.pingTimer = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20000);
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        this.handleServerMessage(msg);
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      // Actual user-facing error handling runs in onclose so we can inspect close reason & retry cleanly.
    };

    socket.onclose = (event) => {
      this.clearPing();
      if (this.ws === socket) {
        this.ws = null;
      }

      if (this.intentionalClose) {
        this.audio.dispose();
        this.setState('disconnected');
        return;
      }

      // Attempt automatic seamless reconnect for transient network/proxy drops.
      const shouldRetry =
        !this.receivedExplicitError &&
        this.reconnectAttempts < LiveSession.MAX_RECONNECT_ATTEMPTS &&
        !isPackagedMobileOriginWithoutServer();

      if (shouldRetry) {
        this.reconnectAttempts += 1;
        this.setState('connecting');
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          if (!this.intentionalClose) {
            this.openSocket();
          }
        }, opened ? 700 : 1200);
        return;
      }

      this.audio.dispose();
      this.setState('disconnected');

      if (!this.receivedExplicitError) {
        if (isPackagedMobileOriginWithoutServer()) {
          this.handlers.onError(
            'Android APK needs your live server URL. Tap APK in the top bar and save your hosted JARVIS AI HTTPS URL.'
          );
        } else if (event.reason && event.code !== 1000 && event.code !== 1005) {
          this.handlers.onError(event.reason);
        } else {
          this.handlers.onError(
            'Could not reach the live voice server. Tap the microphone to reconnect.'
          );
        }
      }
    };
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'ready': {
        this.reconnectAttempts = 0;
        this.setState('listening');
        break;
      }

      case 'pong': {
        break;
      }

      case 'audio': {
        if (typeof msg.data === 'string' && msg.data.length > 0) {
          this.hasPendingAudioChunk = true;
          if (this.state !== 'speaking') {
            this.setState('speaking');
          }
          this.audio.playPcm24k(msg.data);
        }
        break;
      }

      case 'input_transcript': {
        if (typeof msg.text === 'string' && msg.text.length > 0) {
          this.handlers.onInputTranscript(msg.text);
        }
        break;
      }

      case 'output_transcript': {
        if (typeof msg.text === 'string' && msg.text.length > 0) {
          this.handlers.onOutputTranscript(msg.text);
        }
        break;
      }

      case 'interrupted': {
        this.audio.interrupt();
        this.hasPendingAudioChunk = false;
        this.setState('listening');
        this.handlers.onInterrupted();
        break;
      }

      case 'turn_complete': {
        this.hasPendingAudioChunk = false;
        this.audio.notifyTurnComplete();
        this.handlers.onTurnComplete();
        if (!this.audio.hasActivePlayback() && this.state === 'speaking') {
          this.setState('listening');
        }
        break;
      }

      case 'tool_pending': {
        if (msg.name === 'showTopicPhotos' && typeof msg.query === 'string') {
          this.handlers.onPhotosLoading(msg.query);
        }
        break;
      }

      case 'tool_result_photos': {
        if (msg.payload) {
          this.handlers.onPhotosResult(msg.payload as PhotoShowcase);
        }
        break;
      }

      case 'tool_result_website': {
        if (msg.payload) {
          this.handlers.onWebsiteResult(msg.payload as WebsiteAction);
        }
        break;
      }

      case 'error': {
        this.receivedExplicitError = true;
        if (typeof msg.message === 'string') {
          this.handlers.onError(msg.message);
        }
        break;
      }

      case 'closed': {
        if (!this.intentionalClose && !this.hasPendingAudioChunk) {
          this.ws?.close();
        }
        break;
      }

      default:
        break;
    }
  }

  private clearPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setState(next: SessionState): void {
    if (this.state === next) return;
    this.state = next;
    this.handlers.onStateChange(next);
  }
}

function isPackagedMobileOriginWithoutServer(): boolean {
  return (
    isPackagedMobileOrigin() &&
    !getStoredBackendUrl() &&
    !(import.meta.env.VITE_BACKEND_URL as string | undefined)?.trim()
  );
}

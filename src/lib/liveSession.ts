import type { PhotoShowcase, SessionState, WebsiteAction } from '../types/assistant';
import { AudioStreamer } from './audioStreamer';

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

/**
 * LiveSession manages the full-duplex WebSocket connection to our server-side
 * Gemini Live bridge, coordinating AudioStreamer state transitions and tool results.
 */
export class LiveSession {
  private ws: WebSocket | null = null;
  private audio: AudioStreamer;
  private handlers: LiveSessionHandlers;
  private state: SessionState = 'disconnected';
  private intentionalClose = false;
  private hasPendingAudioChunk = false;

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

    this.intentionalClose = false;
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

    const configuredBackend = (
      import.meta.env.VITE_BACKEND_URL as string | undefined
    )?.trim();
    let wsUrl: string;
    if (configuredBackend) {
      try {
        const parsed = new URL(configuredBackend);
        const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        const basePath = parsed.pathname.replace(/\/+$/, '');
        wsUrl = `${wsProtocol}//${parsed.host}${basePath}/ws/live?voice=${encodeURIComponent(voiceName)}`;
      } catch {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsUrl = `${protocol}//${window.location.host}/ws/live?voice=${encodeURIComponent(voiceName)}`;
      }
    } else {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = `${protocol}//${window.location.host}/ws/live?voice=${encodeURIComponent(voiceName)}`;
    }

    try {
      this.ws = new WebSocket(wsUrl);
    } catch (err) {
      this.audio.dispose();
      this.setState('disconnected');
      this.handlers.onError(
        err instanceof Error ? err.message : 'Unable to open live voice connection.'
      );
      return;
    }

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        this.handleServerMessage(msg);
      } catch {
        // Ignore malformed frames
      }
    };

    this.ws.onerror = () => {
      if (!this.intentionalClose) {
        this.handlers.onError('Live voice connection lost. Please try reconnecting.');
      }
    };

    this.ws.onclose = (event) => {
      this.ws = null;
      this.audio.dispose();
      if (!this.intentionalClose) {
        if (event.reason && event.code !== 1000 && event.code !== 1005) {
          this.handlers.onError(event.reason);
        }
      }
      this.setState('disconnected');
    };
  }

  public disconnect(): void {
    this.intentionalClose = true;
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

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'ready': {
        this.setState('listening');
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
        if (typeof msg.message === 'string') {
          this.handlers.onError(msg.message);
        }
        break;
      }

      case 'closed': {
        if (!this.intentionalClose && !this.hasPendingAudioChunk) {
          this.disconnect();
        }
        break;
      }

      default:
        break;
    }
  }

  private setState(next: SessionState): void {
    if (this.state === next) return;
    this.state = next;
    this.handlers.onStateChange(next);
  }
}

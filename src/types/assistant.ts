export type SessionState = 'disconnected' | 'connecting' | 'listening' | 'speaking';

export interface VoiceOption {
  id: 'Aoede' | 'Kore' | 'Zephyr';
  name: string;
  tone: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  { id: 'Aoede', name: 'Aoede', tone: 'Witty & breezy' },
  { id: 'Kore', name: 'Kore', tone: 'Warm & bold' },
  { id: 'Zephyr', name: 'Zephyr', tone: 'Bright & playful' },
];

export interface PhotoItem {
  id: string;
  title: string;
  shortNote: string;
  details: string;
  imageUrl: string;
  thumbnailUrl: string;
  pageUrl: string;
  width?: number;
  height?: number;
  source: string;
}

export interface PhotoShowcase {
  id: string;
  query: string;
  title: string;
  overview: string;
  photos: PhotoItem[];
  fetchedAt: number;
}

export interface WebsiteAction {
  id: string;
  url: string;
  label: string;
  hostname: string;
  createdAt: number;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  isLive?: boolean;
  website?: WebsiteAction;
}

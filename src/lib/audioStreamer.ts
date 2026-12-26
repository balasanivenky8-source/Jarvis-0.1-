/**
 * AudioStreamer handles full-duplex raw PCM16 audio I/O for the Gemini Live API:
 * - Mic capture resampled to 16kHz mono PCM16 (little-endian) base64 chunks
 * - Gapless 24kHz mono PCM16 playback with instant barge-in interruption
 * - Real-time AnalyserNode energy & frequency sampling for live waveform UI
 */
export class AudioStreamer {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private inputFreqData: Uint8Array<ArrayBuffer> | null = null;
  private outputFreqData: Uint8Array<ArrayBuffer> | null = null;

  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private muted = false;
  private playbackDrainTimer: number | null = null;
  private onChunkCallback: ((base64Pcm16: string) => void) | null = null;
  private onPlaybackIdleCallback: (() => void) | null = null;

  public setCallbacks(opts: {
    onChunk: (base64Pcm16: string) => void;
    onPlaybackIdle: () => void;
  }): void {
    this.onChunkCallback = opts.onChunk;
    this.onPlaybackIdleCallback = opts.onPlaybackIdle;
  }

  public async startCapture(): Promise<void> {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone access is not supported in this browser.');
    }

    // Create both contexts inside the user gesture call chain for Safari/mobile reliability.
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!this.outputCtx || this.outputCtx.state === 'closed') {
      try {
        this.outputCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.outputCtx = new AudioCtx();
      }
      this.outputAnalyser = this.outputCtx.createAnalyser();
      this.outputAnalyser.fftSize = 128;
      this.outputAnalyser.smoothingTimeConstant = 0.72;
      this.outputFreqData = new Uint8Array(
        new ArrayBuffer(this.outputAnalyser.frequencyBinCount)
      );
      this.outputAnalyser.connect(this.outputCtx.destination);
    }
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    try {
      this.inputCtx = new AudioCtx({ sampleRate: 16000 });
    } catch {
      this.inputCtx = new AudioCtx();
    }
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.mediaStream);
    this.inputAnalyser = this.inputCtx.createAnalyser();
    this.inputAnalyser.fftSize = 128;
    this.inputAnalyser.smoothingTimeConstant = 0.68;
    this.inputFreqData = new Uint8Array(
      new ArrayBuffer(this.inputAnalyser.frequencyBinCount)
    );

    // 2048 samples @ 16kHz ~= 128ms per chunk for responsive live streaming.
    this.processorNode = this.inputCtx.createScriptProcessor(2048, 1, 1);

    // Route through a zero-gain node so ScriptProcessor runs without feeding mic back to speakers.
    this.silentGainNode = this.inputCtx.createGain();
    this.silentGainNode.gain.value = 0;

    this.sourceNode.connect(this.inputAnalyser);
    this.inputAnalyser.connect(this.processorNode);
    this.processorNode.connect(this.silentGainNode);
    this.silentGainNode.connect(this.inputCtx.destination);

    const nativeRate = this.inputCtx.sampleRate;

    this.processorNode.onaudioprocess = (event) => {
      if (this.muted || !this.onChunkCallback) return;
      const inputData = event.inputBuffer.getChannelData(0);
      const resampled =
        Math.abs(nativeRate - 16000) > 50
          ? this.downsampleTo16k(inputData, nativeRate)
          : inputData;
      const base64 = this.float32ToPcm16Base64(resampled);
      this.onChunkCallback(base64);
    };
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public playPcm24k(base64Data: string): void {
    if (!this.outputCtx || !this.outputAnalyser) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.outputCtx = new AudioCtx({ sampleRate: 24000 });
      this.outputAnalyser = this.outputCtx.createAnalyser();
      this.outputAnalyser.fftSize = 128;
      this.outputAnalyser.smoothingTimeConstant = 0.72;
      this.outputFreqData = new Uint8Array(
        new ArrayBuffer(this.outputAnalyser.frequencyBinCount)
      );
      this.outputAnalyser.connect(this.outputCtx.destination);
    }

    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }

    if (this.playbackDrainTimer !== null) {
      window.clearTimeout(this.playbackDrainTimer);
      this.playbackDrainTimer = null;
    }

    const pcmBytes = this.base64ToUint8Array(base64Data);
    const sampleCount = Math.floor(pcmBytes.byteLength / 2);
    if (sampleCount <= 0) return;

    const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
    const audioBuffer = this.outputCtx.createBuffer(1, sampleCount, 24000);
    const channelData = audioBuffer.getChannelData(0);

    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const source = this.outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputAnalyser);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.scheduleIdleCheck();
      }
    };

    source.start(startAt);
  }

  public notifyTurnComplete(): void {
    if (this.activeSources.size === 0) {
      this.scheduleIdleCheck();
    }
  }

  public interrupt(): void {
    if (this.playbackDrainTimer !== null) {
      window.clearTimeout(this.playbackDrainTimer);
      this.playbackDrainTimer = null;
    }
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // node may already have stopped
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
  }

  public hasActivePlayback(): boolean {
    return this.activeSources.size > 0;
  }

  public getInputEnergy(): number {
    if (this.muted || !this.inputAnalyser || !this.inputFreqData) return 0;
    this.inputAnalyser.getByteFrequencyData(this.inputFreqData);
    return this.computeAverageNormalized(this.inputFreqData, 20);
  }

  public getOutputEnergy(): number {
    if (!this.outputAnalyser || !this.outputFreqData || this.activeSources.size === 0) {
      return 0;
    }
    this.outputAnalyser.getByteFrequencyData(this.outputFreqData);
    return this.computeAverageNormalized(this.outputFreqData, 24);
  }

  public sampleBars(source: 'input' | 'output', barCount: number): number[] {
    const analyser = source === 'input' ? this.inputAnalyser : this.outputAnalyser;
    const data = source === 'input' ? this.inputFreqData : this.outputFreqData;
    const blocked =
      !analyser ||
      !data ||
      (source === 'input' && this.muted) ||
      (source === 'output' && this.activeSources.size === 0);

    if (blocked) {
      return Array.from({ length: barCount }, () => 0);
    }

    analyser.getByteFrequencyData(data);
    const out: number[] = [];
    const usableBins = Math.min(data.length, 32);
    const step = usableBins / barCount;

    for (let i = 0; i < barCount; i++) {
      const start = Math.floor(i * step);
      const end = Math.max(start + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = start; j < end && j < usableBins; j++) {
        sum += data[j];
      }
      out.push(Math.min(1, sum / ((end - start) * 210)));
    }
    return out;
  }

  public dispose(): void {
    this.interrupt();

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      this.processorNode.disconnect();
      this.processorNode = null;
    }
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
    if (this.inputAnalyser) {
      this.inputAnalyser.disconnect();
      this.inputAnalyser = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.inputCtx && this.inputCtx.state !== 'closed') {
      void this.inputCtx.close();
    }
    this.inputCtx = null;

    if (this.outputAnalyser) {
      this.outputAnalyser.disconnect();
      this.outputAnalyser = null;
    }
    if (this.outputCtx && this.outputCtx.state !== 'closed') {
      void this.outputCtx.close();
    }
    this.outputCtx = null;

    this.inputFreqData = null;
    this.outputFreqData = null;
    this.nextStartTime = 0;
  }

  private scheduleIdleCheck(): void {
    if (this.playbackDrainTimer !== null) {
      window.clearTimeout(this.playbackDrainTimer);
    }
    const remainingMs = this.outputCtx
      ? Math.max(60, (this.nextStartTime - this.outputCtx.currentTime) * 1000 + 80)
      : 80;
    this.playbackDrainTimer = window.setTimeout(() => {
      this.playbackDrainTimer = null;
      if (this.activeSources.size === 0) {
        this.onPlaybackIdleCallback?.();
      }
    }, Math.min(remainingMs, 1500));
  }

  private computeAverageNormalized(data: Uint8Array<ArrayBuffer>, binLimit: number): number {
    const count = Math.min(data.length, binLimit);
    if (count === 0) return 0;
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += data[i];
    }
    return Math.min(1, sum / (count * 165));
  }

  private downsampleTo16k(buffer: Float32Array, sourceRate: number): Float32Array {
    if (sourceRate <= 16000) return buffer;
    const ratio = sourceRate / 16000;
    const outLength = Math.floor(buffer.length / ratio);
    const result = new Float32Array(outLength);
    let offsetResult = 0;
    let offsetBuffer = 0;

    while (offsetResult < outLength) {
      const nextOffset = Math.min(buffer.length, Math.round((offsetResult + 1) * ratio));
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffset; i++) {
        accum += buffer[i];
        count++;
      }
      result[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffset;
    }

    return result;
  }

  private float32ToPcm16Base64(samples: Float32Array): string {
    const buffer = new ArrayBuffer(samples.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    }
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  private base64ToUint8Array(base64: string): Uint8Array {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
}

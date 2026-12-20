import type { SimulationEvent } from '../engine/types';

const BGM_URL = './audio/bgm-christmas-loop.m4a';
const BGM_TARGET_VOLUME = 0.42;
// Tiny valid 1-sample silent PCM WAV used once on iOS Safari gestures to promote the audio session to playback
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
  };
}

function enablePlaybackAudioSession(): void {
  const nav = navigator as NavigatorWithAudioSession;
  if (!nav.audioSession) return;
  try {
    // Re-assign unconditionally inside user gestures in case a pre-gesture assignment was ignored by Safari
    nav.audioSession.type = 'playback';
  } catch {
    // Ignore unsupported audioSession transitions
  }
}

function decodeAudioBufferCompat(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const done = (buf: AudioBuffer): void => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      const maybePromise = ctx.decodeAudioData(raw, done, fail);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(done, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}

/**
 * Holiday Web Audio soundscape:
 * - Seamless stereo concert-hall background music loop (with smooth fade-in/out & gapless trim)
 * - Soft filtered snow-rustle when shaking off snow
 * - Delicate celesta / music-box chimes as each lighting circuit awakens
 * - Warm harmonic arpeggio when full illumination completes
 * Unlocks reliably on iOS Safari (including when the physical Silent Switch is on).
 */
export class HolidaySoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private bgmRawPromise: Promise<ArrayBuffer | null> | null = null;
  private bgmBuffer: AudioBuffer | null = null;
  private bgmDecoding = false;
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private fallbackAudio: HTMLAudioElement | null = null;
  private iosSessionAudio: HTMLAudioElement | null = null;
  private readonly needsIosSessionKick: boolean;
  private silentPulsePlayed = false;
  private iosSessionUnlocked = false;
  private iosSessionPending = false;
  private readonly stateListeners = new Set<() => void>();
  private muted = false;
  private pageHidden = false;
  private lastSnowSoundAt = 0;
  private lastSparkleSoundAt = 0;

  constructor() {
    enablePlaybackAudioSession();
    const nav = typeof navigator !== 'undefined' ? (navigator as NavigatorWithAudioSession) : null;
    const hasNativeAudioSession = Boolean(nav?.audioSession);
    const ua = nav ? nav.userAgent : '';
    const maxTouch = nav ? nav.maxTouchPoints : 0;
    const isIos = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouch > 1);
    // Only need the legacy silent <audio> probe on older iOS lacking navigator.audioSession
    this.needsIosSessionKick = isIos && !hasNativeAudioSession;
    if (this.needsIosSessionKick && typeof Audio !== 'undefined') {
      const probe = new Audio(SILENT_WAV_DATA_URI);
      probe.setAttribute('playsinline', '');
      probe.preload = 'auto';
      this.iosSessionAudio = probe;
    } else {
      this.iosSessionUnlocked = true;
    }
  }

  public onStateChange(listener: () => void): void {
    this.stateListeners.add(listener);
  }

  private notifyStateChange(): void {
    for (const listener of this.stateListeners) {
      listener();
    }
  }

  public preloadBgm(): void {
    if (!this.bgmRawPromise) {
      this.bgmRawPromise = fetch(BGM_URL)
        .then((res) => {
          if (!res.ok) {
            this.bgmRawPromise = null;
            return null;
          }
          return res.arrayBuffer();
        })
        .catch(() => {
          this.bgmRawPromise = null;
          return null;
        });
      void this.predecodeBgmOffline();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Returns true once browser audio output is actively running and producing sound (not blocked by autoplay).
   */
  public isAudioActive(): boolean {
    if (this.muted || this.pageHidden) return false;
    if (this.fallbackAudio && !this.fallbackAudio.paused) return true;
    return Boolean(
      this.ctx &&
        this.ctx.state === 'running' &&
        (!this.needsIosSessionKick || this.iosSessionUnlocked) &&
        (this.bgmSource || this.bgmBuffer),
    );
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    this.syncBgmGain(0.35);
    this.syncFallbackAudio();
    if (!nextMuted && !this.pageHidden) {
      this.unlock();
    }
    this.notifyStateChange();
  }

  public setPageHidden(hidden: boolean): void {
    this.pageHidden = hidden;
    this.syncFallbackAudio();
    if (!this.ctx) return;
    if (hidden) {
      if (this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    } else if (!this.muted) {
      enablePlaybackAudioSession();
      if (this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {});
      }
      this.syncBgmGain(0.35);
    }
  }

  public unlock(): void {
    this.preloadBgm();
    if (this.muted || this.pageHidden) return;

    // Fast path ONLY when hardware context, playback session, and BGM are all confirmed active
    if (
      this.ctx &&
      this.ctx.state === 'running' &&
      this.iosSessionUnlocked &&
      (this.bgmSource || this.fallbackAudio)
    ) {
      this.syncFallbackAudio();
      return;
    }

    // 1. Promote iOS Safari audio session to 'playback' inside the direct user gesture
    //    so sound plays even when the iPhone physical Silent Switch is toggled on.
    enablePlaybackAudioSession();

    const ctx = this.ensureContext();
    if (!ctx) {
      this.startFallbackAudio();
      return;
    }

    // 2. Call ctx.resume() FIRST and synchronously inside the user gesture stack
    const resumePromise =
      ctx.state !== 'running'
        ? ctx.resume().catch(() => {
            // Will retry on next qualifying tap/click
          })
        : null;

    // 3. Synchronously play a 1-sample silent Web Audio pulse + start pre-decoded BGM node
    //    inside the exact same user-gesture call stack so iOS Safari unlocks hardware immediately.
    if (!this.silentPulsePlayed || ctx.state !== 'running') {
      this.playSilentUnlockPulse(ctx);
      this.silentPulsePlayed = true;
    }

    if (this.bgmBuffer) {
      this.ensureBgmPlaying(ctx);
    }

    // 4. Kick preloaded silent HTMLAudioElement once on older iOS lacking navigator.audioSession
    this.kickIosAudioSessionOnce();

    // 5. If BGM isn't decoded yet, decode and start as soon as context is running
    const ensureStarted = (): void => {
      if (this.muted || this.pageHidden) return;
      if (this.bgmBuffer) {
        this.ensureBgmPlaying(ctx);
        if (ctx.state === 'running') {
          this.syncBgmGain(0.8);
        }
      } else {
        void this.decodeAndStartBgm(ctx);
      }
    };

    if (resumePromise) {
      void resumePromise.then(() => {
        ensureStarted();
        this.notifyStateChange();
      });
    } else {
      ensureStarted();
      this.notifyStateChange();
    }
  }

  public handleEvents(events: readonly SimulationEvent[]): void {
    if (this.muted || events.length === 0) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    let maxSnowIntensity = 0;

    for (const ev of events) {
      switch (ev.kind) {
        case 'snow_burst':
          maxSnowIntensity = Math.max(maxSnowIntensity, ev.intensity);
          break;
        case 'snow_cleared':
          this.playBellChord(ctx, [523.25, 659.25, 783.99, 1046.5], 0.06, 0.14, 1.35);
          break;
        case 'circuit_garland':
          this.playBellNote(ctx, 523.25, now, 0.11, 0.9);
          this.playBellNote(ctx, 659.25, now + 0.08, 0.09, 0.9);
          break;
        case 'circuit_marquee':
          this.playBellNote(ctx, 659.25, now, 0.11, 0.95);
          this.playBellNote(ctx, 783.99, now + 0.08, 0.1, 0.95);
          break;
        case 'circuit_pavilion':
          this.playBellNote(ctx, 783.99, now, 0.11, 1.0);
          this.playBellNote(ctx, 987.77, now + 0.08, 0.1, 1.0);
          break;
        case 'circuit_star':
          this.playBellNote(ctx, 1046.5, now, 0.12, 1.2);
          this.playBellNote(ctx, 1318.51, now + 0.09, 0.11, 1.25);
          break;
        case 'fully_lit':
          this.playBellChord(ctx, [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98], 0.075, 0.12, 2.0);
          break;
        case 'sparkle_burst':
          if (now - this.lastSparkleSoundAt > 0.24) {
            this.lastSparkleSoundAt = now;
            const pool = [1046.5, 1174.66, 1318.51, 1567.98, 1760];
            const pick = pool[Math.floor(Math.random() * pool.length)] ?? 1318.51;
            this.playBellNote(ctx, pick, now, 0.045 * ev.intensity, 0.65);
          }
          break;
      }
    }

    if (maxSnowIntensity > 0 && now - this.lastSnowSoundAt > 0.085) {
      this.lastSnowSoundAt = now;
      this.playSnowRustle(ctx, maxSnowIntensity);
    }
  }

  private async predecodeBgmOffline(): Promise<void> {
    if (this.bgmBuffer || this.bgmDecoding) return;
    const OfflineCtor =
      window.OfflineAudioContext ??
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    if (!OfflineCtor) return;

    this.bgmDecoding = true;
    try {
      const raw = await this.bgmRawPromise;
      if (!raw || this.bgmBuffer) return;
      const offline = new OfflineCtor(2, 1, 44100);
      const decoded = await decodeAudioBufferCompat(offline as unknown as AudioContext, raw.slice(0));
      this.bgmBuffer = decoded;
      if (this.ctx && this.ctx.state === 'running' && !this.muted && !this.pageHidden) {
        this.ensureBgmPlaying(this.ctx);
      }
    } catch {
      // Will decode on the live AudioContext once unlocked
    } finally {
      this.bgmDecoding = false;
    }
  }

  private kickIosAudioSessionOnce(): void {
    if (this.iosSessionUnlocked || this.iosSessionPending || !this.iosSessionAudio) return;
    this.iosSessionPending = true;
    try {
      const probe = this.iosSessionAudio;
      probe.currentTime = 0;
      const playPromise = probe.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            this.iosSessionUnlocked = true;
            this.iosSessionPending = false;
          })
          .catch(() => {
            // Allow retry on subsequent qualifying gestures (e.g. click)
            this.iosSessionPending = false;
          });
      } else {
        this.iosSessionUnlocked = true;
        this.iosSessionPending = false;
      }
    } catch {
      this.iosSessionPending = false;
    }
  }

  private playSilentUnlockPulse(ctx: AudioContext): void {
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context cannot start a node yet
    }
  }

  private startFallbackAudio(): void {
    if (this.muted || this.pageHidden) return;
    if (!this.fallbackAudio) {
      const el = new Audio(BGM_URL);
      el.loop = true;
      el.preload = 'auto';
      el.volume = BGM_TARGET_VOLUME;
      el.setAttribute('playsinline', '');
      this.fallbackAudio = el;
    }
    if (this.fallbackAudio.paused) {
      void this.fallbackAudio.play().catch(() => {
        // Retry on next gesture
      });
    }
  }

  private syncFallbackAudio(): void {
    if (!this.fallbackAudio) return;
    if (this.muted || this.pageHidden) {
      this.fallbackAudio.pause();
    } else if (this.fallbackAudio.paused) {
      void this.fallbackAudio.play().catch(() => {});
    }
  }

  private async decodeAndStartBgm(ctx: AudioContext): Promise<void> {
    if (this.bgmBuffer || this.bgmDecoding) return;
    this.bgmDecoding = true;
    try {
      this.preloadBgm();
      const raw = await this.bgmRawPromise;
      if (!raw) return;
      // Copy buffer so decodeAudioData can safely detach its ArrayBuffer
      const decoded = await decodeAudioBufferCompat(ctx, raw.slice(0));
      this.bgmBuffer = decoded;
      if (!this.muted && !this.pageHidden && ctx.state === 'running') {
        this.ensureBgmPlaying(ctx);
      }
    } catch {
      // Fallback to native HTMLAudioElement if Web Audio decoding fails on a specific mobile browser
      this.startFallbackAudio();
    } finally {
      this.bgmDecoding = false;
    }
  }

  private ensureBgmPlaying(ctx: AudioContext): void {
    if (!this.bgmBuffer || this.bgmSource) return;

    const gain = this.bgmGain ?? ctx.createGain();
    if (!this.bgmGain) {
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.connect(ctx.destination);
      this.bgmGain = gain;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.bgmBuffer;
    src.loop = true;

    // Trim any tiny codec priming silence (< -75 dB within 60ms of edges) for sample-accurate gapless looping
    const ch0 = this.bgmBuffer.getChannelData(0);
    const maxEdgeScan = Math.min(Math.floor(this.bgmBuffer.sampleRate * 0.06), Math.floor(ch0.length * 0.1));
    let startSample = 0;
    while (startSample < maxEdgeScan && Math.abs(ch0[startSample] ?? 0) < 0.00018) {
      startSample++;
    }
    let endSample = ch0.length - 1;
    while (endSample > ch0.length - maxEdgeScan && Math.abs(ch0[endSample] ?? 0) < 0.00018) {
      endSample--;
    }
    src.loopStart = startSample / this.bgmBuffer.sampleRate;
    src.loopEnd = (endSample + 1) / this.bgmBuffer.sampleRate;

    src.connect(gain);
    src.start(ctx.currentTime, src.loopStart);
    this.bgmSource = src;

    this.syncBgmGain(1.4);
  }

  private syncBgmGain(rampSec: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted || this.pageHidden ? 0.0001 : BGM_TARGET_VOLUME;
    this.bgmGain.gain.cancelScheduledValues(now);
    this.bgmGain.gain.setValueAtTime(Math.max(0.0001, this.bgmGain.gain.value), now);
    this.bgmGain.gain.linearRampToValueAtTime(target, now + rampSec);
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;

    try {
      enablePlaybackAudioSession();
      const ctx = new AudioCtor();
      this.ctx = ctx;
      this.noiseBuffer = this.createSnowNoiseBuffer(ctx);
      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'running' && !this.muted && !this.pageHidden) {
          if (this.bgmBuffer) {
            this.ensureBgmPlaying(ctx);
          } else {
            void this.decodeAndStartBgm(ctx);
          }
          this.syncBgmGain(0.45);
        }
        this.notifyStateChange();
      });
      return ctx;
    } catch {
      return null;
    }
  }

  private createSnowNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.4);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      // Gentle pink-tinted white noise for powdery snow texture
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      channel[i] = (white * 0.35 + last * 1.65) * 0.6;
    }
    return buffer;
  }

  private playSnowRustle(ctx: AudioContext, intensity: number): void {
    if (!this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1650 + intensity * 1200, now);
    filter.Q.setValueAtTime(1.2, now);

    const gain = ctx.createGain();
    const peak = Math.min(0.11, 0.03 + intensity * 0.075);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.18);
  }

  private playBellNote(
    ctx: AudioContext,
    freq: number,
    startTime: number,
    volume: number,
    decaySec: number,
  ): void {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.002, volume), startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec);

    overtoneGain.gain.setValueAtTime(0.0001, startTime);
    overtoneGain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume * 0.24), startTime + 0.01);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec * 0.45);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + decaySec + 0.05);
    overtone.stop(startTime + decaySec + 0.05);
  }

  private playBellChord(
    ctx: AudioContext,
    freqs: readonly number[],
    stepSec: number,
    volume: number,
    decaySec: number,
  ): void {
    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      this.playBellNote(ctx, f, now + idx * stepSec, volume * (1 - idx * 0.06), decaySec);
    });
  }
}

import BGM_URL from '../assets/bgm-small-happiness.m4a?url';
import type { SimulationEvent } from '../engine/types';

export { BGM_URL };
export const BGM_TARGET_VOLUME = 0.48;
export const BGM_MIN_GAIN = 0.0001;
export const BGM_FADE_IN_INITIAL_SEC = 1.8;
export const BGM_FADE_IN_UNMUTE_SEC = 0.8;
export const BGM_FADE_OUT_SEC = 0.35;
export const BGM_FADE_CURVE_SAMPLES = 65;
export const BGM_FADE_LEAD_TIME_SEC = 0.005;
export const BGM_FADE_IN_EXPONENT = 1.8;
export const BGM_FADE_OUT_EXPONENT = 2.0;

export const BELL_LOWPASS_FREQUENCY_HZ = 1650;
export const BELL_LOWPASS_Q = 0.707;
export const BELL_OVERTONE_GAIN_RATIO = 0.11;
export const BELL_OVERTONE_DECAY_RATIO = 0.35;
export const BELL_ATTACK_SEC = 0.028;
export const BELL_OVERTONE_ATTACK_SEC = 0.022;
export const SPARKLE_THROTTLE_SEC = 0.3;

/**
 * {Bb, C, Eb, F, G} pentatonic warm mid/low-mid bell palette (261.63–622.25 Hz),
 * harmonically matched to "Small Happiness" (Bb Major / Bb Minor / Db Major modulation;
 * core 4-pillar tones {Bb, C, Eb, F} are 100% diatonic across every section)
 * and its piano/strings spectral envelope (1–2 kHz warmth at 11.7%).
 */
export const BELL_PALETTE = {
  circuit_garland: {
    freqs: [261.63, 311.13] as const, // C4, Eb4
    stepSec: 0.09,
    volumes: [0.062, 0.056] as const,
    decaySec: 1.05,
  },
  circuit_marquee: {
    freqs: [311.13, 349.23] as const, // Eb4, F4
    stepSec: 0.09,
    volumes: [0.062, 0.058] as const,
    decaySec: 1.1,
  },
  circuit_pavilion: {
    freqs: [349.23, 466.16] as const, // F4, Bb4
    stepSec: 0.09,
    volumes: [0.06, 0.056] as const,
    decaySec: 1.15,
  },
  circuit_star: {
    freqs: [466.16, 523.25] as const, // Bb4, C5
    stepSec: 0.1,
    volumes: [0.064, 0.058] as const,
    decaySec: 1.35,
  },
  snow_cleared: {
    freqs: [311.13, 349.23, 466.16, 523.25] as const, // Eb4, F4, Bb4, C5
    stepSec: 0.08,
    baseVolume: 0.064,
    taperPerNote: 0.08,
    decaySec: 1.45,
  },
  fully_lit: {
    freqs: [261.63, 311.13, 349.23, 392.0, 466.16, 622.25] as const, // C4, Eb4, F4, G4, Bb4, Eb5
    stepSec: 0.09,
    baseVolume: 0.058,
    taperPerNote: 0.07,
    decaySec: 2.1,
  },
  singularity_ready: {
    freqs: [349.23, 466.16, 523.25, 622.25] as const, // F4, Bb4, C5, Eb5 luminous suspension
    stepSec: 0.11,
    baseVolume: 0.054,
    taperPerNote: 0.05,
    decaySec: 1.85,
  },
  nebula_entered: {
    freqs: [233.08, 311.13, 349.23, 466.16, 523.25, 622.25, 698.46] as const, // Bb3 -> F5 cosmic bloom arpeggio
    stepSec: 0.085,
    baseVolume: 0.06,
    taperPerNote: 0.06,
    decaySec: 2.45,
  },
  nebula_exited: {
    freqs: [523.25, 466.16, 349.23, 311.13] as const, // C5 -> Eb4 gentle return
    stepSec: 0.08,
    baseVolume: 0.048,
    taperPerNote: 0.08,
    decaySec: 1.35,
  },
  sparkle_burst: {
    pool: [349.23, 392.0, 466.16, 523.25, 622.25] as const, // F4, G4, Bb4, C5, Eb5
    volumeScale: 0.024,
    decaySec: 0.78,
    throttleSec: SPARKLE_THROTTLE_SEC,
  },
} as const;

export type FadeMode = 'in' | 'out';

export interface ActiveFade {
  readonly from: number;
  readonly to: number;
  readonly startTime: number;
  readonly duration: number;
  readonly mode: FadeMode;
}

interface BgmFadeState {
  bgmHasFadedInOnce: boolean;
  settledGain: number;
  activeFade: ActiveFade | null;
}

interface FallbackFadeState {
  from: number;
  to: number;
  startMs: number;
  durationMs: number;
  mode: FadeMode;
  pauseOnComplete: boolean;
}

/**
 * Evaluates a perceptual S-curve gain value at normalized progress u in [0, 1].
 * - Fade-in:  s = 0.5 - 0.5 * cos(pi * u), g = from + (to - from) * s^1.8
 * - Fade-out: s = 0.5 + 0.5 * cos(pi * u), g = to + (from - to) * s^2.0
 */
export function evalPerceptualFadeValue(
  from: number,
  to: number,
  progress: number,
  mode: FadeMode,
): number {
  const u = Math.max(0, Math.min(1, progress));
  if (u <= 0) return from;
  if (u >= 1) return to;
  if (mode === 'in') {
    const s = 0.5 - 0.5 * Math.cos(Math.PI * u);
    return from + (to - from) * Math.pow(s, BGM_FADE_IN_EXPONENT);
  }
  const s = 0.5 + 0.5 * Math.cos(Math.PI * u);
  return to + (from - to) * Math.pow(s, BGM_FADE_OUT_EXPONENT);
}

/**
 * Builds a Float32Array perceptual S-curve (default 65 points) for AudioParam.setValueCurveAtTime.
 */
export function buildPerceptualFadeCurve(
  from: number,
  to: number,
  mode: FadeMode,
  points: number = BGM_FADE_CURVE_SAMPLES,
): Float32Array {
  const count = Math.max(2, Math.floor(points));
  const curve = new Float32Array(count);
  const lastIdx = count - 1;
  const lower = Math.min(from, to);
  const upper = Math.max(from, to);
  for (let i = 0; i < count; i++) {
    const u = i / lastIdx;
    const val = evalPerceptualFadeValue(from, to, u, mode);
    curve[i] = Math.max(lower, Math.min(upper, val));
  }
  curve[0] = from;
  curve[lastIdx] = to;
  return curve;
}

// Tiny valid 1-sample silent PCM WAV used once on iOS Safari gestures to promote the audio session to playback
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
  };
}

interface AudioHostGlobal {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
  OfflineAudioContext?: typeof OfflineAudioContext;
  webkitOfflineAudioContext?: typeof OfflineAudioContext;
}

function getAudioHost(): AudioHostGlobal {
  return (typeof window !== 'undefined' ? window : globalThis) as unknown as AudioHostGlobal;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function enablePlaybackAudioSession(): void {
  const nav =
    typeof navigator !== 'undefined' ? (navigator as NavigatorWithAudioSession) : null;
  if (!nav?.audioSession) return;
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
 * - Seamless stereo concert-hall background music loop (with perceptual S-curve fade-in/out & gapless trim)
 * - Soft filtered snow-rustle when shaking off snow
 * - Warm {Bb, C, Eb, F, G} pentatonic celesta / harp chimes routed through a 1650 Hz lowpass bus
 * - Unlocks reliably on iOS Safari (including when the physical Silent Switch is on).
 */
export class HolidaySoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private bellFilter: BiquadFilterNode | null = null;
  private bgmRawPromise: Promise<ArrayBuffer | null> | null = null;
  private bgmPreloadPromise: Promise<boolean> | null = null;
  private bgmBuffer: AudioBuffer | null = null;
  private bgmDecoding = false;
  private bgmSource: AudioBufferSourceNode | null = null;
  private bgmGain: GainNode | null = null;
  private readonly bgmFadeState: BgmFadeState = {
    bgmHasFadedInOnce: false,
    settledGain: BGM_MIN_GAIN,
    activeFade: null,
  };
  private pageHideSuspendTimer: ReturnType<typeof setTimeout> | null = null;

  private fallbackAudio: HTMLAudioElement | null = null;
  private fallbackHasFadedInOnce = false;
  private fallbackCurrentVolume = 0;
  private fallbackFadeRafId: number | null = null;
  private fallbackFadeTimerId: ReturnType<typeof setTimeout> | null = null;
  private fallbackActiveFade: FallbackFadeState | null = null;

  private iosSessionAudio: HTMLAudioElement | null = null;
  private readonly needsIosSessionKick: boolean;
  private silentPulsePlayed = false;
  private iosSessionUnlocked = false;
  private iosSessionPending = false;
  private readonly stateListeners = new Set<() => void>();
  private muted = false;
  private pageHidden = false;
  private lastSnowSoundAt = Number.NEGATIVE_INFINITY;
  private lastSparkleSoundAt = Number.NEGATIVE_INFINITY;

  constructor() {
    enablePlaybackAudioSession();
    const nav =
      typeof navigator !== 'undefined' ? (navigator as NavigatorWithAudioSession) : null;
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

  public preloadBgm(onProgress?: (fraction: number) => void): Promise<boolean> {
    if (this.bgmBuffer) {
      onProgress?.(1);
      return Promise.resolve(true);
    }
    if (!this.bgmRawPromise && typeof fetch === 'function') {
      this.bgmRawPromise = fetch(BGM_URL)
        .then(async (res) => {
          if (!res.ok) {
            this.bgmRawPromise = null;
            this.bgmPreloadPromise = null;
            return null;
          }
          const totalBytes = Number(res.headers?.get?.('content-length') ?? '0');
          if (res.body && typeof res.body.getReader === 'function' && totalBytes > 0) {
            const reader = res.body.getReader();
            const chunks: Uint8Array[] = [];
            let received = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                chunks.push(value);
                received += value.byteLength;
                onProgress?.(Math.min(0.95, received / totalBytes));
              }
            }
            const merged = new Uint8Array(received);
            let offset = 0;
            for (const chunk of chunks) {
              merged.set(chunk, offset);
              offset += chunk.byteLength;
            }
            onProgress?.(1);
            return merged.buffer;
          }
          const buf = await res.arrayBuffer();
          onProgress?.(1);
          return buf;
        })
        .catch(() => {
          this.bgmRawPromise = null;
          this.bgmPreloadPromise = null;
          return null;
        });
      const decodePromise = this.predecodeBgmOffline();
      this.bgmPreloadPromise = Promise.all([this.bgmRawPromise, decodePromise])
        .then(([raw]) => {
          onProgress?.(1);
          return Boolean(raw);
        })
        .catch(() => false);
    }
    return this.bgmPreloadPromise ?? Promise.resolve(false);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Returns true once browser audio output is unlocked and actively running (even while BGM is still
   * downloading/decoding, so the mute button reflects intent accurately and allows early muting).
   */
  public isAudioActive(): boolean {
    if (this.muted || this.pageHidden) return false;
    if (this.fallbackAudio && !this.fallbackAudio.paused) return true;
    return Boolean(
      this.ctx &&
        this.ctx.state === 'running' &&
        (!this.needsIosSessionKick || this.iosSessionUnlocked),
    );
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    this.syncBgmGain();
    this.syncFallbackAudio();
    if (!nextMuted && !this.pageHidden) {
      this.unlock();
    }
    this.notifyStateChange();
  }

  public setPageHidden(hidden: boolean): void {
    this.pageHidden = hidden;
    this.clearPageHideSuspendTimer();
    this.syncFallbackAudio();
    if (!this.ctx) return;

    if (hidden) {
      if (this.ctx.state === 'running') {
        this.syncBgmGain();
        const suspendCtx = this.ctx;
        this.pageHideSuspendTimer = setTimeout(() => {
          this.pageHideSuspendTimer = null;
          if (this.pageHidden && suspendCtx.state === 'running') {
            void suspendCtx.suspend().catch(() => {});
          }
        }, Math.ceil((BGM_FADE_OUT_SEC + BGM_FADE_LEAD_TIME_SEC + 0.03) * 1000));
      }
    } else if (!this.muted) {
      enablePlaybackAudioSession();
      if (this.ctx.state !== 'running') {
        // Guard against OS clock freeze during background suspend leaving stale high gain
        if (this.bgmFadeState.activeFade?.mode === 'out') {
          this.bgmFadeState.settledGain = BGM_MIN_GAIN;
          this.bgmFadeState.activeFade = null;
        }
        const resumeCtx = this.ctx;
        void resumeCtx
          .resume()
          .then(() => {
            if (!this.muted && !this.pageHidden && resumeCtx.state === 'running') {
              this.syncBgmGain();
              this.notifyStateChange();
            }
          })
          .catch(() => {});
      } else {
        this.syncBgmGain();
      }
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
      this.syncBgmGain();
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
          this.syncBgmGain();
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
        case 'snow_cleared': {
          const spec = BELL_PALETTE.snow_cleared;
          this.playBellChord(
            ctx,
            spec.freqs,
            spec.stepSec,
            spec.baseVolume,
            spec.taperPerNote,
            spec.decaySec,
          );
          break;
        }
        case 'circuit_garland': {
          const spec = BELL_PALETTE.circuit_garland;
          this.playBellPair(ctx, spec.freqs, spec.volumes, spec.stepSec, spec.decaySec, now);
          break;
        }
        case 'circuit_marquee': {
          const spec = BELL_PALETTE.circuit_marquee;
          this.playBellPair(ctx, spec.freqs, spec.volumes, spec.stepSec, spec.decaySec, now);
          break;
        }
        case 'circuit_pavilion': {
          const spec = BELL_PALETTE.circuit_pavilion;
          this.playBellPair(ctx, spec.freqs, spec.volumes, spec.stepSec, spec.decaySec, now);
          break;
        }
        case 'circuit_star': {
          const spec = BELL_PALETTE.circuit_star;
          this.playBellPair(ctx, spec.freqs, spec.volumes, spec.stepSec, spec.decaySec, now);
          break;
        }
        case 'fully_lit': {
          const spec = BELL_PALETTE.fully_lit;
          this.playBellChord(
            ctx,
            spec.freqs,
            spec.stepSec,
            spec.baseVolume,
            spec.taperPerNote,
            spec.decaySec,
          );
          break;
        }
        case 'singularity_ready': {
          const spec = BELL_PALETTE.singularity_ready;
          this.playBellChord(
            ctx,
            spec.freqs,
            spec.stepSec,
            spec.baseVolume,
            spec.taperPerNote,
            spec.decaySec,
          );
          break;
        }
        case 'nebula_entered': {
          const spec = BELL_PALETTE.nebula_entered;
          this.playBellChord(
            ctx,
            spec.freqs,
            spec.stepSec,
            spec.baseVolume,
            spec.taperPerNote,
            spec.decaySec,
          );
          break;
        }
        case 'nebula_exited': {
          const spec = BELL_PALETTE.nebula_exited;
          this.playBellChord(
            ctx,
            spec.freqs,
            spec.stepSec,
            spec.baseVolume,
            spec.taperPerNote,
            spec.decaySec,
          );
          break;
        }
        case 'sparkle_burst': {
          const spec = BELL_PALETTE.sparkle_burst;
          if (now - this.lastSparkleSoundAt >= spec.throttleSec) {
            this.lastSparkleSoundAt = now;
            const pick = spec.pool[Math.floor(Math.random() * spec.pool.length)] ?? spec.pool[2];
            this.playBellNote(ctx, pick, now, spec.volumeScale * ev.intensity, spec.decaySec);
          }
          break;
        }
      }
    }

    if (maxSnowIntensity > 0 && now - this.lastSnowSoundAt > 0.085) {
      this.lastSnowSoundAt = now;
      this.playSnowRustle(ctx, maxSnowIntensity);
    }
  }

  private clearPageHideSuspendTimer(): void {
    if (this.pageHideSuspendTimer !== null) {
      clearTimeout(this.pageHideSuspendTimer);
      this.pageHideSuspendTimer = null;
    }
  }

  private async predecodeBgmOffline(): Promise<void> {
    if (this.bgmBuffer || this.bgmDecoding) return;
    const host = getAudioHost();
    const OfflineCtor = host.OfflineAudioContext ?? host.webkitOfflineAudioContext;
    if (!OfflineCtor) return;

    this.bgmDecoding = true;
    let offlineFailed = false;
    try {
      const raw = await this.bgmRawPromise;
      if (!raw || this.bgmBuffer) return;
      const offline = new OfflineCtor(2, 1, 44100);
      const decoded = await decodeAudioBufferCompat(
        offline as unknown as AudioContext,
        raw.slice(0),
      );
      this.bgmBuffer = decoded;
      if (this.ctx && this.ctx.state === 'running' && !this.muted && !this.pageHidden) {
        this.ensureBgmPlaying(this.ctx);
        this.notifyStateChange();
      }
    } catch {
      offlineFailed = true;
    } finally {
      this.bgmDecoding = false;
    }

    if (
      offlineFailed &&
      !this.bgmBuffer &&
      this.ctx &&
      this.ctx.state === 'running' &&
      !this.muted &&
      !this.pageHidden
    ) {
      void this.decodeAndStartBgm(this.ctx);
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
            this.notifyStateChange();
          })
          .catch(() => {
            // Allow retry on subsequent qualifying gestures (e.g. click)
            this.iosSessionPending = false;
          });
      } else {
        this.iosSessionUnlocked = true;
        this.iosSessionPending = false;
        this.notifyStateChange();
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

  private setFallbackVolumeSafe(el: HTMLAudioElement, volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.fallbackCurrentVolume = clamped;
    try {
      el.volume = clamped;
    } catch {
      // iOS Safari treats HTMLAudioElement.volume as read-only
    }
  }

  private cancelFallbackFade(): void {
    if (this.fallbackFadeRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.fallbackFadeRafId);
      this.fallbackFadeRafId = null;
    }
    if (this.fallbackFadeTimerId !== null) {
      clearTimeout(this.fallbackFadeTimerId);
      this.fallbackFadeTimerId = null;
    }
    this.fallbackActiveFade = null;
  }

  private startFallbackFade(
    el: HTMLAudioElement,
    to: number,
    durationSec: number,
    mode: FadeMode,
    pauseOnComplete: boolean,
  ): void {
    const currentMs = nowMs();
    const from = this.evalFallbackCurrentVolume(currentMs);
    this.cancelFallbackFade();

    if (Math.abs(from - to) < 1e-4 || durationSec <= 0) {
      this.setFallbackVolumeSafe(el, to);
      if (pauseOnComplete) {
        el.pause();
        this.notifyStateChange();
      }
      return;
    }

    const fade: FallbackFadeState = {
      from,
      to,
      startMs: currentMs,
      durationMs: durationSec * 1000,
      mode,
      pauseOnComplete,
    };
    this.fallbackActiveFade = fade;
    this.setFallbackVolumeSafe(el, from);

    const step = (): void => {
      this.fallbackFadeRafId = null;
      this.fallbackFadeTimerId = null;
      if (this.fallbackActiveFade !== fade || this.fallbackAudio !== el) return;

      const tMs = nowMs();
      const progress = Math.max(0, Math.min(1, (tMs - fade.startMs) / fade.durationMs));
      const nextVol = evalPerceptualFadeValue(fade.from, fade.to, progress, fade.mode);
      this.setFallbackVolumeSafe(el, nextVol);

      if (progress >= 1) {
        this.fallbackActiveFade = null;
        this.setFallbackVolumeSafe(el, fade.to);
        if (fade.pauseOnComplete) {
          el.pause();
          this.notifyStateChange();
        }
        return;
      }

      if (typeof requestAnimationFrame === 'function') {
        this.fallbackFadeRafId = requestAnimationFrame(step);
      } else {
        this.fallbackFadeTimerId = setTimeout(step, 16);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.fallbackFadeRafId = requestAnimationFrame(step);
    } else {
      this.fallbackFadeTimerId = setTimeout(step, 16);
    }
  }

  private evalFallbackCurrentVolume(currentMs: number): number {
    const active = this.fallbackActiveFade;
    if (!active) return this.fallbackCurrentVolume;
    const progress =
      active.durationMs <= 0 ? 1 : Math.max(0, Math.min(1, (currentMs - active.startMs) / active.durationMs));
    return evalPerceptualFadeValue(active.from, active.to, progress, active.mode);
  }

  private startFallbackAudio(): void {
    if (this.muted || this.pageHidden || typeof Audio === 'undefined') return;
    if (!this.fallbackAudio) {
      const el = new Audio(BGM_URL);
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      this.setFallbackVolumeSafe(el, 0);
      this.fallbackAudio = el;
    }
    this.syncFallbackAudio();
  }

  private syncFallbackAudio(): void {
    const el = this.fallbackAudio;
    if (!el) return;

    if (this.pageHidden) {
      // Browsers freeze requestAnimationFrame while backgrounded; pause immediately so audio never leaks
      this.cancelFallbackFade();
      this.setFallbackVolumeSafe(el, 0);
      if (!el.paused) {
        el.pause();
        this.notifyStateChange();
      }
      return;
    }

    if (this.muted) {
      if (el.paused) {
        this.cancelFallbackFade();
        this.setFallbackVolumeSafe(el, 0);
        return;
      }
      if (
        this.fallbackActiveFade &&
        this.fallbackActiveFade.mode === 'out' &&
        this.fallbackActiveFade.pauseOnComplete
      ) {
        return;
      }
      this.startFallbackFade(el, 0, BGM_FADE_OUT_SEC, 'out', true);
      return;
    }

    const beginFadeIn = (): void => {
      if (this.muted || this.pageHidden || this.fallbackAudio !== el) {
        el.pause();
        return;
      }
      if (
        this.fallbackActiveFade &&
        this.fallbackActiveFade.mode === 'in' &&
        Math.abs(this.fallbackActiveFade.to - BGM_TARGET_VOLUME) < 1e-4
      ) {
        return;
      }
      if (
        !this.fallbackActiveFade &&
        Math.abs(this.fallbackCurrentVolume - BGM_TARGET_VOLUME) < 1e-4
      ) {
        return;
      }
      const duration = this.fallbackHasFadedInOnce
        ? BGM_FADE_IN_UNMUTE_SEC
        : BGM_FADE_IN_INITIAL_SEC;
      this.fallbackHasFadedInOnce = true;
      this.startFallbackFade(el, BGM_TARGET_VOLUME, duration, 'in', false);
      this.notifyStateChange();
    };

    if (!el.paused) {
      beginFadeIn();
      return;
    }

    this.setFallbackVolumeSafe(el, this.fallbackCurrentVolume);
    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        void playPromise
          .then(() => {
            beginFadeIn();
          })
          .catch(() => {
            // Retry on next gesture
          });
      } else {
        beginFadeIn();
      }
    } catch {
      // Retry on next gesture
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
        this.notifyStateChange();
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
      gain.gain.setValueAtTime(BGM_MIN_GAIN, ctx.currentTime);
      gain.connect(ctx.destination);
      this.bgmGain = gain;
      this.bgmFadeState.settledGain = BGM_MIN_GAIN;
      this.bgmFadeState.activeFade = null;
    }

    const src = ctx.createBufferSource();
    src.buffer = this.bgmBuffer;
    src.loop = true;

    // Trim any tiny codec priming silence (< -75 dB within 60ms of edges) for sample-accurate gapless looping
    const ch0 = this.bgmBuffer.getChannelData(0);
    const maxEdgeScan = Math.min(
      Math.floor(this.bgmBuffer.sampleRate * 0.06),
      Math.floor(ch0.length * 0.1),
    );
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

    // Only start the perceptual fade-in once the hardware AudioContext is running;
    // while suspended, stay silent at BGM_MIN_GAIN so no ramp time is wasted before audio flows.
    if (ctx.state === 'running') {
      this.syncBgmGain();
    }
  }

  private settleBgmFadeIfCompleted(now: number): void {
    const active = this.bgmFadeState.activeFade;
    if (!active) return;
    if (now >= active.startTime + active.duration) {
      this.bgmFadeState.settledGain = active.to;
      this.bgmFadeState.activeFade = null;
    }
  }

  private evalCurrentBgmGain(now: number): number {
    const active = this.bgmFadeState.activeFade;
    if (!active) {
      return Math.max(BGM_MIN_GAIN, this.bgmFadeState.settledGain);
    }
    const progress =
      active.duration <= 0 ? 1 : (now - active.startTime) / active.duration;
    return Math.max(
      BGM_MIN_GAIN,
      evalPerceptualFadeValue(active.from, active.to, progress, active.mode),
    );
  }

  private syncBgmGain(): void {
    if (!this.ctx || !this.bgmGain) return;
    // Never schedule a fade while suspended; wait until AudioContext transitions to 'running'
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    this.settleBgmFadeIfCompleted(now);

    const shouldPlay = !this.muted && !this.pageHidden;
    const target = shouldPlay ? BGM_TARGET_VOLUME : BGM_MIN_GAIN;
    const active = this.bgmFadeState.activeFade;

    // Deduplicate: never interrupt an in-flight fade or re-schedule when already settled at target
    if (active && Math.abs(active.to - target) < 1e-6) {
      return;
    }
    if (!active && Math.abs(this.bgmFadeState.settledGain - target) < 1e-6) {
      return;
    }

    const mode: FadeMode = shouldPlay ? 'in' : 'out';
    const duration = shouldPlay
      ? this.bgmFadeState.bgmHasFadedInOnce
        ? BGM_FADE_IN_UNMUTE_SEC
        : BGM_FADE_IN_INITIAL_SEC
      : BGM_FADE_OUT_SEC;

    if (shouldPlay) {
      this.bgmFadeState.bgmHasFadedInOnce = true;
    }

    const safeStart = Math.max(BGM_MIN_GAIN, this.evalCurrentBgmGain(now));
    const startTime = now + BGM_FADE_LEAD_TIME_SEC;
    const gainParam = this.bgmGain.gain;

    let heldWithCancelAndHold = false;
    const paramWithHold = gainParam as AudioParam & {
      cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
    };
    if (typeof paramWithHold.cancelAndHoldAtTime === 'function') {
      try {
        paramWithHold.cancelAndHoldAtTime(now);
        heldWithCancelAndHold = true;
      } catch {
        heldWithCancelAndHold = false;
      }
    }
    if (!heldWithCancelAndHold) {
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(safeStart, now);
    }

    const curve = buildPerceptualFadeCurve(safeStart, target, mode, BGM_FADE_CURVE_SAMPLES);
    try {
      gainParam.setValueCurveAtTime(curve, startTime, duration);
    } catch {
      // Fallback for engines that reject setValueCurveAtTime: two-stage exponential approximation
      gainParam.cancelScheduledValues(now);
      gainParam.setValueAtTime(safeStart, now);
      const midGain = Math.max(
        BGM_MIN_GAIN,
        evalPerceptualFadeValue(safeStart, target, 0.5, mode),
      );
      gainParam.exponentialRampToValueAtTime(midGain, startTime + duration * 0.5);
      gainParam.exponentialRampToValueAtTime(
        Math.max(BGM_MIN_GAIN, target),
        startTime + duration,
      );
    }

    this.bgmFadeState.activeFade = {
      from: safeStart,
      to: target,
      startTime,
      duration,
      mode,
    };
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const host = getAudioHost();
    const AudioCtor = host.AudioContext ?? host.webkitAudioContext;
    if (!AudioCtor) return null;

    try {
      enablePlaybackAudioSession();
      const ctx = new AudioCtor();
      this.ctx = ctx;
      this.noiseBuffer = this.createSnowNoiseBuffer(ctx);
      this.bellFilter = this.ensureBellFilter(ctx);
      ctx.addEventListener('statechange', () => {
        if (ctx.state === 'running' && !this.muted && !this.pageHidden) {
          if (this.bgmBuffer) {
            this.ensureBgmPlaying(ctx);
          } else {
            void this.decodeAndStartBgm(ctx);
          }
          this.syncBgmGain();
        } else if (
          ctx.state === 'suspended' &&
          !this.muted &&
          !this.pageHidden &&
          this.bgmFadeState.bgmHasFadedInOnce
        ) {
          // Recover automatically after iOS system interruptions (e.g. camera permission prompt)
          void ctx.resume().catch(() => {});
        }
        this.notifyStateChange();
      });
      return ctx;
    } catch {
      return null;
    }
  }

  private ensureBellFilter(ctx: AudioContext): BiquadFilterNode {
    if (this.bellFilter) return this.bellFilter;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(BELL_LOWPASS_FREQUENCY_HZ, ctx.currentTime);
    filter.Q.setValueAtTime(BELL_LOWPASS_Q, ctx.currentTime);
    filter.connect(ctx.destination);
    this.bellFilter = filter;
    return filter;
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
    const bellBus = this.ensureBellFilter(ctx);
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const noteGain = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, startTime);

    const peak = Math.max(0.0005, volume);
    const fundamentalAttackEnd = startTime + BELL_ATTACK_SEC;
    const fundamentalReleaseEnd = Math.max(fundamentalAttackEnd + 0.01, startTime + decaySec);
    noteGain.gain.setValueAtTime(BGM_MIN_GAIN, startTime);
    noteGain.gain.linearRampToValueAtTime(peak, fundamentalAttackEnd);
    noteGain.gain.exponentialRampToValueAtTime(BGM_MIN_GAIN, fundamentalReleaseEnd);

    const overtoneAttackEnd = startTime + BELL_OVERTONE_ATTACK_SEC;
    const overtoneReleaseEnd = Math.max(
      overtoneAttackEnd + 0.01,
      startTime + decaySec * BELL_OVERTONE_DECAY_RATIO,
    );
    overtoneGain.gain.setValueAtTime(BGM_MIN_GAIN, startTime);
    overtoneGain.gain.linearRampToValueAtTime(BELL_OVERTONE_GAIN_RATIO, overtoneAttackEnd);
    overtoneGain.gain.exponentialRampToValueAtTime(BGM_MIN_GAIN, overtoneReleaseEnd);

    osc.connect(noteGain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(noteGain);
    noteGain.connect(bellBus);

    osc.onended = () => {
      try {
        osc.disconnect();
        overtone.disconnect();
        overtoneGain.disconnect();
        noteGain.disconnect();
      } catch {
        // Ignore in synthetic test mocks lacking disconnect()
      }
    };

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(fundamentalReleaseEnd + 0.05);
    overtone.stop(overtoneReleaseEnd + 0.05);
  }

  private playBellPair(
    ctx: AudioContext,
    freqs: readonly [number, number],
    volumes: readonly [number, number],
    stepSec: number,
    decaySec: number,
    now: number,
  ): void {
    this.playBellNote(ctx, freqs[0], now, volumes[0], decaySec);
    this.playBellNote(ctx, freqs[1], now + stepSec, volumes[1], decaySec);
  }

  private playBellChord(
    ctx: AudioContext,
    freqs: readonly number[],
    stepSec: number,
    baseVolume: number,
    taperPerNote: number,
    decaySec: number,
  ): void {
    const now = ctx.currentTime;
    freqs.forEach((f, idx) => {
      const noteVolume = baseVolume * Math.max(0.2, 1 - idx * taperPerNote);
      this.playBellNote(ctx, f, now + idx * stepSec, noteVolume, decaySec);
    });
  }
}

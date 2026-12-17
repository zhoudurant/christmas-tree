import type { SimulationEvent } from '../engine/types';

/**
 * Tasteful procedural Web Audio soundscape:
 * - Soft filtered snow-rustle when shaking off snow
 * - Delicate celesta / music-box chimes as each lighting circuit awakens
 * - Warm harmonic arpeggio when full illumination completes
 * Zero external audio assets; unlocks automatically on first user gesture.
 */
export class HolidaySoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastSnowSoundAt = 0;
  private lastSparkleSoundAt = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
  }

  public unlock(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore autoplay rejection until next direct user gesture
      });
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

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;

    try {
      const ctx = new AudioCtor();
      this.ctx = ctx;
      this.noiseBuffer = this.createSnowNoiseBuffer(ctx);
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

/**
 * One Euro adaptive low-pass filter (Casiez et al., 2012).
 * Suppresses high-frequency landmark jitter when holding still while staying responsive
 * during brisk hand motion. Pure numeric module with zero DOM/WebGL dependencies.
 */

export interface OneEuroOptions {
  /** Minimum cutoff frequency in Hz when stationary (lower = smoother). */
  readonly minCutoff?: number;
  /** Speed responsiveness coefficient: cutoff = minCutoff + beta * |dx|. */
  readonly beta?: number;
  /** Cutoff frequency in Hz for derivative smoothing. */
  readonly dCutoff?: number;
}

const TWO_PI = Math.PI * 2;

export function smoothingAlpha(cutoffHz: number, dtSec: number): number {
  if (!(cutoffHz > 0) || !(dtSec > 0)) return 1;
  const tau = 1 / (TWO_PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
}

export class OneEuroFilter {
  public readonly minCutoff: number;
  public readonly beta: number;
  public readonly dCutoff: number;

  private xPrev = 0;
  private dxPrev = 0;
  private tPrev = 0;
  private started = false;

  constructor(opts: OneEuroOptions = {}) {
    this.minCutoff = opts.minCutoff ?? 1.1;
    this.beta = opts.beta ?? 1.6;
    this.dCutoff = opts.dCutoff ?? 1.1;
  }

  public get initialized(): boolean {
    return this.started;
  }

  public reset(): void {
    this.xPrev = 0;
    this.dxPrev = 0;
    this.tPrev = 0;
    this.started = false;
  }

  public filter(x: number, tSec: number): number {
    if (!Number.isFinite(x)) return this.started ? this.xPrev : 0;
    if (!this.started) {
      this.xPrev = x;
      this.tPrev = tSec;
      this.dxPrev = 0;
      this.started = true;
      return x;
    }
    const dt = tSec - this.tPrev;
    if (!(dt > 0)) return this.xPrev;

    const dx = (x - this.xPrev) / dt;
    const aD = smoothingAlpha(this.dCutoff, dt);
    this.dxPrev += aD * (dx - this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dxPrev);
    const a = smoothingAlpha(cutoff, dt);
    this.xPrev += a * (x - this.xPrev);
    this.tPrev = tSec;
    return this.xPrev;
  }
}

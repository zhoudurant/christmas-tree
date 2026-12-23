import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BELL_ATTACK_SEC,
  BELL_LOWPASS_FREQUENCY_HZ,
  BELL_LOWPASS_Q,
  BELL_OVERTONE_ATTACK_SEC,
  BELL_OVERTONE_DECAY_RATIO,
  BELL_OVERTONE_GAIN_RATIO,
  BELL_PALETTE,
  BGM_FADE_CURVE_SAMPLES,
  BGM_FADE_IN_EXPONENT,
  BGM_FADE_IN_INITIAL_SEC,
  BGM_FADE_IN_UNMUTE_SEC,
  BGM_FADE_LEAD_TIME_SEC,
  BGM_FADE_OUT_SEC,
  BGM_MIN_GAIN,
  BGM_TARGET_VOLUME,
  BGM_URL,
  buildPerceptualFadeCurve,
  evalPerceptualFadeValue,
  HolidaySoundEngine,
  SPARKLE_THROTTLE_SEC,
} from '../src/audio/soundEngine';

type ParamCall =
  | { kind: 'setValueAtTime'; value: number; time: number }
  | { kind: 'linearRampToValueAtTime'; value: number; time: number }
  | { kind: 'exponentialRampToValueAtTime'; value: number; time: number }
  | { kind: 'setValueCurveAtTime'; values: Float32Array; startTime: number; duration: number }
  | { kind: 'cancelScheduledValues'; time: number }
  | { kind: 'cancelAndHoldAtTime'; time: number };

class MockAudioParam {
  public value: number;
  public readonly calls: ParamCall[] = [];
  public throwOnCurve = false;

  constructor(initialValue = 1, enableCancelAndHold = true) {
    this.value = initialValue;
    if (!enableCancelAndHold) {
      // Remove optional method to simulate browsers lacking cancelAndHoldAtTime
      (this as { cancelAndHoldAtTime?: unknown }).cancelAndHoldAtTime = undefined;
    }
  }

  public setValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ kind: 'setValueAtTime', value, time });
    return this;
  }

  public linearRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ kind: 'linearRampToValueAtTime', value, time });
    return this;
  }

  public exponentialRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ kind: 'exponentialRampToValueAtTime', value, time });
    return this;
  }

  public setValueCurveAtTime(values: Float32Array, startTime: number, duration: number): this {
    if (this.throwOnCurve) {
      throw new Error('Mock InvalidStateError on setValueCurveAtTime');
    }
    const copy = new Float32Array(values);
    this.value = copy[copy.length - 1] ?? this.value;
    this.calls.push({ kind: 'setValueCurveAtTime', values: copy, startTime, duration });
    return this;
  }

  public cancelScheduledValues(time: number): this {
    this.calls.push({ kind: 'cancelScheduledValues', time });
    return this;
  }

  public cancelAndHoldAtTime?(time: number): this {
    this.calls.push({ kind: 'cancelAndHoldAtTime', time });
    return this;
  }
}

class MockAudioNode {
  public readonly connections: unknown[] = [];

  public connect(target: unknown): unknown {
    this.connections.push(target);
    return target;
  }
}

class MockGainNode extends MockAudioNode {
  public readonly gain: MockAudioParam;

  constructor(enableCancelAndHold: boolean) {
    super();
    this.gain = new MockAudioParam(1, enableCancelAndHold);
  }
}

class MockBiquadFilterNode extends MockAudioNode {
  public type: BiquadFilterType = 'lowpass';
  public readonly frequency = new MockAudioParam(350);
  public readonly Q = new MockAudioParam(1);
}

class MockOscillatorNode extends MockAudioNode {
  public type: OscillatorType = 'sine';
  public readonly frequency = new MockAudioParam(440);
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;

  public start(when = 0): void {
    this.startedAt = when;
  }

  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockBufferSourceNode extends MockAudioNode {
  public buffer: AudioBuffer | null = null;
  public loop = false;
  public loopStart = 0;
  public loopEnd = 0;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;

  public start(when = 0): void {
    this.startedAt = when;
  }

  public stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockAudioBuffer {
  public readonly sampleRate: number;
  public readonly length: number;
  public readonly numberOfChannels: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => {
      const data = new Float32Array(length);
      data.fill(0.15);
      return data;
    });
  }

  public getChannelData(channel: number): Float32Array {
    return this.channels[channel] ?? new Float32Array(this.length);
  }
}

interface MockAudioContextOptions {
  initialState?: AudioContextState;
  autoResolveResume?: boolean;
  enableCancelAndHold?: boolean;
  throwOnCurve?: boolean;
}

class MockAudioContext {
  public state: AudioContextState;
  public currentTime = 0;
  public readonly sampleRate = 44100;
  public readonly destination = { kind: 'destination' };

  public readonly gainNodes: MockGainNode[] = [];
  public readonly filterNodes: MockBiquadFilterNode[] = [];
  public readonly oscillators: MockOscillatorNode[] = [];
  public readonly bufferSources: MockBufferSourceNode[] = [];

  public resumeCalls = 0;
  public suspendCalls = 0;

  private readonly listeners = new Map<string, Set<() => void>>();
  private pendingResumeResolvers: Array<() => void> = [];
  private readonly autoResolveResume: boolean;
  private readonly enableCancelAndHold: boolean;
  private readonly throwOnCurve: boolean;

  constructor(options: MockAudioContextOptions = {}) {
    this.state = options.initialState ?? 'suspended';
    this.autoResolveResume = options.autoResolveResume ?? false;
    this.enableCancelAndHold = options.enableCancelAndHold ?? true;
    this.throwOnCurve = options.throwOnCurve ?? false;
  }

  public addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  public emitStateChange(nextState?: AudioContextState): void {
    if (nextState) {
      this.state = nextState;
    }
    const set = this.listeners.get('statechange');
    if (!set) return;
    for (const listener of set) {
      listener();
    }
  }

  public resume(): Promise<void> {
    this.resumeCalls++;
    if (this.autoResolveResume) {
      this.state = 'running';
      this.emitStateChange('running');
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.pendingResumeResolvers.push(resolve);
    });
  }

  public resolvePendingResume(): void {
    this.state = 'running';
    this.emitStateChange('running');
    const resolvers = this.pendingResumeResolvers;
    this.pendingResumeResolvers = [];
    for (const resolve of resolvers) {
      resolve();
    }
  }

  public suspend(): Promise<void> {
    this.suspendCalls++;
    this.state = 'suspended';
    this.emitStateChange('suspended');
    return Promise.resolve();
  }

  public createGain(): MockGainNode {
    const node = new MockGainNode(this.enableCancelAndHold);
    node.gain.throwOnCurve = this.throwOnCurve;
    this.gainNodes.push(node);
    return node;
  }

  public createBiquadFilter(): MockBiquadFilterNode {
    const node = new MockBiquadFilterNode();
    this.filterNodes.push(node);
    return node;
  }

  public createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  public createBufferSource(): MockBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  public createBuffer(channels: number, length: number, sampleRate: number): MockAudioBuffer {
    return new MockAudioBuffer(channels, length, sampleRate);
  }

  public decodeAudioData(
    _raw: ArrayBuffer,
    success?: (buf: AudioBuffer) => void,
  ): Promise<AudioBuffer> {
    const buf = new MockAudioBuffer(2, 44100, 44100) as unknown as AudioBuffer;
    if (success) {
      success(buf);
    }
    return Promise.resolve(buf);
  }
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

function pitchClassFromFreq(freqHz: number): number {
  const midi = Math.round(12 * Math.log2(freqHz / 440) + 69);
  return ((midi % 12) + 12) % 12;
}

describe('Perceptual BGM fade curve (Small Happiness calibration)', () => {
  it('uses calibrated target volume 0.48, 1.8s initial fade, exp 1.8, and preserves unmute/fade-out timings', () => {
    expect(BGM_TARGET_VOLUME).toBeCloseTo(0.48, 6);
    expect(BGM_FADE_IN_INITIAL_SEC).toBeCloseTo(1.8, 6);
    expect(BGM_FADE_IN_EXPONENT).toBeCloseTo(1.8, 6);
    expect(BGM_FADE_IN_UNMUTE_SEC).toBeCloseTo(0.8, 6);
    expect(BGM_FADE_OUT_SEC).toBeCloseTo(0.35, 6);
  });

  it('generates a strictly increasing 65-point S-curve with exact endpoints and smooth piano-intro onset', () => {
    const curve = buildPerceptualFadeCurve(BGM_MIN_GAIN, BGM_TARGET_VOLUME, 'in');
    expect(curve).toBeInstanceOf(Float32Array);
    expect(curve.length).toBe(BGM_FADE_CURVE_SAMPLES);
    expect(curve[0]).toBeCloseTo(BGM_MIN_GAIN, 6);
    expect(curve[curve.length - 1]).toBeCloseTo(BGM_TARGET_VOLUME, 6);

    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!).toBeGreaterThan(curve[i - 1]!);
    }

    // At t = 0.2s of 1.8s initial fade, gain stays ultra-soft (< -60 dB) for a clickless onset
    const gainAt02s = evalPerceptualFadeValue(
      BGM_MIN_GAIN,
      BGM_TARGET_VOLUME,
      0.2 / BGM_FADE_IN_INITIAL_SEC,
      'in',
    );
    const dbAt02s = 20 * Math.log10(gainAt02s);
    expect(gainAt02s).toBeLessThan(0.001);
    expect(dbAt02s).toBeLessThan(-60);

    // At t = 0.5s of 1.8s, the gentle solo piano intro emerges smoothly (~0.022 / -33 dB)
    const gainAt05s = evalPerceptualFadeValue(
      BGM_MIN_GAIN,
      BGM_TARGET_VOLUME,
      0.5 / BGM_FADE_IN_INITIAL_SEC,
      'in',
    );
    expect(gainAt05s).toBeGreaterThan(0.015);
    expect(gainAt05s).toBeLessThan(0.03);

    // Midpoint (0.9s / 1.8s) rises smoothly around ~0.138 (-17.2 dB), gentler than linear (0.24)
    const gainAtMid = evalPerceptualFadeValue(BGM_MIN_GAIN, BGM_TARGET_VOLUME, 0.5, 'in');
    expect(gainAtMid).toBeGreaterThan(0.12);
    expect(gainAtMid).toBeLessThan(0.16);

    // 75% (1.35s / 1.8s) swells cleanly toward 0.48 target (~0.361)
    const gainAtThreeQuarter = evalPerceptualFadeValue(
      BGM_MIN_GAIN,
      BGM_TARGET_VOLUME,
      0.75,
      'in',
    );
    expect(gainAtThreeQuarter).toBeGreaterThan(0.33);
    expect(gainAtThreeQuarter).toBeLessThan(0.39);
  });

  it('generates a strictly decreasing fade-out curve clamped cleanly to endpoint', () => {
    const curve = buildPerceptualFadeCurve(BGM_TARGET_VOLUME, BGM_MIN_GAIN, 'out');
    expect(curve.length).toBe(BGM_FADE_CURVE_SAMPLES);
    expect(curve[0]).toBeCloseTo(BGM_TARGET_VOLUME, 6);
    expect(curve[curve.length - 1]).toBeCloseTo(BGM_MIN_GAIN, 6);

    const minF32 = Math.fround(BGM_MIN_GAIN);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!).toBeLessThan(curve[i - 1]!);
      expect(curve[i]!).toBeGreaterThanOrEqual(minF32);
    }
  });
});

describe('HolidaySoundEngine BGM fade state machine (Plan 2A)', () => {
  const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  const originalOfflineAudioContext = (globalThis as Record<string, unknown>).OfflineAudioContext;
  const originalFetch = globalThis.fetch;
  const originalAudio = (globalThis as Record<string, unknown>).Audio;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;

  let mockCtx: MockAudioContext;

  function installMockAudioEnv(options: MockAudioContextOptions = {}): void {
    mockCtx = new MockAudioContext(options);
    (globalThis as Record<string, unknown>).AudioContext = function MockAudioContextCtor() {
      return mockCtx;
    };
    (globalThis as Record<string, unknown>).OfflineAudioContext = undefined;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(64),
    }) as unknown as typeof fetch;
  }

  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
    (globalThis as Record<string, unknown>).OfflineAudioContext = originalOfflineAudioContext;
    globalThis.fetch = originalFetch;
    (globalThis as Record<string, unknown>).Audio = originalAudio;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('loads BGM via Vite hashed-asset URL instead of legacy unversioned /audio/ path', async () => {
    installMockAudioEnv({ initialState: 'suspended', autoResolveResume: false });

    expect(typeof BGM_URL).toBe('string');
    expect(BGM_URL.length).toBeGreaterThan(0);
    expect(BGM_URL).toContain('bgm-small-happiness');
    expect(BGM_URL).not.toContain('bgm-christmas-loop');
    expect(BGM_URL).not.toContain('/audio/');

    const engine = new HolidaySoundEngine();
    engine.preloadBgm();
    await flushMicrotasks();

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(BGM_URL);
  });

  it('keeps BGM silent while suspended, starts a 1.8s fade once running, and ignores duplicate unlock/statechange', async () => {
    installMockAudioEnv({ initialState: 'suspended', autoResolveResume: false });

    const engine = new HolidaySoundEngine();
    // Simulate pre-decoded BGM available before user gesture
    (engine as unknown as { bgmBuffer: AudioBuffer }).bgmBuffer = new MockAudioBuffer(
      2,
      44100,
      44100,
    ) as unknown as AudioBuffer;

    // 1. Entry gesture triggers setMuted(false) + unlock() while AudioContext is still suspended
    engine.setMuted(false);
    engine.unlock();
    await flushMicrotasks();

    expect(mockCtx.gainNodes.length).toBe(1);
    const bgmGain = mockCtx.gainNodes[0]!;
    const curvesWhileSuspended = bgmGain.gain.calls.filter(
      (c) => c.kind === 'setValueCurveAtTime',
    );
    expect(curvesWhileSuspended).toHaveLength(0);
    expect(bgmGain.gain.value).toBeCloseTo(BGM_MIN_GAIN, 6);

    // 2. Context transitions to 'running' (fires statechange + resolves resumePromise)
    mockCtx.currentTime = 0.1;
    mockCtx.resolvePendingResume();
    await flushMicrotasks();

    const curvesAfterRunning = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'setValueCurveAtTime' }> =>
        c.kind === 'setValueCurveAtTime',
    );
    expect(curvesAfterRunning).toHaveLength(1);
    expect(curvesAfterRunning[0]!.duration).toBeCloseTo(BGM_FADE_IN_INITIAL_SEC, 6);
    expect(curvesAfterRunning[0]!.startTime).toBeCloseTo(0.1 + BGM_FADE_LEAD_TIME_SEC, 6);
    expect(curvesAfterRunning[0]!.values.length).toBe(BGM_FADE_CURVE_SAMPLES);
    expect(curvesAfterRunning[0]!.values[0]).toBeCloseTo(BGM_MIN_GAIN, 6);
    expect(curvesAfterRunning[0]!.values[BGM_FADE_CURVE_SAMPLES - 1]).toBeCloseTo(
      BGM_TARGET_VOLUME,
      6,
    );

    // 3. Repeated statechange / unlock() / setMuted(false) during active 1.8s fade must NOT interrupt it
    mockCtx.currentTime = 0.6;
    mockCtx.emitStateChange('running');
    engine.unlock();
    engine.setMuted(false);
    await flushMicrotasks();

    const curvesAfterDuplicates = bgmGain.gain.calls.filter(
      (c) => c.kind === 'setValueCurveAtTime',
    );
    expect(curvesAfterDuplicates).toHaveLength(1);
  });

  it('fades out in 0.35s on mute (holding exact mid-fade gain) and fades back in over 0.8s on unmute', async () => {
    installMockAudioEnv({ initialState: 'running', autoResolveResume: true });

    const engine = new HolidaySoundEngine();
    (engine as unknown as { bgmBuffer: AudioBuffer }).bgmBuffer = new MockAudioBuffer(
      2,
      44100,
      44100,
    ) as unknown as AudioBuffer;

    mockCtx.currentTime = 0;
    engine.unlock();
    await flushMicrotasks();

    const bgmGain = mockCtx.gainNodes[0]!;
    // Mid-way through initial 1.8s fade at t = 0.905s (progress = 0.5)
    mockCtx.currentTime = 0.905;
    engine.setMuted(true);

    const curves = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'setValueCurveAtTime' }> =>
        c.kind === 'setValueCurveAtTime',
    );
    expect(curves).toHaveLength(2);
    const fadeOut = curves[1]!;
    const expectedMidGain = evalPerceptualFadeValue(BGM_MIN_GAIN, BGM_TARGET_VOLUME, 0.5, 'in');
    expect(fadeOut.duration).toBeCloseTo(BGM_FADE_OUT_SEC, 6);
    expect(fadeOut.values[0]).toBeCloseTo(expectedMidGain, 4);
    expect(fadeOut.values[fadeOut.values.length - 1]).toBeCloseTo(BGM_MIN_GAIN, 6);
    expect(bgmGain.gain.calls.some((c) => c.kind === 'cancelAndHoldAtTime')).toBe(true);

    // After fade-out finishes, manual unmute triggers 0.8s fade-in
    mockCtx.currentTime = 2.0;
    engine.setMuted(false);
    await flushMicrotasks();

    const curvesAfterUnmute = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'setValueCurveAtTime' }> =>
        c.kind === 'setValueCurveAtTime',
    );
    expect(curvesAfterUnmute).toHaveLength(3);
    const unmuteFade = curvesAfterUnmute[2]!;
    expect(unmuteFade.duration).toBeCloseTo(BGM_FADE_IN_UNMUTE_SEC, 6);
    expect(unmuteFade.values[0]).toBeCloseTo(BGM_MIN_GAIN, 6);
    expect(unmuteFade.values[unmuteFade.values.length - 1]).toBeCloseTo(BGM_TARGET_VOLUME, 6);

    // Extra unlock during 0.8s unmute fade must not interrupt it
    mockCtx.currentTime = 2.2;
    engine.unlock();
    expect(bgmGain.gain.calls.filter((c) => c.kind === 'setValueCurveAtTime')).toHaveLength(3);
  });

  it('falls back cleanly to two-stage exponentialRamp when cancelAndHoldAtTime is missing and setValueCurveAtTime throws', async () => {
    installMockAudioEnv({
      initialState: 'running',
      autoResolveResume: true,
      enableCancelAndHold: false,
      throwOnCurve: true,
    });

    const engine = new HolidaySoundEngine();
    (engine as unknown as { bgmBuffer: AudioBuffer }).bgmBuffer = new MockAudioBuffer(
      2,
      44100,
      44100,
    ) as unknown as AudioBuffer;

    mockCtx.currentTime = 0.5;
    engine.unlock();
    await flushMicrotasks();

    const bgmGain = mockCtx.gainNodes[0]!;
    const expCalls = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'exponentialRampToValueAtTime' }> =>
        c.kind === 'exponentialRampToValueAtTime',
    );
    expect(expCalls).toHaveLength(2);
    expect(expCalls[0]!.time).toBeCloseTo(
      0.5 + BGM_FADE_LEAD_TIME_SEC + BGM_FADE_IN_INITIAL_SEC * 0.5,
      5,
    );
    expect(expCalls[1]!.time).toBeCloseTo(
      0.5 + BGM_FADE_LEAD_TIME_SEC + BGM_FADE_IN_INITIAL_SEC,
      5,
    );
    expect(expCalls[1]!.value).toBeCloseTo(BGM_TARGET_VOLUME, 6);
  });

  it('fades fallbackAudio smoothly on rAF and pauses only after 0.35s fade-out', async () => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>).AudioContext = undefined;
    (globalThis as Record<string, unknown>).webkitAudioContext = undefined;
    (globalThis as Record<string, unknown>).OfflineAudioContext = undefined;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
    }) as unknown as typeof fetch;

    const volumeHistory: number[] = [];
    let paused = true;
    let pauseCount = 0;

    class MockHtmlAudio {
      public loop = false;
      public preload = '';
      public currentTime = 0;
      private _volume = 1;

      public get paused(): boolean {
        return paused;
      }

      public get volume(): number {
        return this._volume;
      }

      public set volume(v: number) {
        this._volume = v;
        volumeHistory.push(v);
      }

      public setAttribute(): void {}

      public play(): Promise<void> {
        paused = false;
        return Promise.resolve();
      }

      public pause(): void {
        paused = true;
        pauseCount++;
      }
    }

    (globalThis as Record<string, unknown>).Audio = MockHtmlAudio;
    let nowValue = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => nowValue);
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      return setTimeout(() => cb(nowValue), 16) as unknown as number;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
    }) as typeof cancelAnimationFrame;

    const engine = new HolidaySoundEngine();
    engine.unlock();
    await flushMicrotasks();

    // Initial volume must start at 0 before ramping up over 1.8s
    expect(volumeHistory[0]).toBe(0);
    expect(paused).toBe(false);

    nowValue = 900;
    vi.advanceTimersByTime(16);
    const midVol = volumeHistory[volumeHistory.length - 1]!;
    expect(midVol).toBeGreaterThan(0.12);
    expect(midVol).toBeLessThan(0.16);

    nowValue = 1900;
    vi.advanceTimersByTime(16);
    expect(volumeHistory[volumeHistory.length - 1]).toBeCloseTo(BGM_TARGET_VOLUME, 4);

    // Mute should fade out over 0.35s before pausing
    engine.setMuted(true);
    expect(pauseCount).toBe(0);

    nowValue = 2075;
    vi.advanceTimersByTime(16);
    expect(paused).toBe(false);

    nowValue = 2300;
    vi.advanceTimersByTime(16);
    expect(pauseCount).toBe(1);
    expect(paused).toBe(true);
    expect(volumeHistory[volumeHistory.length - 1]).toBe(0);
  });

  it('handles page hide (0.35s fade-out + delayed suspend) and foreground return (0.8s fade-in)', async () => {
    vi.useFakeTimers();
    installMockAudioEnv({ initialState: 'running', autoResolveResume: false });

    const engine = new HolidaySoundEngine();
    (engine as unknown as { bgmBuffer: AudioBuffer }).bgmBuffer = new MockAudioBuffer(
      2,
      44100,
      44100,
    ) as unknown as AudioBuffer;

    mockCtx.currentTime = 0;
    engine.unlock();
    await flushMicrotasks();

    const bgmGain = mockCtx.gainNodes[0]!;
    mockCtx.currentTime = 3.2;
    engine.setPageHidden(true);

    // Fade-out of 0.35s starts immediately; suspend waits until fade-out finishes
    const curvesAfterHide = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'setValueCurveAtTime' }> =>
        c.kind === 'setValueCurveAtTime',
    );
    expect(curvesAfterHide).toHaveLength(2);
    expect(curvesAfterHide[1]!.duration).toBeCloseTo(BGM_FADE_OUT_SEC, 6);
    expect(mockCtx.suspendCalls).toBe(0);

    vi.advanceTimersByTime(450);
    expect(mockCtx.suspendCalls).toBe(1);
    expect(mockCtx.state).toBe('suspended');

    // Return to foreground: resumes and waits until 'running' before starting 0.8s fade-in
    mockCtx.currentTime = 3.6;
    engine.setPageHidden(false);
    expect(mockCtx.resumeCalls).toBe(1);
    expect(bgmGain.gain.calls.filter((c) => c.kind === 'setValueCurveAtTime')).toHaveLength(2);

    mockCtx.resolvePendingResume();
    await flushMicrotasks();

    const curvesAfterReturn = bgmGain.gain.calls.filter(
      (c): c is Extract<ParamCall, { kind: 'setValueCurveAtTime' }> =>
        c.kind === 'setValueCurveAtTime',
    );
    expect(curvesAfterReturn).toHaveLength(3);
    expect(curvesAfterReturn[2]!.duration).toBeCloseTo(BGM_FADE_IN_UNMUTE_SEC, 6);
  });

  it('trims 50ms leading breath silence cleanly via 60ms edge scan without clipping body or 1.2s tail fade-out', async () => {
    installMockAudioEnv({ initialState: 'running', autoResolveResume: true });

    const sr = 44100;
    const totalSec = 3; // representative buffer with 50ms leading silence & 1.2s cosine fade-out
    const totalSamples = sr * totalSec;
    const buf = new MockAudioBuffer(2, totalSamples, sr);
    const ch0 = buf.getChannelData(0);
    const leadSamples = Math.floor(sr * 0.05); // 50ms leading silence
    const tailFadeSamples = Math.floor(sr * 1.2); // 1.2s cosine fade-out
    const tailFadeStart = totalSamples - tailFadeSamples;

    for (let i = 0; i < totalSamples; i++) {
      if (i < leadSamples) {
        ch0[i] = 0.00003; // ~ -90 dBFS priming silence
      } else if (i >= tailFadeStart) {
        const u = (i - tailFadeStart) / (tailFadeSamples - 1);
        ch0[i] = 0.15 * 0.5 * (1 + Math.cos(Math.PI * u));
      } else {
        ch0[i] = 0.15;
      }
    }

    const engine = new HolidaySoundEngine();
    (engine as unknown as { bgmBuffer: AudioBuffer }).bgmBuffer = buf as unknown as AudioBuffer;

    mockCtx.currentTime = 0;
    engine.unlock();
    await flushMicrotasks();

    const bgmSrc = mockCtx.bufferSources.find((s) => s.loop);
    expect(bgmSrc).toBeDefined();
    // Skips 50ms leading silence precisely without cutting into the piano onset
    expect(bgmSrc!.loopStart).toBeCloseTo(0.05, 4);
    // Trailing edge scan is capped at 60ms, preserving >1.14s of the 1.2s tail fade-out
    expect(bgmSrc!.loopEnd).toBeGreaterThanOrEqual(totalSec - 0.061);
    expect(bgmSrc!.loopEnd).toBeLessThanOrEqual(totalSec);
  });

  it('pauses fallbackAudio immediately on setPageHidden(true) even when browser freezes rAF', async () => {
    (globalThis as Record<string, unknown>).AudioContext = undefined;
    (globalThis as Record<string, unknown>).webkitAudioContext = undefined;
    (globalThis as Record<string, unknown>).OfflineAudioContext = undefined;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;

    let paused = true;
    let lastVolume = 1;
    class FrozenRafHtmlAudio {
      public loop = false;
      public preload = '';
      public currentTime = 0;
      public get paused(): boolean {
        return paused;
      }
      public get volume(): number {
        return lastVolume;
      }
      public set volume(v: number) {
        lastVolume = v;
      }
      public setAttribute(): void {}
      public play(): Promise<void> {
        paused = false;
        return Promise.resolve();
      }
      public pause(): void {
        paused = true;
      }
    }
    (globalThis as Record<string, unknown>).Audio = FrozenRafHtmlAudio;
    // Simulate real background tab: requestAnimationFrame accepts callbacks but NEVER fires them
    globalThis.requestAnimationFrame = vi.fn(() => 999) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();

    const engine = new HolidaySoundEngine();
    engine.unlock();
    await flushMicrotasks();
    expect(paused).toBe(false);

    engine.setPageHidden(true);
    expect(paused).toBe(true);
    expect(lastVolume).toBe(0);
  });

  it('recovers via live AudioContext decode when OfflineAudioContext fails during concurrent unlock()', async () => {
    installMockAudioEnv({ initialState: 'running', autoResolveResume: true });
    const rejectHolder: { fn: ((err: Error) => void) | null } = { fn: null };
    (globalThis as Record<string, unknown>).OfflineAudioContext = class FailingOfflineCtx {
      public decodeAudioData(): Promise<AudioBuffer> {
        return new Promise((_res, rej) => {
          rejectHolder.fn = rej;
        });
      }
    };

    const engine = new HolidaySoundEngine();
    engine.preloadBgm();
    await flushMicrotasks();

    // User unlocks while offline pre-decode is still in flight
    engine.unlock();
    await flushMicrotasks();
    expect(engine.isAudioActive()).toBe(true);

    // Offline decode rejects; engine must automatically retry on the live AudioContext
    rejectHolder.fn?.(new Error('offline decode failed'));
    await flushMicrotasks();
    await flushMicrotasks();

    const loopingSources = mockCtx.bufferSources.filter((s) => s.loop);
    expect(loopingSources).toHaveLength(1);
  });
});

describe('Warm {Bb, C, Eb, F, G} pentatonic bell palette & 1650 Hz lowpass bus (Small Happiness)', () => {
  const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  const originalOfflineAudioContext = (globalThis as Record<string, unknown>).OfflineAudioContext;

  let mockCtx: MockAudioContext;

  // {Bb, C, Eb, F, G} pentatonic pitch classes: C=0, Eb=3, F=5, G=7, Bb=10
  const PENTATONIC_PCS = new Set([10, 0, 3, 5, 7]);
  // 100% diatonic 4-pillar pitch classes across all sections (incl. Bbm/Db bridge): C=0, Eb=3, F=5, Bb=10
  const CORE_PILLAR_PCS = new Set([10, 0, 3, 5]);

  beforeEach(() => {
    mockCtx = new MockAudioContext({ initialState: 'running', autoResolveResume: true });
    (globalThis as Record<string, unknown>).AudioContext = function MockAudioContextCtor() {
      return mockCtx;
    };
    (globalThis as Record<string, unknown>).OfflineAudioContext = undefined;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
    (globalThis as Record<string, unknown>).OfflineAudioContext = originalOfflineAudioContext;
    vi.restoreAllMocks();
  });

  it('matches calibrated 1650 Hz lowpass and overtone parameters', () => {
    expect(BELL_LOWPASS_FREQUENCY_HZ).toBe(1650);
    expect(BELL_LOWPASS_Q).toBeCloseTo(0.707, 6);
    expect(BELL_OVERTONE_GAIN_RATIO).toBeCloseTo(0.11, 6);
    expect(BELL_OVERTONE_DECAY_RATIO).toBeCloseTo(0.35, 6);
    expect(BELL_ATTACK_SEC).toBeCloseTo(0.028, 6);
  });

  it('keeps every configured bell frequency strictly in {Bb, C, Eb, F, G}, <= 630 Hz, and 4 circuits + snow_cleared in core 4 pillars {Bb, C, Eb, F}', () => {
    const corePillarFreqs: number[] = [
      ...BELL_PALETTE.circuit_garland.freqs,
      ...BELL_PALETTE.circuit_marquee.freqs,
      ...BELL_PALETTE.circuit_pavilion.freqs,
      ...BELL_PALETTE.circuit_star.freqs,
      ...BELL_PALETTE.snow_cleared.freqs,
    ];
    const allPaletteFreqs: number[] = [
      ...corePillarFreqs,
      ...BELL_PALETTE.fully_lit.freqs,
      ...BELL_PALETTE.sparkle_burst.pool,
    ];

    expect(corePillarFreqs.length).toBeGreaterThan(0);
    for (const freq of corePillarFreqs) {
      expect(CORE_PILLAR_PCS.has(pitchClassFromFreq(freq))).toBe(true);
    }

    expect(allPaletteFreqs.length).toBeGreaterThan(0);
    for (const freq of allPaletteFreqs) {
      expect(freq).toBeLessThanOrEqual(630);
      expect(freq).toBeGreaterThanOrEqual(260);
      expect(PENTATONIC_PCS.has(pitchClassFromFreq(freq))).toBe(true);
    }
  });

  it('routes all bell events through a shared 1650 Hz lowpass filter with pure sine overtones and soft linear attacks', () => {
    const engine = new HolidaySoundEngine();
    mockCtx.currentTime = 1.0;

    engine.handleEvents([
      { kind: 'circuit_garland' },
      { kind: 'circuit_marquee' },
      { kind: 'circuit_pavilion' },
      { kind: 'circuit_star' },
      { kind: 'snow_cleared' },
      { kind: 'fully_lit' },
      { kind: 'sparkle_burst', intensity: 0.8, lateralVelocity: 10 },
    ]);

    // Shared 1650 Hz lowpass filter bus connected to ctx.destination
    const lowpassFilters = mockCtx.filterNodes.filter((f) => f.type === 'lowpass');
    expect(lowpassFilters).toHaveLength(1);
    const bellBus = lowpassFilters[0]!;
    expect(bellBus.frequency.value).toBeCloseTo(BELL_LOWPASS_FREQUENCY_HZ, 6);
    expect(bellBus.Q.value).toBeCloseTo(BELL_LOWPASS_Q, 6);
    expect(bellBus.connections).toContain(mockCtx.destination);

    // Expected total notes: 2 + 2 + 2 + 2 + 4 + 6 + 1 = 19 notes -> 38 oscillators (fundamental + overtone pairs)
    expect(mockCtx.oscillators).toHaveLength(19 * 2);

    for (let i = 0; i < mockCtx.oscillators.length; i += 2) {
      const fundamental = mockCtx.oscillators[i]!;
      const overtone = mockCtx.oscillators[i + 1]!;

      // No harsh triangle oscillators anywhere
      expect(fundamental.type).toBe('sine');
      expect(overtone.type).toBe('sine');

      const fundFreq = fundamental.frequency.value;
      const overFreq = overtone.frequency.value;
      expect(fundFreq).toBeLessThanOrEqual(630);
      expect(PENTATONIC_PCS.has(pitchClassFromFreq(fundFreq))).toBe(true);
      expect(overFreq).toBeCloseTo(fundFreq * 2, 4);

      // First 12 notes (4 circuits + snow_cleared) must strictly stay inside the 4-pillar set {Bb, C, Eb, F}
      if (i / 2 < 12) {
        expect(CORE_PILLAR_PCS.has(pitchClassFromFreq(fundFreq))).toBe(true);
      }

      // Signal routing: fundamental -> noteGain -> bellBus; overtone -> overtoneGain -> noteGain
      const noteGain = fundamental.connections[0] as MockGainNode;
      const overtoneGain = overtone.connections[0] as MockGainNode;
      expect(noteGain).toBeInstanceOf(MockGainNode);
      expect(overtoneGain).toBeInstanceOf(MockGainNode);
      expect(overtoneGain.connections).toContain(noteGain);
      expect(noteGain.connections).toContain(bellBus);
      expect(noteGain.connections).not.toContain(mockCtx.destination);

      // Soft linear attack (28ms fundamental, 22ms overtone) + fixed 0.11 overtone gain ratio
      const fundLinear = noteGain.gain.calls.find((c) => c.kind === 'linearRampToValueAtTime');
      const fundExp = noteGain.gain.calls.find((c) => c.kind === 'exponentialRampToValueAtTime');
      expect(fundLinear).toBeDefined();
      expect(fundExp).toBeDefined();
      expect(fundLinear!.time - fundamental.startedAt!).toBeCloseTo(BELL_ATTACK_SEC, 5);

      const overLinear = overtoneGain.gain.calls.find((c) => c.kind === 'linearRampToValueAtTime');
      const overExp = overtoneGain.gain.calls.find((c) => c.kind === 'exponentialRampToValueAtTime');
      expect(overLinear).toBeDefined();
      expect(overExp).toBeDefined();
      expect(overLinear!.value).toBeCloseTo(BELL_OVERTONE_GAIN_RATIO, 6);
      expect(overLinear!.time - overtone.startedAt!).toBeCloseTo(BELL_OVERTONE_ATTACK_SEC, 5);

      const fundDecay = fundExp!.time - fundamental.startedAt!;
      const overDecay = overExp!.time - overtone.startedAt!;
      expect(overDecay).toBeCloseTo(fundDecay * BELL_OVERTONE_DECAY_RATIO, 4);
    }
  });

  it('throttles sparkle_burst bells to at least 0.30s intervals', () => {
    const engine = new HolidaySoundEngine();
    mockCtx.currentTime = 2.0;

    engine.handleEvents([{ kind: 'sparkle_burst', intensity: 1, lateralVelocity: 5 }]);
    expect(mockCtx.oscillators).toHaveLength(2);

    // 0.25s later (< 0.30s): must be throttled
    mockCtx.currentTime = 2.25;
    engine.handleEvents([{ kind: 'sparkle_burst', intensity: 1, lateralVelocity: 5 }]);
    expect(mockCtx.oscillators).toHaveLength(2);

    // 0.31s after first sparkle (>= 0.30s): allowed
    mockCtx.currentTime = 2.0 + SPARKLE_THROTTLE_SEC + 0.01;
    engine.handleEvents([{ kind: 'sparkle_burst', intensity: 1, lateralVelocity: 5 }]);
    expect(mockCtx.oscillators).toHaveLength(4);
  });
});

import {
  classifyHandLandmarks,
  GESTURE_LABELS_ZH,
  GestureController,
  type GestureOutput,
  type HandGestureLabel,
  type HandLandmarkPoint,
} from './gestureController';

export type CameraGestureStatus = 'idle' | 'loading' | 'running' | 'error';
export type CameraErrorKind = 'none' | 'denied' | 'not_found' | 'unsupported' | 'other';

export interface CameraGestureCallbacks {
  readonly onStatusChange: (status: CameraGestureStatus, message: string) => void;
  readonly onGestureFrame: (output: GestureOutput, rawLabel: HandGestureLabel) => void;
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const MEDIAPIPE_CACHE_NAME = 'christmas-tree-mediapipe-v1';
const MEDIAPIPE_WASM_JS_REL = 'wasm/vision_wasm_internal.js';
const MEDIAPIPE_WASM_BIN_REL = 'wasm/vision_wasm_internal.wasm';
const MEDIAPIPE_MODEL_REL = 'hand_landmarker.task';
const MEDIAPIPE_MODEL_GZ_REL = 'hand_landmarker.task.gz';
const DETECT_INTERVAL_MS = 48; // ~21 Hz keeps mobile thermals cool while feeling instant

function withMediaPipeHash(relPath: string): string {
  const hashes =
    typeof __MEDIAPIPE_ASSET_HASHES__ === 'object' ? __MEDIAPIPE_ASSET_HASHES__ : {};
  const hash = hashes[relPath];
  return hash ? `./mediapipe/${relPath}?v=${hash}` : `./mediapipe/${relPath}`;
}

export function isValidTaskArchiveBuffer(bytes: Uint8Array): boolean {
  // MediaPipe .task bundles are zipaligned ZIP archives (often starting with 00 00 PK\x03\x04)
  if (bytes.byteLength <= 100_000) return false;
  const headerScanLimit = Math.min(16, bytes.byteLength - 4);
  for (let i = 0; i <= headerScanLimit; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      return true;
    }
  }
  const tailStart = Math.max(0, bytes.byteLength - 32);
  for (let i = bytes.byteLength - 4; i >= tailStart; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return true;
    }
  }
  return false;
}

export function resolvePreferredDelegates(isMobile: boolean): ReadonlyArray<'GPU' | 'CPU'> {
  // Mobile/iOS WebGL GPU delegate spawns a second WebGL context and compiles ~40 TFLite shaders
  // (2-6s startup stall + GPU contention with Three.js). WASM SIMD CPU runs identical weights in <0.4s.
  return isMobile ? ['CPU'] : ['GPU', 'CPU'];
}

function detectMobilePlatform(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    /iPhone|iPad|iPod|Android|Mobile|MicroMessenger/i.test(navigator.userAgent)
  );
}

async function fetchCachedMediaPipeBytes(url: string): Promise<ArrayBuffer> {
  const canUseCache = typeof caches !== 'undefined' && typeof caches.open === 'function';
  let cache: Cache | null = null;
  if (canUseCache) {
    try {
      cache = await caches.open(MEDIAPIPE_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        return await hit.arrayBuffer();
      }
    } catch {
      cache = null;
    }
  }

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch MediaPipe asset (${res.status}): ${url}`);
  }

  if (cache) {
    const toStore = res.clone();
    const targetPath = new URL(url, window.location.href).pathname;
    void cache
      .put(url, toStore)
      .then(async () => {
        const keys = await cache!.keys();
        for (const req of keys) {
          const reqUrl = new URL(req.url);
          if (reqUrl.pathname === targetPath && reqUrl.href !== new URL(url, window.location.href).href) {
            await cache!.delete(req);
          }
        }
      })
      .catch(() => {
        // Ignore storage quota or private-mode restrictions
      });
  }

  return res.arrayBuffer();
}

async function loadModelTaskBuffer(): Promise<Uint8Array> {
  const canDecompressGzip = typeof DecompressionStream === 'function';
  if (canDecompressGzip) {
    try {
      const gzBuf = await fetchCachedMediaPipeBytes(withMediaPipeHash(MEDIAPIPE_MODEL_GZ_REL));
      const directBytes = new Uint8Array(gzBuf);
      // Some servers/proxies auto-set Content-Encoding: gzip on .gz files so fetch() already gunzips it
      if (isValidTaskArchiveBuffer(directBytes)) {
        return directBytes;
      }
      const ds = new DecompressionStream('gzip');
      const decompressed = await new Response(new Blob([gzBuf]).stream().pipeThrough(ds)).arrayBuffer();
      const bytes = new Uint8Array(decompressed);
      if (isValidTaskArchiveBuffer(bytes)) {
        return bytes;
      }
    } catch {
      // Fall through cleanly to raw .task fallback
    }
  }
  const rawBuf = await fetchCachedMediaPipeBytes(withMediaPipeHash(MEDIAPIPE_MODEL_REL));
  return new Uint8Array(rawBuf);
}

interface PrefetchedMediaPipeAssets {
  readonly vision: typeof import('@mediapipe/tasks-vision');
  readonly wasmLoaderPath: string;
  readonly wasmBytes: ArrayBuffer;
  readonly modelBytes: Uint8Array;
}

interface HandLandmarkerLike {
  detectForVideo(
    video: HTMLVideoElement,
    timestampMs: number,
  ): {
    landmarks?: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>>;
    worldLandmarks?: ReadonlyArray<ReadonlyArray<HandLandmarkPoint>>;
  };
  close(): void;
}

/**
 * Self-hosted, lazy-loaded webcam hand-gesture recognizer powered by MediaPipe HandLandmarker.
 * Runs 100% locally on-device (zero frames uploaded) and cleanly stops all camera tracks on disable.
 */
export class CameraGestureService {
  private readonly videoEl: HTMLVideoElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D | null;
  private readonly badgeEl: HTMLElement;
  private readonly callbacks: CameraGestureCallbacks;
  private readonly controller = new GestureController();

  private landmarker: HandLandmarkerLike | null = null;
  private prefetchedAssetsPromise: Promise<PrefetchedMediaPipeAssets> | null = null;
  private modelInitPromise: Promise<HandLandmarkerLike> | null = null;
  private readonly isMobilePlatform: boolean;
  private stream: MediaStream | null = null;
  private streamLifecycleAbort: AbortController | null = null;
  private activeStartPromise: Promise<boolean> | null = null;
  private status: CameraGestureStatus = 'idle';
  private lastErrorKind: CameraErrorKind = 'none';
  private rafId: number | null = null;
  private lastDetectMs = 0;
  private lastVideoTime = -1;
  private startToken = 0;
  private idlePromptText: string = GESTURE_LABELS_ZH.none;
  private guidedPrompt: { readonly target: HandGestureLabel; readonly text: string } | null = null;

  constructor(
    videoEl: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement,
    badgeEl: HTMLElement,
    callbacks: CameraGestureCallbacks,
  ) {
    this.videoEl = videoEl;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d');
    this.badgeEl = badgeEl;
    this.callbacks = callbacks;
    this.isMobilePlatform = detectMobilePlatform();
  }

  public getStatus(): CameraGestureStatus {
    return this.status;
  }

  public isRunning(): boolean {
    return this.status === 'running';
  }

  public isModelReady(): boolean {
    return this.landmarker !== null;
  }

  public getLastErrorKind(): CameraErrorKind {
    return this.lastErrorKind;
  }

  public setIdlePrompt(text: string): void {
    const prev = this.idlePromptText;
    this.idlePromptText = text || GESTURE_LABELS_ZH.none;
    if (
      this.status === 'running' &&
      !this.guidedPrompt &&
      (this.badgeEl.textContent === prev || this.badgeEl.textContent === GESTURE_LABELS_ZH.none)
    ) {
      this.badgeEl.textContent = this.idlePromptText;
    }
  }

  /**
   * Guides the user toward a specific next gesture (e.g. fist to condense, five to release tree),
   * keeping the camera badge focused on that prompt until the target gesture is recognized or cleared.
   */
  public setGuidedPrompt(target: HandGestureLabel, text: string): void {
    this.guidedPrompt = { target, text };
    if (this.status === 'running') {
      this.badgeEl.textContent = text;
    }
  }

  public clearGuidedPrompt(): void {
    this.guidedPrompt = null;
    if (this.status === 'running') {
      this.badgeEl.textContent = this.idlePromptText;
    }
  }

  /**
   * Pure-network parallel prefetch (JS bundle + WASM binary + gzip-compressed model + Cache Storage).
   * Safe to invoke while the gift-box lid is waiting for user tap: zero WASM/WebGL compilation work,
   * so the 60fps unwrap stays silky smooth while gaining several seconds of download head-start.
   */
  public prefetchModelAssets(): Promise<PrefetchedMediaPipeAssets> {
    if (this.prefetchedAssetsPromise) return this.prefetchedAssetsPromise;

    const wasmLoaderPath = withMediaPipeHash(MEDIAPIPE_WASM_JS_REL);
    const wasmBinaryUrl = withMediaPipeHash(MEDIAPIPE_WASM_BIN_REL);

    const pending = Promise.all([
      import('@mediapipe/tasks-vision'),
      fetchCachedMediaPipeBytes(wasmLoaderPath).catch(() => new ArrayBuffer(0)),
      fetchCachedMediaPipeBytes(wasmBinaryUrl),
      loadModelTaskBuffer(),
    ]).then(([vision, _loaderWarm, wasmBytes, modelBytes]) => ({
      vision,
      wasmLoaderPath,
      wasmBytes,
      modelBytes,
    }));

    this.prefetchedAssetsPromise = pending.catch((err) => {
      if (this.prefetchedAssetsPromise === pending) {
        this.prefetchedAssetsPromise = null;
      }
      throw err;
    });
    return this.prefetchedAssetsPromise;
  }

  /**
   * Silently preloads and initializes the self-hosted MediaPipe WASM & HandLandmarker model
   * in the background (never prompts for camera permission until start() is called).
   * Resolves true once the model is ready for zero-wait gesture recognition.
   */
  public preloadModel(): Promise<boolean> {
    if (this.landmarker) return Promise.resolve(true);
    return this.ensureLandmarkerLoaded()
      .then(() => true)
      .catch(() => false);
  }

  private ensureLandmarkerLoaded(): Promise<HandLandmarkerLike> {
    if (this.landmarker) return Promise.resolve(this.landmarker);
    if (this.modelInitPromise) return this.modelInitPromise;

    const pending = (async (): Promise<HandLandmarkerLike> => {
      const { vision, wasmLoaderPath, wasmBytes, modelBytes } = await this.prefetchModelAssets();
      const wasmBlobUrl = URL.createObjectURL(
        new Blob([wasmBytes], { type: 'application/wasm' }),
      );
      const fileset = {
        wasmLoaderPath,
        wasmBinaryPath: wasmBlobUrl,
      };
      const makeOpts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: {
          modelAssetBuffer: new Uint8Array(modelBytes),
          delegate,
        },
        runningMode: 'VIDEO' as const,
        numHands: 1,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.4,
      });

      try {
        const delegates = resolvePreferredDelegates(this.isMobilePlatform);
        let created: HandLandmarkerLike | null = null;
        let lastErr: unknown = null;
        for (const delegate of delegates) {
          try {
            created = await vision.HandLandmarker.createFromOptions(fileset, makeOpts(delegate));
            break;
          } catch (err) {
            lastErr = err;
          }
        }
        if (!created) {
          throw lastErr ?? new Error('HandLandmarker initialization failed');
        }
        this.landmarker = created;
        // Release raw WASM/model ArrayBuffers now that HandLandmarker owns its WASM heap copy
        this.prefetchedAssetsPromise = null;
        return created;
      } finally {
        URL.revokeObjectURL(wasmBlobUrl);
      }
    })();

    this.modelInitPromise = pending.catch((err) => {
      if (this.modelInitPromise === pending) {
        this.modelInitPromise = null;
      }
      throw err;
    });
    return this.modelInitPromise;
  }

  public async toggle(): Promise<void> {
    if (this.status === 'running' || this.status === 'loading') {
      this.stop();
      return;
    }
    await this.start();
  }

  public start(options: { readonly silent?: boolean } = {}): Promise<boolean> {
    if (this.status === 'running') return Promise.resolve(true);
    if (this.activeStartPromise) return this.activeStartPromise;

    const pending = this.startInternal(Boolean(options.silent));
    this.activeStartPromise = pending.finally(() => {
      if (this.activeStartPromise === pending) {
        this.activeStartPromise = null;
      }
    });
    return this.activeStartPromise;
  }

  private async startInternal(silent: boolean): Promise<boolean> {
    const token = ++this.startToken;
    this.lastErrorKind = 'none';
    this.controller.reset();

    if (!window.isSecureContext) {
      this.lastErrorKind = 'unsupported';
      this.setStatus('error', silent ? '' : '摄像头手势需要在 HTTPS 或本机安全环境下启用');
      return false;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.lastErrorKind = 'unsupported';
      this.setStatus('error', silent ? '' : '当前浏览器不支持摄像头接口');
      return false;
    }

    this.setStatus('loading', silent ? '' : '正在请求摄像头权限…');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio: false,
      });
    } catch (err) {
      if (token !== this.startToken) return false;
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        this.lastErrorKind = 'denied';
        this.setStatus('error', silent ? '' : '摄像头权限已拒绝，可点击「进入星云」直接体验');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        this.lastErrorKind = 'not_found';
        this.setStatus('error', silent ? '' : '未检测到可用摄像头，可点击「进入星云」直接体验');
      } else {
        this.lastErrorKind = 'other';
        this.setStatus('error', silent ? '' : '摄像头启动失败，可点击「进入星云」直接体验');
      }
      return false;
    }

    if (token !== this.startToken) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }

    this.stream = stream;
    this.videoEl.srcObject = stream;
    this.videoEl.playsInline = true;
    this.videoEl.muted = true;
    this.bindStreamLifecycleGuards(stream);
    try {
      await this.videoEl.play();
    } catch {
      // loadedmetadata listener in bindStreamLifecycleGuards retries play() cleanly on iOS/WeChat
    }

    if (token !== this.startToken) {
      this.stopStreamOnly();
      return false;
    }

    if (!this.landmarker) {
      this.setStatus('loading', '正在加载本地手势模型…');
      this.badgeEl.textContent = '加载模型中…';
    }

    try {
      await this.ensureLandmarkerLoaded();
    } catch (err) {
      if (token !== this.startToken) return false;
      this.stopStreamOnly();
      console.error('HandLandmarker initialization failed:', err);
      this.lastErrorKind = 'other';
      this.setStatus('error', '手势模型加载失败，可点击「进入星云」直接体验');
      return false;
    }

    if (token !== this.startToken) {
      this.stopStreamOnly();
      return false;
    }

    this.lastDetectMs = 0;
    this.lastVideoTime = -1;
    this.setStatus('running', '');
    this.badgeEl.textContent = this.guidedPrompt?.text ?? this.idlePromptText;
    this.scheduleLoop();
    return true;
  }

  public stop(): void {
    this.startToken++;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stopStreamOnly();
    this.controller.reset();
    this.clearOverlay();
    this.badgeEl.textContent = GESTURE_LABELS_ZH.none;
    if (this.status !== 'idle') {
      this.setStatus('idle', '手势识别已关闭');
    }
    this.callbacks.onGestureFrame(
      {
        state: 'IDLE',
        label: 'none',
        conf: 0,
        cx: 0.5,
        cy: 0.5,
        tipX: 0.5,
        tipY: 0.5,
        pinchD: 1,
        palm: 0,
        since: 0,
        committed: false,
        justEntered: false,
        dropped: true,
      },
      'none',
    );
  }

  public dispose(): void {
    this.stop();
    try {
      this.landmarker?.close();
    } catch {
      // Ignore cleanup errors
    }
    this.landmarker = null;
    this.prefetchedAssetsPromise = null;
    this.modelInitPromise = null;
  }

  private bindStreamLifecycleGuards(stream: MediaStream): void {
    this.streamLifecycleAbort?.abort();
    const ac = new AbortController();
    this.streamLifecycleAbort = ac;
    const { signal } = ac;

    this.videoEl.addEventListener(
      'loadedmetadata',
      () => {
        if (this.stream === stream && this.videoEl.paused) {
          void this.videoEl.play().catch(() => {});
        }
      },
      { signal },
    );

    const handleTrackEnded = (): void => {
      if (this.stream === stream && (this.status === 'running' || this.status === 'loading')) {
        this.stop();
      }
    };
    for (const track of stream.getVideoTracks()) {
      track.addEventListener('ended', handleTrackEnded, { signal });
    }

    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden || this.stream !== stream) return;
        const tracks = stream.getVideoTracks();
        if (tracks.length === 0 || tracks.every((t) => t.readyState === 'ended')) {
          this.stop();
          return;
        }
        if (this.videoEl.paused) {
          void this.videoEl.play().catch(() => {});
        }
      },
      { signal },
    );
  }

  private stopStreamOnly(): void {
    this.streamLifecycleAbort?.abort();
    this.streamLifecycleAbort = null;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.videoEl.srcObject = null;
  }

  private setStatus(next: CameraGestureStatus, message: string): void {
    this.status = next;
    this.callbacks.onStatusChange(next, message);
  }

  private clearOverlay(): void {
    if (!this.overlayCtx) return;
    this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  private drawLandmarks(landmarks: readonly HandLandmarkPoint[], label: HandGestureLabel): void {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const activeAccent =
      label === 'five'
        ? '#7ce6ff'
        : label === 'fist' || label === 'circle'
          ? '#ffcf72'
          : label === 'two' || label === 'heart'
            ? '#ff9ecb'
            : '#8ef5c4';

    ctx.save();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = activeAccent;
    ctx.globalAlpha = 0.82;
    ctx.beginPath();
    for (const [i, j] of HAND_CONNECTIONS) {
      const a = landmarks[i];
      const b = landmarks[j];
      if (!a || !b) continue;
      // Mirrored X so skeleton matches mirrored selfie preview
      ctx.moveTo((1 - a.x) * w, a.y * h);
      ctx.lineTo((1 - b.x) * w, b.y * h);
    }
    ctx.stroke();

    ctx.fillStyle = '#fff9e8';
    ctx.globalAlpha = 0.96;
    for (let i = 0; i < landmarks.length; i++) {
      const pt = landmarks[i]!;
      const r = i === 4 || i === 8 || i === 12 || i === 16 || i === 20 ? 2.8 : 1.9;
      ctx.beginPath();
      ctx.arc((1 - pt.x) * w, pt.y * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private scheduleLoop(): void {
    if (this.status !== 'running') return;
    this.rafId = window.requestAnimationFrame((now) => {
      this.rafId = null;
      if (this.status !== 'running') return;

      if (!document.hidden && this.landmarker && this.videoEl.readyState >= 2) {
        const videoTime = this.videoEl.currentTime;
        if (now - this.lastDetectMs >= DETECT_INTERVAL_MS && videoTime !== this.lastVideoTime) {
          this.lastDetectMs = now;
          this.lastVideoTime = videoTime;
          try {
            const res = this.landmarker.detectForVideo(this.videoEl, now);
            const firstHand = res.landmarks?.[0];
            if (firstHand && firstHand.length >= 21) {
              const aspectRatio =
                this.videoEl.videoWidth > 0 && this.videoEl.videoHeight > 0
                  ? this.videoEl.videoWidth / this.videoEl.videoHeight
                  : 1;
              const sample = classifyHandLandmarks(firstHand, now, {
                aspectRatio,
                worldLandmarks: res.worldLandmarks?.[0] ?? null,
              });
              const out = this.controller.update(sample);
              const displayLabel = out.committed ? out.label : sample.label;
              this.drawLandmarks(firstHand, displayLabel);
              this.badgeEl.textContent = this.guidedPrompt
                ? displayLabel === this.guidedPrompt.target
                  ? GESTURE_LABELS_ZH[displayLabel]
                  : this.guidedPrompt.text
                : displayLabel === 'none'
                  ? this.idlePromptText
                  : GESTURE_LABELS_ZH[displayLabel];
              this.callbacks.onGestureFrame(out, sample.label);
            } else {
              this.clearOverlay();
              const out = this.controller.lost(now);
              this.badgeEl.textContent = this.guidedPrompt
                ? out.label === this.guidedPrompt.target
                  ? GESTURE_LABELS_ZH[out.label]
                  : this.guidedPrompt.text
                : out.label === 'none'
                  ? this.idlePromptText
                  : GESTURE_LABELS_ZH[out.label];
              this.callbacks.onGestureFrame(out, 'none');
            }
          } catch {
            // Skip occasional decode hiccup without killing camera loop
          }
        }
      }

      this.scheduleLoop();
    });
  }
}

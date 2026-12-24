import {
  classifyHandLandmarks,
  GESTURE_LABELS_ZH,
  GestureController,
  type GestureOutput,
  type HandGestureLabel,
  type HandLandmarkPoint,
} from './gestureController';

export type CameraGestureStatus = 'idle' | 'loading' | 'running' | 'error';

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

const MEDIAPIPE_WASM_BASE = './mediapipe/wasm';
const MEDIAPIPE_MODEL_URL = './mediapipe/hand_landmarker.task';
const DETECT_INTERVAL_MS = 48; // ~21 Hz keeps mobile thermals cool while feeling instant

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
  private modelInitPromise: Promise<HandLandmarkerLike> | null = null;
  private stream: MediaStream | null = null;
  private status: CameraGestureStatus = 'idle';
  private rafId: number | null = null;
  private lastDetectMs = 0;
  private lastVideoTime = -1;
  private startToken = 0;
  private idlePromptText: string = GESTURE_LABELS_ZH.none;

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

  public setIdlePrompt(text: string): void {
    this.idlePromptText = text || GESTURE_LABELS_ZH.none;
    if (this.status === 'running' && this.badgeEl.textContent === GESTURE_LABELS_ZH.none) {
      this.badgeEl.textContent = this.idlePromptText;
    }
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
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
      const makeOpts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: {
          modelAssetPath: MEDIAPIPE_MODEL_URL,
          delegate,
        },
        runningMode: 'VIDEO' as const,
        numHands: 1,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.4,
      });
      let created: HandLandmarkerLike;
      try {
        created = await vision.HandLandmarker.createFromOptions(fileset, makeOpts('GPU'));
      } catch {
        created = await vision.HandLandmarker.createFromOptions(fileset, makeOpts('CPU'));
      }
      this.landmarker = created;
      return created;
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

  public async start(): Promise<boolean> {
    if (this.status === 'running' || this.status === 'loading') return true;
    const token = ++this.startToken;
    this.controller.reset();

    if (!window.isSecureContext) {
      this.setStatus('error', '摄像头手势需要在 HTTPS 或本机安全环境下启用');
      return false;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.setStatus('error', '当前浏览器不支持摄像头接口');
      return false;
    }

    this.setStatus('loading', '正在请求摄像头权限…');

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
        this.setStatus('error', '摄像头权限已拒绝，可在浏览器地址栏重新开启');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        this.setStatus('error', '未检测到可用摄像头设备');
      } else {
        this.setStatus('error', '摄像头启动失败，请检查设备占用后重试');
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
    try {
      await this.videoEl.play();
    } catch {
      // Some browsers resolve play once metadata arrives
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
      this.setStatus('error', '手势模型加载失败，请稍后重试');
      return false;
    }

    if (token !== this.startToken) {
      this.stopStreamOnly();
      return false;
    }

    this.lastDetectMs = 0;
    this.lastVideoTime = -1;
    this.setStatus('running', '');
    this.badgeEl.textContent = this.idlePromptText;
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
    this.modelInitPromise = null;
  }

  private stopStreamOnly(): void {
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
        : label === 'fist'
          ? '#ffcf72'
          : label === 'two' || label === 'heart'
            ? '#ff9ecb'
            : label === 'circle'
              ? '#ff6b8a'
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
              this.badgeEl.textContent =
                displayLabel === 'none' ? this.idlePromptText : GESTURE_LABELS_ZH[displayLabel];
              this.callbacks.onGestureFrame(out, sample.label);
            } else {
              this.clearOverlay();
              const out = this.controller.lost(now);
              this.badgeEl.textContent =
                out.label === 'none' ? this.idlePromptText : GESTURE_LABELS_ZH[out.label];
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

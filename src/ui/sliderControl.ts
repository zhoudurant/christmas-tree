export interface SliderSample {
  readonly position: number; // -1..1
  readonly isDragging: boolean;
}

export class TactileSliderControl {
  private readonly trackEl: HTMLElement;
  private readonly knobEl: HTMLElement;
  private readonly onFirstInteract: () => void;

  private position = 0;
  private targetKeyboardPos = 0;
  private isDragging = false;
  private activePointerId: number | null = null;
  private hasInteracted = false;
  private keyboardHoldTimer: number | null = null;
  private keyboardDriving = false;
  private lastRenderedPos = Number.NaN;
  private lastAriaValue = Number.NaN;
  private cachedMinX = 0;
  private cachedSpan = 0;

  constructor(
    trackEl: HTMLElement,
    knobEl: HTMLElement,
    onFirstInteract: () => void,
  ) {
    this.trackEl = trackEl;
    this.knobEl = knobEl;
    this.onFirstInteract = onFirstInteract;
    this.bindEvents();
    this.renderKnob();
  }

  public sample(dt: number): SliderSample {
    if (!this.isDragging) {
      if (this.keyboardDriving) {
        // Glide briskly toward keyboard step target so arrow keys create smooth shake impulses
        const diff = this.targetKeyboardPos - this.position;
        this.position += diff * Math.min(1, dt * 22);
        if (Math.abs(diff) < 0.01) {
          this.position = this.targetKeyboardPos;
        }
        this.renderKnob();
      } else if (this.position !== 0) {
        // Gentle magnetic spring back toward center when released
        this.position += (0 - this.position) * Math.min(1, dt * 8.5);
        if (Math.abs(this.position) < 0.002) {
          this.position = 0;
        }
        this.renderKnob();
      }
    }

    return {
      position: this.position,
      isDragging: this.isDragging || this.keyboardDriving,
    };
  }

  public invalidateMetrics(): void {
    this.cachedSpan = 0;
  }

  public reset(): void {
    this.position = 0;
    this.targetKeyboardPos = 0;
    this.isDragging = false;
    this.keyboardDriving = false;
    this.activePointerId = null;
    this.hasInteracted = false;
    this.knobEl.classList.add('is-idle');
    this.renderKnob();
  }

  private markInteracted(): void {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.knobEl.classList.remove('is-idle');
    }
    this.onFirstInteract();
  }

  private refreshTrackMetrics(): void {
    const rect = this.trackEl.getBoundingClientRect();
    const usablePadding = 22;
    this.cachedMinX = rect.left + usablePadding;
    this.cachedSpan = Math.max(1, rect.right - usablePadding - this.cachedMinX);
  }

  private clientXToNormalized(clientX: number): number {
    if (this.cachedSpan <= 0) {
      this.refreshTrackMetrics();
    }
    const ratio = (clientX - this.cachedMinX) / this.cachedSpan;
    const clamped = Math.max(0, Math.min(1, ratio));
    return clamped * 2 - 1;
  }

  private renderKnob(): void {
    if (Math.abs(this.position - this.lastRenderedPos) < 0.0005) return;
    this.lastRenderedPos = this.position;
    const pct = ((this.position + 1) / 2) * 100;
    const insetPct = 5 + pct * 0.9;
    this.knobEl.style.left = `${insetPct.toFixed(2)}%`;
    const ariaVal = Math.round(this.position * 100);
    if (ariaVal !== this.lastAriaValue) {
      this.lastAriaValue = ariaVal;
      this.trackEl.setAttribute('aria-valuenow', String(ariaVal));
    }
  }

  private bindEvents(): void {
    this.trackEl.addEventListener(
      'touchstart',
      () => {
        this.onFirstInteract();
      },
      { passive: true },
    );

    this.trackEl.addEventListener(
      'touchend',
      () => {
        this.onFirstInteract();
      },
      { passive: true },
    );

    this.trackEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        e.preventDefault();
      }
      this.markInteracted();
      this.keyboardDriving = false;
      this.isDragging = true;
      this.activePointerId = e.pointerId;
      this.refreshTrackMetrics();
      try {
        this.trackEl.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in automated browsers may not carry an active capture id
      }
      this.position = this.clientXToNormalized(e.clientX);
      this.renderKnob();
    });

    this.trackEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.isDragging) return;
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
      this.position = this.clientXToNormalized(e.clientX);
      this.renderKnob();
    });

    const releasePointer = (e: PointerEvent): void => {
      if (!this.isDragging) return;
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
      this.isDragging = false;
      this.activePointerId = null;
      this.onFirstInteract();
      try {
        if (this.trackEl.hasPointerCapture(e.pointerId)) {
          this.trackEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    };

    this.trackEl.addEventListener('pointerup', releasePointer);
    this.trackEl.addEventListener('pointercancel', releasePointer);

    // Keyboard accessibility: pressing Left / Right shakes the slider vigorously
    this.trackEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      this.markInteracted();
      this.keyboardDriving = true;
      this.targetKeyboardPos = e.key === 'ArrowLeft' ? -0.78 : 0.78;
      if (this.keyboardHoldTimer !== null) {
        window.clearTimeout(this.keyboardHoldTimer);
      }
      this.keyboardHoldTimer = window.setTimeout(() => {
        this.keyboardDriving = false;
        this.keyboardHoldTimer = null;
      }, 240);
    });
  }
}

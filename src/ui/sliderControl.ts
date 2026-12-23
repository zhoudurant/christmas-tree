export interface SliderSample {
  readonly position: number; // -1..1
  readonly isDragging: boolean;
}

export class TactileSliderControl {
  private readonly trackEl: HTMLElement;
  private readonly knobEl: HTMLElement;
  private readonly onInteract: () => void;

  private position = 0;
  private targetKeyboardPos = 0;
  private isDragging = false;
  private isDisabled = false;
  private activePointerId: number | null = null;
  private hasInteracted = false;
  private keyboardHoldTimer: number | null = null;
  private keyboardDriving = false;
  private lastRenderedPos = Number.NaN;
  private lastAriaValue = Number.NaN;
  private cachedMinX = 0;
  private cachedSpan = 0;
  private readonly abortController = new AbortController();

  constructor(
    trackEl: HTMLElement,
    knobEl: HTMLElement,
    onInteract: () => void,
  ) {
    this.trackEl = trackEl;
    this.knobEl = knobEl;
    this.onInteract = onInteract;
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

  public setDisabled(disabled: boolean): void {
    this.isDisabled = disabled;
    if (disabled) {
      this.releaseActiveInteraction(false);
    }
  }

  public reset(): void {
    this.releaseActiveInteraction(false);
    this.position = 0;
    this.targetKeyboardPos = 0;
    this.hasInteracted = false;
    this.knobEl.classList.add('is-idle');
    this.renderKnob();
  }

  public dispose(): void {
    this.releaseActiveInteraction(false);
    this.abortController.abort();
  }

  private releaseActiveInteraction(notifyInteract: boolean): void {
    if (this.keyboardHoldTimer !== null) {
      window.clearTimeout(this.keyboardHoldTimer);
      this.keyboardHoldTimer = null;
    }
    this.keyboardDriving = false;
    const pointerId = this.activePointerId;
    const wasDragging = this.isDragging;
    this.isDragging = false;
    this.activePointerId = null;
    if (pointerId !== null) {
      try {
        if (this.trackEl.hasPointerCapture(pointerId)) {
          this.trackEl.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore
      }
    }
    if (notifyInteract && wasDragging) {
      this.onInteract();
    }
  }

  private markInteracted(): void {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.knobEl.classList.remove('is-idle');
    }
    this.onInteract();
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
    const { signal } = this.abortController;

    this.trackEl.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (this.isDisabled) return;
        // Ignore non-primary mouse buttons (prevents right-click context menu from sticking drag state)
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // Ignore secondary fingers while an active drag is already in flight (prevents fake velocity spikes)
        if (this.isDragging) return;
        if (e.pointerType === 'mouse') {
          e.preventDefault();
        }
        this.markInteracted();
        if (this.keyboardHoldTimer !== null) {
          window.clearTimeout(this.keyboardHoldTimer);
          this.keyboardHoldTimer = null;
        }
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
      },
      { signal },
    );

    this.trackEl.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (!this.isDragging || this.isDisabled) return;
        if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
        this.position = this.clientXToNormalized(e.clientX);
        this.renderKnob();
      },
      { signal },
    );

    const releasePointer = (e: PointerEvent): void => {
      if (!this.isDragging) return;
      if (this.activePointerId !== null && e.pointerId !== this.activePointerId) return;
      this.releaseActiveInteraction(true);
    };

    this.trackEl.addEventListener('pointerup', releasePointer, { signal });
    this.trackEl.addEventListener('pointercancel', releasePointer, { signal });
    this.trackEl.addEventListener('lostpointercapture', releasePointer, { signal });

    window.addEventListener(
      'blur',
      () => {
        this.releaseActiveInteraction(false);
      },
      { signal },
    );

    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) {
          this.releaseActiveInteraction(false);
        }
      },
      { signal },
    );

    // Keyboard accessibility: pressing Left / Right shakes the slider vigorously
    this.trackEl.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        if (this.isDisabled) return;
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
      },
      { signal },
    );
  }
}

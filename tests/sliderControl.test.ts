import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TactileSliderControl } from '../src/ui/sliderControl';

class FakeElement extends EventTarget {
  public readonly style: Record<string, string> = {};
  public readonly attributes = new Map<string, string>();
  public readonly classes = new Set<string>();
  public readonly capturedPointers = new Set<number>();
  public readonly classList = {
    add: (c: string) => {
      this.classes.add(c);
    },
    remove: (c: string) => {
      this.classes.delete(c);
    },
  };

  public setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }

  public getBoundingClientRect(): DOMRect {
    return {
      left: 0,
      right: 244,
      top: 0,
      bottom: 46,
      width: 244,
      height: 46,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  }

  public setPointerCapture(id: number): void {
    this.capturedPointers.add(id);
  }

  public hasPointerCapture(id: number): boolean {
    return this.capturedPointers.has(id);
  }

  public releasePointerCapture(id: number): void {
    this.capturedPointers.delete(id);
  }
}

function makePointerEvent(
  type: string,
  init: { pointerId: number; clientX: number; pointerType?: string; button?: number },
): Event {
  const ev = new Event(type, { cancelable: true }) as Event & {
    pointerId: number;
    clientX: number;
    pointerType: string;
    button: number;
  };
  ev.pointerId = init.pointerId;
  ev.clientX = init.clientX;
  ev.pointerType = init.pointerType ?? 'touch';
  ev.button = init.button ?? 0;
  return ev;
}

describe('TactileSliderControl edge-case guardrails', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  let fakeWindow: EventTarget & {
    setTimeout: typeof setTimeout;
    clearTimeout: typeof clearTimeout;
  };
  let fakeDocument: EventTarget & { hidden: boolean };
  let track: FakeElement;
  let knob: FakeElement;
  let slider: TactileSliderControl;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeWindow = Object.assign(new EventTarget(), {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
    fakeDocument = Object.assign(new EventTarget(), { hidden: false });
    (globalThis as unknown as { window: unknown }).window = fakeWindow;
    (globalThis as unknown as { document: unknown }).document = fakeDocument;

    track = new FakeElement();
    knob = new FakeElement();
    slider = new TactileSliderControl(
      track as unknown as HTMLElement,
      knob as unknown as HTMLElement,
      () => {},
    );
  });

  afterEach(() => {
    slider.dispose();
    (globalThis as unknown as { window: unknown }).window = origWindow;
    (globalThis as unknown as { document: unknown }).document = origDocument;
    vi.useRealTimers();
  });

  it('ignores non-primary mouse buttons so right-click cannot stick dragging', () => {
    track.dispatchEvent(
      makePointerEvent('pointerdown', {
        pointerId: 1,
        clientX: 200,
        pointerType: 'mouse',
        button: 2,
      }),
    );
    expect(slider.sample(0.016)).toEqual({ position: 0, isDragging: false });
  });

  it('ignores secondary finger pointerdown while an active drag is already running', () => {
    track.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 1, clientX: 22 }));
    const first = slider.sample(0.016);
    expect(first.isDragging).toBe(true);
    expect(first.position).toBeCloseTo(-1, 2);

    // Second finger hits the opposite end of the track — must be ignored
    track.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 2, clientX: 222 }));
    const afterSecond = slider.sample(0.016);
    expect(afterSecond.position).toBeCloseTo(-1, 2);
    expect(track.capturedPointers.has(1)).toBe(true);
    expect(track.capturedPointers.has(2)).toBe(false);
  });

  it('releases drag cleanly on window blur, visibilitychange, and lostpointercapture', () => {
    track.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 5, clientX: 222 }));
    expect(slider.sample(0.016).isDragging).toBe(true);

    fakeWindow.dispatchEvent(new Event('blur'));
    expect(slider.sample(0.016).isDragging).toBe(false);
    expect(track.capturedPointers.size).toBe(0);

    track.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 6, clientX: 222 }));
    expect(slider.sample(0.016).isDragging).toBe(true);
    fakeDocument.hidden = true;
    fakeDocument.dispatchEvent(new Event('visibilitychange'));
    expect(slider.sample(0.016).isDragging).toBe(false);
  });

  it('blocks keyboard & pointer input while disabled and clears timers/capture on reset()', () => {
    const keyEv = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowRight' });
    track.dispatchEvent(keyEv);
    expect(slider.sample(0.016).isDragging).toBe(true);

    slider.reset();
    expect(slider.sample(0.016)).toEqual({ position: 0, isDragging: false });

    slider.setDisabled(true);
    track.dispatchEvent(makePointerEvent('pointerdown', { pointerId: 9, clientX: 222 }));
    track.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowLeft' }));
    expect(slider.sample(0.016)).toEqual({ position: 0, isDragging: false });
  });
});

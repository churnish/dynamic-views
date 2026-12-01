/** ResizeObserver stand-ins: jsdom has none, and the code under test builds one off the element's window. A suite installs one as `window.ResizeObserver` and resets its `instances` before each test. */

import { vi } from 'vitest';

/** Observes nothing and never delivers, for code that only needs one to construct. */
export class InertResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/** Records every instance built, with the callback it was handed and spies for its methods, so a test can assert the calls and deliver entries of its own shape through `callback`. */
export class RecordingResizeObserver {
  static instances: RecordingResizeObserver[] = [];
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
  constructor(readonly callback: ResizeObserverCallback) {
    RecordingResizeObserver.instances.push(this);
  }
}

/** Records every instance built, the elements it observes and whether it was disconnected, and delivers one content-box entry of a given size. */
export class StubResizeObserver {
  static instances: StubResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(readonly callback: ResizeObserverCallback) {
    StubResizeObserver.instances.push(this);
  }
  observe(el: Element): void {
    this.observed.push(el);
  }
  unobserve(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
  deliver(width: number, height: number): void {
    this.callback(
      [{ contentRect: { width, height } } as unknown as ResizeObserverEntry],
      this
    );
  }
}

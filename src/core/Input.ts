/**
 * Keyboard + mouse input with pointer lock, and a click-drag fallback when
 * pointer lock is not available (for example inside sandboxed iframes).
 */
export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private released = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  mouseDown = [false, false, false];
  private mousePressed = [false, false, false];
  pointerLocked = false;
  pointerLockFailed = false;
  /** When false (menus), keys are not swallowed and the cursor stays free. */
  gameplayActive = false;
  private dragging = false;
  private gestureRequest = false;
  onPointerLockChange: ((locked: boolean) => void) | null = null;
  private lastRequestAt = -1e9;
  /** A lock request is in flight (a second one can make the browser grant and drop it). */
  private lockPendingUntil = 0;
  /** Gesture-backed requests the browser refused in a row; only repeated refusals mean "no lock here". */
  private lockFailures = 0;
  private lastUnlockAt = -1e9;
  /**
   * Set once the player touches the screen: there is no cursor to lock, the
   * on-screen controls drive the game, and a finger dragged across the free
   * part of the screen turns the camera.
   */
  touchActive = false;
  onTouchActive: (() => void) | null = null;
  /** Analog stick from the on-screen controls, each axis -1..1 (y is forward). */
  stickX = 0;
  stickY = 0;
  private lookTouch: { id: number; x: number; y: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.style.touchAction = 'none';
    // ?touch: start in touch mode and let the mouse act as a finger (for previewing phones on a computer)
    const forceTouch = new URLSearchParams(location.search).has('touch');
    if (forceTouch) this.touchActive = true;
    const isTouch = (e: PointerEvent) => e.pointerType === 'touch' || forceTouch;
    window.addEventListener('pointerdown', (e) => {
      if (isTouch(e) && !this.touchActive) {
        this.touchActive = true;
        this.onTouchActive?.();
      }
    }, { capture: true });
    // drag on the open screen to look around (the on-screen controls sit above the canvas)
    canvas.addEventListener('pointerdown', (e) => {
      if (!isTouch(e) || this.lookTouch) return;
      this.lookTouch = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    window.addEventListener('pointermove', (e) => {
      const t = this.lookTouch;
      if (!t || e.pointerId !== t.id) return;
      if (this.gameplayActive) {
        // a finger covers less ground than a mouse: scale it up a little
        this.mouseDX += (e.clientX - t.x) * 1.6;
        this.mouseDY += (e.clientY - t.y) * 1.6;
      }
      t.x = e.clientX;
      t.y = e.clientY;
    });
    const endLook = (e: PointerEvent) => {
      if (this.lookTouch && e.pointerId === this.lookTouch.id) this.lookTouch = null;
    };
    window.addEventListener('pointerup', endLook);
    window.addEventListener('pointercancel', endLook);

    window.addEventListener('keydown', (e) => this.onKeyDown(e), { capture: true });
    window.addEventListener('keyup', (e) => this.onKeyUp(e), { capture: true });
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });

    canvas.addEventListener('mousedown', (e) => {
      this.mouseDown[e.button] = true;
      this.mousePressed[e.button] = true;
      if (this.gameplayActive) {
        if (!this.pointerLocked) {
          this.requestPointerLock(true);
          this.dragging = true;
        }
        e.preventDefault();
      }
    });
    window.addEventListener('mouseup', (e) => {
      this.mouseDown[e.button] = false;
      this.dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.gameplayActive) return;
      if (this.pointerLocked || (this.pointerLockFailed && this.dragging)) {
        // Some browsers report absurd deltas on the first locked event.
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.gameplayActive) {
          this.wheel += Math.sign(e.deltaY);
          e.preventDefault();
        }
      },
      { passive: false },
    );
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.lockPendingUntil = 0;
      if (this.pointerLocked) {
        this.lockFailures = 0;
        this.pointerLockFailed = false;
      } else this.lastUnlockAt = performance.now();
      this.onPointerLockChange?.(this.pointerLocked);
    });
    document.addEventListener('pointerlockerror', () => {
      this.lockPendingUntil = 0;
      if (this.gestureRequest) this.noteLockFailure();
    });
  }

  private onKeyDown(e: KeyboardEvent) {
    // A key press is a user gesture, so it can capture the cursor (W to start running locks it).
    if (this.gameplayActive && !this.pointerLocked && !this.pointerLockFailed && !e.repeat && e.code !== 'Escape' && !e.metaKey && !e.altKey) this.requestPointerLock(true);
    // Never block browser/devtools shortcuts outside of gameplay.
    if (this.gameplayActive) {
      const allow = e.code === 'F5' || e.code === 'F11' || e.code === 'F12';
      // Swallow Ctrl+key combos (Ctrl+D bookmark, Ctrl+S save...) while playing,
      // since Ctrl is the dive/slide key.
      if (!allow) e.preventDefault();
    }
    if (!e.repeat) {
      this.down.add(e.code);
      this.pressed.add(e.code);
    }
  }

  private onKeyUp(e: KeyboardEvent) {
    this.down.delete(e.code);
    this.released.add(e.code);
    if (this.gameplayActive) e.preventDefault();
  }

  reset() {
    this.down.clear();
    this.mouseDown = [false, false, false];
    this.dragging = false;
    this.stickX = 0;
    this.stickY = 0;
    this.lookTouch = null;
  }

  /** On-screen buttons press and release keys exactly as the keyboard does. */
  pressKey(code: string) {
    if (this.down.has(code)) return;
    this.down.add(code);
    this.pressed.add(code);
  }
  releaseKey(code: string) {
    if (!this.down.has(code)) return;
    this.down.delete(code);
    this.released.add(code);
  }

  /** fromGesture: called from a click. Only those failures mean "unsupported here". */
  requestPointerLock(fromGesture = false) {
    if (this.pointerLocked || this.touchActive) return;
    if (performance.now() < this.lockPendingUntil) return;
    // A second request while one is pending can make the browser grant and
    // then drop the lock, which reads as the player pressing Esc.
    const now = performance.now();
    if (!fromGesture && now - this.lastRequestAt < 1500) return;
    this.lastRequestAt = now;
    this.gestureRequest = fromGesture;
    this.lockPendingUntil = now + 1000;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function')
        p.catch(() => {
          this.lockPendingUntil = 0;
          if (fromGesture) this.noteLockFailure();
        });
    } catch {
      this.lockPendingUntil = 0;
      if (fromGesture) this.noteLockFailure();
    }
  }

  /**
   * One refusal is usually temporary (Chrome refuses for about a second after
   * Esc releases the cursor), so keep asking on every click / key press. Only
   * after several refusals in a row fall back to drag-to-look.
   */
  private noteLockFailure() {
    // Chrome refuses re-locking for about a second after the cursor was released: not a real failure
    if (performance.now() - this.lastUnlockAt < 1600) return;
    if (++this.lockFailures >= 4) this.pointerLockFailed = true;
  }

  exitPointerLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isDown(...codes: string[]) {
    for (const c of codes) if (this.down.has(c)) return true;
    return false;
  }

  wasPressed(...codes: string[]) {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  wasReleased(...codes: string[]) {
    for (const c of codes) if (this.released.has(c)) return true;
    return false;
  }

  wasMousePressed(button: number) {
    return this.mousePressed[button];
  }

  consumeMouse() {
    const d = { x: this.mouseDX, y: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
    this.mousePressed = [false, false, false];
    this.wheel = 0;
  }

  // ---- Game-level bindings ----
  get moveX() {
    const keys = (this.isDown('KeyD', 'ArrowRight') ? 1 : 0) - (this.isDown('KeyA', 'ArrowLeft') ? 1 : 0);
    return keys !== 0 ? keys : this.stickX;
  }
  get moveY() {
    const keys = (this.isDown('KeyW', 'ArrowUp') ? 1 : 0) - (this.isDown('KeyS', 'ArrowDown') ? 1 : 0);
    return keys !== 0 ? keys : this.stickY;
  }
  get sprint() {
    return this.isDown('ShiftLeft', 'ShiftRight');
  }
  get jumpPressed() {
    return this.wasPressed('Space');
  }
  get jumpHeld() {
    return this.isDown('Space');
  }
  /** Ctrl is the documented key; C and right mouse are safe alternatives. */
  get divePressed() {
    return this.wasPressed('ControlLeft', 'ControlRight', 'KeyC') || this.mousePressed[2];
  }
  /** Fire the snowball blaster: F, or left click while the camera is captured. */
  get firePressed() {
    return this.wasPressed('KeyF') || (this.mousePressed[0] && !!document.pointerLockElement);
  }
  /** Held trigger for automatic weapons. */
  get fireHeld() {
    return this.isDown('KeyF') || (this.mouseDown[0] && !!document.pointerLockElement);
  }
  get lockPressed() {
    return this.wasPressed('KeyQ');
  }
  get interactPressed() {
    return this.wasPressed('KeyE');
  }
}

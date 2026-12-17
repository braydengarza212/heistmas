import type { Input } from '../core/Input';

/**
 * On-screen controls for phones and tablets: a floating thumbstick on the
 * lower left, action buttons on the lower right and a pause button at the
 * top. Buttons press the same keys the keyboard uses, so the game code does
 * not need to know where its input came from.
 */
export class TouchControls {
  private el: HTMLDivElement;
  private zone: HTMLDivElement;
  private base: HTMLDivElement;
  private knob: HTMLDivElement;
  private runBtn: HTMLButtonElement;
  private fireBtn: HTMLButtonElement;
  private camBtn: HTMLButtonElement;
  private stickId: number | null = null;
  private origin = { x: 0, y: 0 };
  private readonly radius = 52;
  private running = false;
  /** Last stick direction sent as a key tap, for minigames that read single presses. */
  private flickDir: string | null = null;
  private visible = false;

  constructor(
    root: HTMLElement,
    private input: Input,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'touch-ui';
    this.el.innerHTML = `
      <div class="tc-zone"><div class="tc-base"><div class="tc-knob"></div></div></div>
      <button class="tc-btn tc-pause" aria-label="Pause">❚❚</button>
      <button class="tc-btn tc-jump" data-key="Space">JUMP</button>
      <button class="tc-btn tc-dive" data-key="KeyC">DIVE</button>
      <button class="tc-btn tc-use" data-key="KeyE">E</button>
      <button class="tc-btn tc-run">RUN</button>
      <button class="tc-btn tc-fire" data-key="KeyF">FIRE</button>
      <button class="tc-btn tc-cam" data-key="KeyQ" aria-label="Lock camera">Q</button>`;
    root.appendChild(this.el);
    this.zone = this.el.querySelector('.tc-zone')!;
    this.base = this.el.querySelector('.tc-base')!;
    this.knob = this.el.querySelector('.tc-knob')!;
    this.runBtn = this.el.querySelector('.tc-run')!;
    this.fireBtn = this.el.querySelector('.tc-fire')!;
    this.camBtn = this.el.querySelector('.tc-cam')!;

    // hold-to-press buttons
    for (const btn of Array.from(this.el.querySelectorAll<HTMLButtonElement>('[data-key]'))) {
      const code = btn.dataset.key!;
      const release = () => {
        btn.classList.remove('down');
        this.input.releaseKey(code);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture(e.pointerId);
        btn.classList.add('down');
        this.input.pressKey(code);
      });
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    }

    this.runBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.setRunning(!this.running);
    });

    this.el.querySelector('.tc-pause')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      // the game pauses on Esc; send a real key event so every listener sees it
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape' }));
    });

    this.zone.addEventListener('pointerdown', (e) => this.stickStart(e));
    window.addEventListener('pointermove', (e) => this.stickMove(e));
    window.addEventListener('pointerup', (e) => this.stickEnd(e));
    window.addEventListener('pointercancel', (e) => this.stickEnd(e));
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Called every frame. `weapon` shows the fire button; `camLocked` lights the Q button. */
  update(visible: boolean, weapon: boolean, camLocked = false) {
    this.camBtn.classList.toggle('locked', camLocked);
    if (visible !== this.visible) {
      this.visible = visible;
      this.el.classList.toggle('show', visible);
      if (!visible) this.releaseAll();
    }
    this.fireBtn.classList.toggle('on', weapon);
    this.camBtn.classList.toggle('on', weapon);
  }

  private setRunning(on: boolean) {
    this.running = on;
    this.runBtn.classList.toggle('down', on);
    if (on) this.input.pressKey('ShiftLeft');
    else this.input.releaseKey('ShiftLeft');
  }

  private releaseAll() {
    this.stickId = null;
    this.base.classList.remove('active');
    this.input.stickX = 0;
    this.input.stickY = 0;
    this.flickDir = null;
    this.setRunning(false);
    for (const code of ['Space', 'KeyC', 'KeyE', 'KeyF', 'KeyQ']) this.input.releaseKey(code);
    for (const b of Array.from(this.el.querySelectorAll('.tc-btn.down'))) b.classList.remove('down');
  }

  private stickStart(e: PointerEvent) {
    if (this.stickId !== null) return;
    e.preventDefault();
    this.stickId = e.pointerId;
    const r = this.zone.getBoundingClientRect();
    // keep the whole stick on screen
    this.origin.x = Math.min(Math.max(e.clientX, r.left + this.radius + 8), r.right - this.radius - 8);
    this.origin.y = Math.min(Math.max(e.clientY, r.top + this.radius + 8), r.bottom - this.radius - 8);
    this.base.style.left = `${this.origin.x - r.left}px`;
    this.base.style.top = `${this.origin.y - r.top}px`;
    this.base.classList.add('active');
    this.stickMove(e);
  }

  private stickMove(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    let dx = e.clientX - this.origin.x;
    let dy = e.clientY - this.origin.y;
    const len = Math.hypot(dx, dy);
    if (len > this.radius) {
      dx *= this.radius / len;
      dy *= this.radius / len;
    }
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.min(len / this.radius, 1);
    // small dead zone so a resting thumb does not creep
    const dead = 0.14;
    const k = m < dead ? 0 : (m - dead) / (1 - dead) / (m || 1);
    this.input.stickX = (dx / this.radius) * k;
    this.input.stickY = (-dy / this.radius) * k;

    // flicks also tap a direction key (the hacking minigame reads single key presses)
    let dir: string | null = null;
    if (m > 0.6) dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'KeyD' : 'KeyA') : dy > 0 ? 'KeyS' : 'KeyW';
    else if (m < 0.3) dir = null;
    else dir = this.flickDir;
    if (dir && dir !== this.flickDir) {
      this.input.pressKey(dir);
      this.input.releaseKey(dir);
    }
    this.flickDir = dir;
  }

  private stickEnd(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.base.classList.remove('active');
    this.knob.style.transform = '';
    this.input.stickX = 0;
    this.input.stickY = 0;
    this.flickDir = null;
    // letting go of the stick stops a sprint, like releasing Shift
    if (this.running) this.setRunning(false);
  }
}

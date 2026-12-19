// Keyboard input with a shared, re-bindable action map. Edges are queued until a fixed step consumes them.
export type Action =
  | 'moveUp' | 'moveDown' | 'moveLeft' | 'moveRight' | 'jump'
  | 'rollUp' | 'rollDown' | 'rollLeft' | 'rollRight' | 'yawLeft' | 'yawRight'
  | 'restart' | 'pause';

export type Bindings = Record<Action, string[]>;

export const DEFAULT_BINDINGS: Bindings = {
  moveUp: ['KeyW'],
  moveDown: ['KeyS'],
  moveLeft: ['KeyA'],
  moveRight: ['KeyD'],
  jump: ['Space'],
  rollUp: ['ArrowUp'],
  rollDown: ['ArrowDown'],
  rollLeft: ['ArrowLeft'],
  rollRight: ['ArrowRight'],
  yawLeft: ['KeyQ'],
  yawRight: ['KeyE'],
  restart: ['KeyR'],
  pause: ['Escape'],
};

export class Input {
  private down = new Set<Action>();
  private pressedQueue = new Set<Action>();
  /** Order in which roll keys were pressed (latest last) for held auto-repeat. */
  private heldOrder: Action[] = [];
  private codeToAction = new Map<string, Action>();
  /** Called on any key press (e.g. to unlock audio). */
  onAnyKey: (() => void) | null = null;
  /** Called immediately for UI actions (pause) regardless of the sim. */
  onAction: ((a: Action) => void) | null = null;
  enabled = true;

  constructor(private bindings: Bindings = DEFAULT_BINDINGS, target: Window = window) {
    this.rebuild();
    target.addEventListener('keydown', this.handleDown, { capture: true });
    target.addEventListener('keyup', this.handleUp, { capture: true });
    target.addEventListener('blur', this.clear);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clear();
    });
  }

  setBindings(b: Bindings): void {
    this.bindings = b;
    this.rebuild();
    this.clear();
  }

  getBindings(): Bindings {
    return this.bindings;
  }

  private rebuild(): void {
    this.codeToAction.clear();
    for (const [action, codes] of Object.entries(this.bindings) as [Action, string[]][])
      for (const c of codes) this.codeToAction.set(c, action);
  }

  private handleDown = (e: KeyboardEvent): void => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
    this.onAnyKey?.();
    const a = this.codeToAction.get(e.code);
    if (!a) return;
    // Arrow keys and Space must not scroll the host page while the game has focus.
    e.preventDefault();
    if (e.repeat) return;
    this.onAction?.(a);
    if (!this.enabled) return;
    this.down.add(a);
    this.pressedQueue.add(a);
    if (a.startsWith('roll') || a.startsWith('yaw')) {
      this.heldOrder = this.heldOrder.filter((x) => x !== a);
      this.heldOrder.push(a);
    }
  };

  private handleUp = (e: KeyboardEvent): void => {
    const a = this.codeToAction.get(e.code);
    if (!a) return;
    e.preventDefault();
    this.down.delete(a);
    this.heldOrder = this.heldOrder.filter((x) => x !== a);
  };

  /** Drop all state: used on blur, pause and respawn. */
  clear = (): void => {
    this.down.clear();
    this.pressedQueue.clear();
    this.heldOrder = [];
  };

  isDown(a: Action): boolean {
    return this.down.has(a);
  }

  /** Pressed since the last consume (does not clear). */
  wasPressed(a: Action): boolean {
    return this.pressedQueue.has(a);
  }

  /** Most recently pressed roll/yaw action that is still held. */
  latestHeld(): Action | null {
    return this.heldOrder.length ? this.heldOrder[this.heldOrder.length - 1] : null;
  }

  /** Latest freshly pressed roll/yaw action. */
  latestPressedCube(): Action | null {
    let last: Action | null = null;
    for (const a of this.pressedQueue) if (a.startsWith('roll') || a.startsWith('yaw')) last = a;
    return last;
  }

  consume(): void {
    this.pressedQueue.clear();
  }
}

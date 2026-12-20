// 모바일 조작: 왼쪽 조이스틱 = 캐릭터 이동, 오른쪽 조이스틱 = 큐브 굴리기 (←/↑/→ 로 밀면 한 번 구름).
// 화면 절반 아무 데나 눌러도 그 자리에서 조이스틱이 시작된다. 터치 기기에서만 보인다.
import type { CubeCmd } from '../game/runner';

const R = 56; // 손잡이가 움직이는 반경(px)
const DEAD = 0.18;
const FIRE = 0.55; // 큐브 스틱: 이만큼 밀면 구름
const RESET = 0.3; // 다시 구르려면 이 안으로 돌아와야 함

interface Stick { id: number; ox: number; oy: number; x: number; y: number; base: HTMLElement; knob: HTMLElement; home: [string, string] }

export class Touch {
  readonly root: HTMLElement;
  private left: Stick;
  private right: Stick;
  private armed = true;
  private queued: CubeCmd | null = null;
  active = false;
  onPause: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch hidden';
    parent.appendChild(this.root);
    this.left = this.makeStick('l');
    this.right = this.makeStick('r');
    const pause = document.createElement('button');
    pause.className = 'touch-pause';
    pause.setAttribute('aria-label', 'Pause');
    pause.textContent = '❚❚';
    pause.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.onPause?.(); });
    this.root.appendChild(pause);

    this.root.addEventListener('pointerdown', this.down);
    this.root.addEventListener('pointermove', this.move);
    this.root.addEventListener('pointerup', this.up);
    this.root.addEventListener('pointercancel', this.up);
    // 터치가 한 번이라도 들어오면 터치 조작을 켠다
    window.addEventListener('touchstart', () => this.enable(), { passive: true, once: true });
    if (window.matchMedia?.('(pointer: coarse)').matches) this.enable();
  }

  private enable(): void {
    if (this.active) return;
    this.active = true;
    document.documentElement.classList.add('touch-ui');
    this.root.classList.remove('hidden');
  }

  private makeStick(side: 'l' | 'r'): Stick {
    const base = document.createElement('div');
    base.className = `stick stick-${side}`;
    const knob = document.createElement('div');
    knob.className = 'stick-knob';
    base.appendChild(knob);
    this.root.appendChild(base);
    return { id: -1, ox: 0, oy: 0, x: 0, y: 0, base, knob, home: ['', ''] };
  }

  private place(s: Stick): void {
    s.base.style.left = `${s.ox}px`;
    s.base.style.top = `${s.oy}px`;
    s.base.classList.add('on');
    s.knob.style.transform = `translate(${s.x * R}px, ${s.y * R}px)`;
  }

  private release(s: Stick): void {
    s.id = -1;
    s.x = s.y = 0;
    s.base.style.left = s.base.style.top = '';
    s.base.classList.remove('on');
    s.knob.style.transform = '';
  }

  private down = (e: PointerEvent): void => {
    e.preventDefault();
    const rect = this.root.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const s = px < rect.width / 2 ? this.left : this.right;
    if (s.id !== -1) return;
    s.id = e.pointerId;
    s.ox = px; s.oy = py; s.x = s.y = 0;
    try { this.root.setPointerCapture(e.pointerId); } catch { /* 합성 이벤트 */ }
    if (s === this.right) this.armed = true;
    this.place(s);
  };

  private move = (e: PointerEvent): void => {
    const s = e.pointerId === this.left.id ? this.left : e.pointerId === this.right.id ? this.right : null;
    if (!s) return;
    e.preventDefault();
    const rect = this.root.getBoundingClientRect();
    let dx = (e.clientX - rect.left - s.ox) / R, dy = (e.clientY - rect.top - s.oy) / R;
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    s.x = dx; s.y = dy;
    this.place(s);
    if (s === this.right) this.checkRoll();
  };

  private up = (e: PointerEvent): void => {
    if (e.pointerId === this.left.id) this.release(this.left);
    else if (e.pointerId === this.right.id) this.release(this.right);
  };

  private checkRoll(): void {
    const s = this.right;
    const l = Math.hypot(s.x, s.y);
    if (!this.armed) {
      if (l < RESET) this.armed = true;
      return;
    }
    if (l < FIRE) return;
    // 아래쪽(뒤)은 없음: 가로가 세로보다 크면 좌우, 아니면 위일 때만 앞으로
    let cmd: CubeCmd | null = null;
    if (Math.abs(s.x) >= Math.abs(s.y)) cmd = s.x < 0 ? 'left' : 'right';
    else if (s.y < 0) cmd = 'forward';
    if (cmd) { this.queued = cmd; this.armed = false; }
  }

  /** 캐릭터 이동 (화면 오른쪽 = +x, 화면 위 = -z). */
  moveVector(): [number, number] {
    const s = this.left;
    const l = Math.hypot(s.x, s.y);
    if (s.id === -1 || l < DEAD) return [0, 0];
    const k = Math.min(1, (l - DEAD) / (1 - DEAD)) / l;
    return [s.x * k, s.y * k];
  }

  /** 새로 들어온 큐브 명령 하나 (꺼내면 비움). */
  takeCube(): CubeCmd | null {
    const c = this.queued;
    this.queued = null;
    return c;
  }

  reset(): void {
    this.release(this.left);
    this.release(this.right);
    this.queued = null;
    this.armed = true;
  }
}

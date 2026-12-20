// HTML/CSS HUD. 표시 값이 바뀔 때만 DOM을 고친다.
import { CUBE_FACES, FACE_INFO, FaceKind } from '../game/faces';
import { RollDir, rollState, topAfterRoll, topFace, toWorld } from '../game/orientation';
import type { Runner } from '../game/runner';
import { faceTileURL } from '../render/textures';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

const ROLL_SLOTS: { dir: RollDir; key: string; cls: string }[] = [
  { dir: 2, key: '↑', cls: 'up' },
  { dir: 1, key: '←', cls: 'left' },
  { dir: 0, key: '→', cls: 'right' },
];

export class Hud {
  readonly root: HTMLElement;
  private score: HTMLElement;
  private best: HTMLElement;
  private topImg: HTMLImageElement;
  private slots: { img: HTMLImageElement; dir: RollDir }[] = [];
  private effect: HTMLElement;
  private edge: HTMLElement;
  private lastEdge = '';
  private toastEl: HTMLElement;
  private toastTimer = 0;
  private cache = new Map<string, string>();
  private last = { score: -1, gems: -1, best: -1, state: -1, effect: '' };

  /** 월드 XZ 방향 → 화면 각도. 화면(view)이 넣어 준다. */
  screenAngle: (dx: number, dz: number) => number = (dx, dz) => Math.atan2(dx, -dz);

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud hidden', parent);
    // 받고 있는 면 효과 색을 화면 가장자리에 아주 살짝
    this.edge = el('div', 'hud-edge', this.root);
    const stats = el('div', 'hud-stats', this.root);
    this.score = el('div', 'hud-score', stats, '0');
    this.best = el('div', 'hud-best', this.root, '');

    const panel = el('div', 'hud-cube', this.root);
    const cross = el('div', 'hud-cross', panel);
    for (const s of ROLL_SLOTS) {
      const slot = el('div', `hud-slot ${s.cls}`, cross);
      const img = el('img', 'hud-tile', slot);
      img.alt = '';
      el('div', 'hud-key', slot, s.key);
      this.slots.push({ img, dir: s.dir });
    }
    const center = el('div', 'hud-slot center', cross);
    this.topImg = el('img', 'hud-tile big', center);
    this.topImg.alt = '';
    this.effect = el('div', 'hud-effect', this.root);
    this.toastEl = el('div', 'hud-toast', this.root);
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  reset(): void {
    this.last = { score: -1, gems: -1, best: -1, state: -1, effect: '' };
    this.toastEl.classList.remove('on');
    this.toastTimer = 0;
  }

  private tile(kind: FaceKind, angle: number | null): string {
    const q = angle === null ? 'n' : String(Math.round((angle * 180) / Math.PI / 3) * 3);
    const k = `${kind}|${q}`;
    let url = this.cache.get(k);
    if (!url) {
      url = faceTileURL(kind, angle === null ? null : (Number(q) * Math.PI) / 180, 72);
      this.cache.set(k, url);
    }
    return url;
  }

  private arrowAngle(state: number, face: number): number | null {
    const a = CUBE_FACES[face].localArrow;
    if (!a) return null;
    const w = toWorld(state, a);
    if (Math.abs(w[0]) + Math.abs(w[2]) === 0) return null;
    return this.screenAngle(w[0], w[2]);
  }

  toast(text: string, seconds = 1.4): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastTimer = seconds;
  }

  update(w: Runner, best: number, dt: number): void {
    if (w.score !== this.last.score) this.score.textContent = String((this.last.score = w.score));
    // 보석을 먹으면 점수가 한 번 튄다
    if (w.gemCount !== this.last.gems) {
      if (this.last.gems >= 0 && w.gemCount > this.last.gems) {
        this.score.classList.remove('pop');
        void this.score.offsetWidth;
        this.score.classList.add('pop');
      }
      this.last.gems = w.gemCount;
    }
    if (best !== this.last.best) {
      this.last.best = best;
      this.best.textContent = best > 0 ? `Best ${best}` : '';
    }

    const st = w.cube.state;
    if (st !== this.last.state && !w.cube.busy) {
      this.last.state = st;
      const top = topFace(st);
      this.topImg.src = this.tile(CUBE_FACES[top].kind, this.arrowAngle(st, top));
      for (const s of this.slots) {
        const nt = topAfterRoll(st, s.dir);
        s.img.src = this.tile(CUBE_FACES[nt].kind, this.arrowAngle(rollState(st, s.dir), nt));
      }
    }

    const kind = w.topKind;
    // 일반 면은 표시하지 않고, 특수 효과가 있을 때만 이름을 띄운다.
    const eff = w.alive && !w.cube.busy && kind !== 'normal' ? FACE_INFO[kind].label : '';
    if (eff !== this.last.effect) {
      this.last.effect = eff;
      this.effect.textContent = eff;
      this.effect.style.color = FACE_INFO[kind].color;
      this.effect.classList.toggle('on', !!eff);
    }

    const rk = w.alive ? w.riderKind : 'normal';
    const edge = rk === 'normal' ? '' : FACE_INFO[rk].color;
    if (edge !== this.lastEdge) {
      this.lastEdge = edge;
      if (edge) this.edge.style.setProperty('--edge', edge);
      this.edge.classList.toggle('on', !!edge);
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('on');
    }
  }
}

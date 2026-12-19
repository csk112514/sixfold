// HTML/CSS HUD. Updated only when the displayed values change.
import { CUBE_FACES, FACE_INFO, FaceKind } from '../game/faces';
import { RollDir, rollState, topAfterRoll, topFace, toWorld } from '../game/orientation';
import type { World } from '../game/world';
import { faceTileURL } from '../render/textures';

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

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
  { dir: 3, key: '↓', cls: 'down' },
];

export class Hud {
  readonly root: HTMLElement;
  private time: HTMLElement;
  private gems: HTMLElement;
  private deaths: HTMLElement;
  private cp: HTMLElement;
  private moduleLabel: HTMLElement;
  private moduleHint: HTMLElement;
  private topImg: HTMLImageElement;
  private topLabel: HTMLElement;
  private topHint: HTMLElement;
  private slots: { img: HTMLImageElement; label: HTMLElement; dir: RollDir }[] = [];
  private effect: HTMLElement;
  private toastEl: HTMLElement;
  private toastTimer = 0;
  private cache = new Map<string, string>();
  private last = { time: '', gems: '', deaths: '', cp: '', module: -1, state: -1, effect: '' };

  /** Maps a world XZ direction to a screen angle; provided by the view. */
  screenAngle: (dx: number, dz: number) => number = (dx, dz) => Math.atan2(dx, -dz);

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud hidden', parent);
    const stats = el('div', 'hud-stats', this.root);
    this.time = el('div', 'hud-time', stats, '0:00.00');
    const row = el('div', 'hud-row', stats);
    this.gems = el('span', 'hud-gems', row, '◆ 0/0');
    this.cp = el('span', 'hud-cp', row, '⚑ 0/0');
    this.deaths = el('span', 'hud-deaths', row, '✖ 0');

    const mod = el('div', 'hud-module', this.root);
    this.moduleLabel = el('div', 'hud-module-label', mod);
    this.moduleHint = el('div', 'hud-module-hint', mod);

    const panel = el('div', 'hud-cube', this.root);
    const cross = el('div', 'hud-cross', panel);
    for (const s of ROLL_SLOTS) {
      const slot = el('div', `hud-slot ${s.cls}`, cross);
      const img = el('img', 'hud-tile', slot);
      img.alt = '';
      const label = el('div', 'hud-key', slot, s.key);
      this.slots.push({ img, label, dir: s.dir });
    }
    const center = el('div', 'hud-slot center', cross);
    this.topImg = el('img', 'hud-tile big', center);
    this.topImg.alt = '';
    const info = el('div', 'hud-topinfo', panel);
    this.topLabel = el('div', 'hud-top-label', info);
    this.topHint = el('div', 'hud-top-hint', info);
    el('div', 'hud-qe', info, 'Q ⟲  ·  E ⟳');
    this.effect = el('div', 'hud-effect', this.root);
    this.toastEl = el('div', 'hud-toast', this.root);
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  reset(): void {
    this.last = { time: '', gems: '', deaths: '', cp: '', module: -1, state: -1, effect: '' };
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

  /** Screen angle of a face's arrow for a given orientation state, or null. */
  private arrowAngle(state: number, face: number): number | null {
    const a = CUBE_FACES[face].localArrow;
    if (!a) return null;
    const w = toWorld(state, a);
    if (Math.abs(w[0]) + Math.abs(w[2]) === 0) return null;
    return this.screenAngle(w[0], w[2]);
  }

  toast(text: string, seconds = 1.6): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastTimer = seconds;
  }

  update(w: World, dt: number): void {
    const t = formatTime(w.elapsed);
    if (t !== this.last.time) this.time.textContent = this.last.time = t;
    const g = `◆ ${w.gems}/${w.course.gems.length}`;
    if (g !== this.last.gems) this.gems.textContent = this.last.gems = g;
    const d = `✖ ${w.deaths}`;
    if (d !== this.last.deaths) this.deaths.textContent = this.last.deaths = d;
    const c = `⚑ ${w.checkpoint + 1}/${w.course.checkpoints.length}`;
    if (c !== this.last.cp) this.cp.textContent = this.last.cp = c;

    const mi = w.currentModule();
    if (mi !== this.last.module) {
      this.last.module = mi;
      const m = w.course.modules[mi];
      this.moduleLabel.textContent = m.label;
      this.moduleHint.textContent = m.hint;
      this.moduleLabel.parentElement!.classList.remove('flash');
      void this.moduleLabel.offsetWidth;
      this.moduleLabel.parentElement!.classList.add('flash');
    }

    const st = w.cube.state;
    if (st !== this.last.state && !w.cube.busy) {
      this.last.state = st;
      const top = topFace(st);
      const kind = CUBE_FACES[top].kind;
      this.topImg.src = this.tile(kind, this.arrowAngle(st, top));
      this.topLabel.textContent = `위: ${FACE_INFO[kind].label}`;
      this.topHint.textContent = FACE_INFO[kind].hint;
      for (const s of this.slots) {
        const nt = topAfterRoll(st, s.dir);
        const ns = rollState(st, s.dir);
        const nk = CUBE_FACES[nt].kind;
        s.img.src = this.tile(nk, this.arrowAngle(ns, nt));
        s.img.title = FACE_INFO[nk].label;
        s.label.textContent = `${ROLL_SLOTS.find((r) => r.dir === s.dir)!.key} ${FACE_INFO[nk].label}`;
      }
    }

    const af = w.player.activeFace;
    const eff = af && af !== 'normal' ? `${FACE_INFO[af].label} 효과` : '';
    if (eff !== this.last.effect) {
      this.last.effect = eff;
      this.effect.textContent = eff;
      this.effect.style.color = af ? FACE_INFO[af].color : '';
      this.effect.classList.toggle('on', !!eff);
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('on');
    }
  }
}

// Procedural face textures: color + distinct icon + arrow, drawn on canvas (no external assets).
import { BoxGeometry, CanvasTexture, SRGBColorSpace } from 'three';
import { CUBE_FACES, FaceKind } from '../game/faces';
import { FACE_NORMALS } from '../game/orientation';

const TILE = 128;

/** Per local face: unit directions (in cube-local space) of increasing u and v on that face. */
export function faceUVAxes(): { u: [number, number, number]; v: [number, number, number] }[] {
  const g = new BoxGeometry(1, 1, 1);
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const out: { u: [number, number, number]; v: [number, number, number] }[] = [];
  for (let f = 0; f < 6; f++) {
    const i0 = f * 4;
    // vertices 0..3 of the face: 0 (u0,v1) 1 (u1,v1) 2 (u0,v0) 3 (u1,v0)
    const p = (i: number) => [pos.getX(i0 + i), pos.getY(i0 + i), pos.getZ(i0 + i)];
    const t = (i: number) => [uv.getX(i0 + i), uv.getY(i0 + i)];
    const a = p(0), b = p(1), c = p(2);
    const ta = t(0), tb = t(1), tc = t(2);
    // b - a changes u, c - a changes v (BoxGeometry layout)
    const du = tb[0] - ta[0];
    const dv = tc[1] - ta[1];
    out.push({
      u: [Math.sign(b[0] - a[0]) * Math.sign(du), Math.sign(b[1] - a[1]) * Math.sign(du), Math.sign(b[2] - a[2]) * Math.sign(du)],
      v: [Math.sign(c[0] - a[0]) * Math.sign(dv), Math.sign(c[1] - a[1]) * Math.sign(dv), Math.sign(c[2] - a[2]) * Math.sign(dv)],
    });
  }
  g.dispose();
  return out;
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * k)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * k)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * k)));
  return `rgb(${r},${g},${b})`;
}

/** Draws one face tile. `arrowAngle` is the canvas angle (radians, 0 = up) of the arrow, or null. */
export function drawFaceTile(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, kind: FaceKind, arrowAngle: number | null): void {
  const info = CUBE_FACES.find((f) => f.kind === kind)!;
  const s = size;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = info.color;
  ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = shade(info.color, 0.55);
  ctx.lineWidth = s * 0.07;
  ctx.strokeRect(s * 0.035, s * 0.035, s * 0.93, s * 0.93);
  ctx.translate(s / 2, s / 2);
  const ink = 'rgba(20,22,30,0.88)';
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = s * 0.075;
  const r = s * 0.28;
  switch (kind) {
    case 'normal':
      ctx.strokeRect(-r * 0.75, -r * 0.75, r * 1.5, r * 1.5);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'ice':
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 3);
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(0, r);
        for (const sgn of [-1, 1]) {
          ctx.moveTo(0, sgn * r * 0.55);
          ctx.lineTo(r * 0.28, sgn * r * 0.8);
          ctx.moveTo(0, sgn * r * 0.55);
          ctx.lineTo(-r * 0.28, sgn * r * 0.8);
        }
        ctx.stroke();
        ctx.restore();
      }
      break;
    case 'magnet':
      ctx.lineWidth = s * 0.11;
      ctx.beginPath();
      ctx.arc(0, -r * 0.1, r * 0.62, Math.PI, 0, true);
      ctx.lineTo(r * 0.62, -r * 0.75);
      ctx.moveTo(-r * 0.62, -r * 0.1);
      ctx.lineTo(-r * 0.62, -r * 0.75);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.fillRect(-r * 0.62 - s * 0.055, -r * 0.95, s * 0.11, r * 0.3);
      ctx.fillRect(r * 0.62 - s * 0.055, -r * 0.95, s * 0.11, r * 0.3);
      break;
    default:
      break;
  }
  if (arrowAngle !== null) {
    ctx.save();
    ctx.rotate(arrowAngle);
    if (kind === 'boost') {
      // triple chevrons
      for (let i = 0; i < 3; i++) {
        const yy = r * 0.85 - i * r * 0.7;
        ctx.beginPath();
        ctx.moveTo(-r * 0.7, yy);
        ctx.lineTo(0, yy - r * 0.55);
        ctx.lineTo(r * 0.7, yy);
        ctx.stroke();
      }
    } else if (kind === 'wind') {
      // three wavy streaks with an arrow head
      for (const xx of [-r * 0.6, 0, r * 0.6]) {
        ctx.beginPath();
        ctx.moveTo(xx, r * 0.95);
        ctx.bezierCurveTo(xx + r * 0.25, r * 0.4, xx - r * 0.25, 0, xx, -r * 0.5);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, -r * 0.45);
      ctx.lineTo(0, -r * 1.05);
      ctx.lineTo(r * 0.5, -r * 0.45);
      ctx.stroke();
    } else if (kind === 'jump') {
      // spring + diagonal arrow
      ctx.beginPath();
      ctx.moveTo(-r * 0.6, r * 0.9);
      for (let i = 0; i < 4; i++) ctx.lineTo((i % 2 ? -1 : 1) * r * 0.6, r * 0.9 - (i + 1) * r * 0.28);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.1);
      ctx.lineTo(0, -r * 1.0);
      ctx.moveTo(-r * 0.45, -r * 0.6);
      ctx.lineTo(0, -r * 1.05);
      ctx.lineTo(r * 0.45, -r * 0.6);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

/** Canvas angle of each face's local arrow on its tile (null if not directional). */
export function faceArrowAngles(): (number | null)[] {
  const axes = faceUVAxes();
  return CUBE_FACES.map((f, i) => {
    if (!f.localArrow) return null;
    const au = dot(f.localArrow, axes[i].u);
    const av = dot(f.localArrow, axes[i].v);
    // canvas: +x = +u, up (-y) = +v ; angle 0 = up, clockwise positive
    return Math.atan2(au, av);
  });
}

export function makeFaceAtlas(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = TILE * 6;
  c.height = TILE;
  const ctx = c.getContext('2d')!;
  const angles = faceArrowAngles();
  CUBE_FACES.forEach((f, i) => drawFaceTile(ctx, i * TILE, 0, TILE, f.kind, angles[i]));
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Remap BoxGeometry UVs so face i samples tile i of the atlas. */
export function applyAtlasUVs(g: BoxGeometry): void {
  const uv = g.getAttribute('uv');
  for (let f = 0; f < 6; f++)
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setX(i, (f + uv.getX(i)) / 6);
    }
  uv.needsUpdate = true;
  g.clearGroups();
}

/** Small standalone tile as a data URL (HUD). */
export function faceTileURL(kind: FaceKind, angle: number | null, size = 64): string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  drawFaceTile(c.getContext('2d')!, 0, 0, size, kind, angle);
  return c.toDataURL();
}

export { FACE_NORMALS };

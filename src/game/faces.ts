// Typed face-effect data. Index = local face index (same order as FACE_NORMALS / BoxGeometry groups).
import { FACE_NORMALS, Vec3i } from './orientation';

export type FaceKind = 'normal' | 'jump' | 'boost' | 'ice' | 'magnet' | 'wind';

export interface FaceEffect {
  kind: FaceKind;
  label: string;
  hint: string;
  color: string;
  /** Local-space arrow on the face, perpendicular to its normal (directional faces only). */
  localArrow: Vec3i | null;
}

export const FACE_INFO: Record<FaceKind, Omit<FaceEffect, 'localArrow'>> = {
  normal: { kind: 'normal', label: 'Normal', hint: 'Solid ground', color: '#e6e2d8' },
  jump: { kind: 'jump', label: 'Jump', hint: 'High jump along the arrow', color: '#4cd964' },
  boost: { kind: 'boost', label: 'Boost', hint: 'Conveyor along the arrow', color: '#ff8a1f' },
  ice: { kind: 'ice', label: 'Ice', hint: 'Slippery', color: '#8fe3ff' },
  magnet: { kind: 'magnet', label: 'Magnet', hint: 'Sticks until you jump', color: '#e2457d' },
  wind: { kind: 'wind', label: 'Wind', hint: 'Pushes along the arrow', color: '#b9a4ff' },
};

function face(kind: FaceKind, localArrow: Vec3i | null): FaceEffect {
  return { ...FACE_INFO[kind], localArrow };
}

export const CUBE_FACES: readonly FaceEffect[] = [
  face('boost', [0, 1, 0]), // +X
  face('wind', [0, 0, 1]), // -X
  face('normal', null), // +Y
  face('ice', null), // -Y
  face('jump', [1, 0, 0]), // +Z
  face('magnet', null), // -Z
];

// Sanity: arrows must lie in their face plane.
for (let i = 0; i < 6; i++) {
  const a = CUBE_FACES[i].localArrow;
  if (!a) continue;
  const n = FACE_NORMALS[i];
  if (a[0] * n[0] + a[1] * n[1] + a[2] * n[2] !== 0) throw new Error(`face ${i} arrow not in plane`);
}

export function faceIndexOfKind(kind: FaceKind): number {
  return CUBE_FACES.findIndex((f) => f.kind === kind);
}
